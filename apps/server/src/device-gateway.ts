import { randomUUID } from 'node:crypto';
import {
  DEVICE_SCHEMA_VERSION,
  MQTT_TOPICS_V1,
  gateEventSchema,
  hallAcknowledgmentSchema,
  hallCommandSchema,
  hallEventSchema,
} from '@orfio/contracts';
import type { DeviceEvent, HallAcknowledgment, HallCommand } from '@orfio/contracts';

export interface DeviceTransport {
  subscribe(handler: (topic: string, body: string) => Promise<unknown>): () => void;
  publish(topic: string, body: string, signal: AbortSignal): Promise<void>;
}

export interface ReceivedDeviceEvent {
  event: DeviceEvent;
  receivedAt: string;
}

interface ReceivedAcknowledgment {
  acknowledgment: HallAcknowledgment;
  receivedAt: string;
}

type ReceiveResult = 'accepted' | 'duplicate' | 'unsupported_topic' | 'invalid_json' | 'invalid_message' | 'unmatched_ack' | 'closed';
type CommandCompletion = { kind: 'ack'; receipt: ReceivedAcknowledgment } | { kind: 'closed' };
type AttemptOutcome = CommandCompletion | { kind: 'timeout' } | { kind: 'transport_error' };

export type HallCommandResult = { commandId: string; attempts: number } & (
  | ({ status: HallAcknowledgment['payload']['status'] } & ReceivedAcknowledgment)
  | { status: 'timeout' | 'transport_error' | 'closed' }
);

interface GatewayOptions {
  onEvent: (message: ReceivedDeviceEvent) => void | Promise<void>;
  now?: () => number;
  commandIdPrefix?: string;
  maxAttempts?: number;
  ackTimeoutMs?: number;
  recentIdLimit?: number;
}

const incomingSchemas = new Map<string, typeof gateEventSchema | typeof hallEventSchema | typeof hallAcknowledgmentSchema>([
  [MQTT_TOPICS_V1.gate.events, gateEventSchema],
  [MQTT_TOPICS_V1.hall.events, hallEventSchema],
  [MQTT_TOPICS_V1.hall.acks, hallAcknowledgmentSchema],
]);

function correlationKey(deviceId: string, commandId: string): string {
  return `${deviceId}\0${commandId}`;
}

export class DeviceGateway {
  private readonly unsubscribe: () => void;
  private readonly now: () => number;
  private readonly commandIdPrefix: string;
  private readonly maxAttempts: number;
  private readonly ackTimeoutMs: number;
  private readonly recentIdLimit: number;
  private readonly seenIds = new Set<string>();
  private readonly inFlightIds = new Set<string>();
  private readonly pending = new Map<string, (result: CommandCompletion) => void>();
  private sequence = 0;
  private closed = false;

  constructor(private readonly transport: DeviceTransport, private readonly options: GatewayOptions) {
    this.now = options.now ?? Date.now;
    this.commandIdPrefix = options.commandIdPrefix ?? randomUUID();
    this.maxAttempts = options.maxAttempts ?? 2;
    this.ackTimeoutMs = options.ackTimeoutMs ?? 1000;
    this.recentIdLimit = options.recentIdLimit ?? 1024;
    if (!Number.isSafeInteger(this.recentIdLimit) || this.recentIdLimit < 1) {
      throw new RangeError('recentIdLimit must be a positive safe integer');
    }

    if (!Number.isSafeInteger(this.maxAttempts) || this.maxAttempts < 1) {
      throw new RangeError('maxAttempts must be a positive safe integer');
    }
    if (!Number.isInteger(this.ackTimeoutMs) || this.ackTimeoutMs < 1 || this.ackTimeoutMs > 2_147_483_647) {
      throw new RangeError('ackTimeoutMs must be an integer from 1 to 2147483647');
    }

    this.unsubscribe = transport.subscribe((topic, body) => this.receive(topic, body));
  }

  async receive(topic: string, body: string): Promise<ReceiveResult> {
    if (this.closed) return 'closed';

    const schema = incomingSchemas.get(topic);
    if (!schema) return 'unsupported_topic';

    let value: unknown;
    try {
      value = JSON.parse(body);
    } catch {
      return 'invalid_json';
    }

    const parsed = schema.safeParse(value);
    if (!parsed.success) return 'invalid_message';

    const message = parsed.data;
    const { id } = message;
    if (this.seenIds.has(id) || this.inFlightIds.has(id)) return 'duplicate';
    if (this.inFlightIds.size >= this.recentIdLimit) throw new Error('Device gateway is at capacity');

    const receivedAt = new Date(this.now()).toISOString();

    if (message.type === 'command.ack') {
      this.remember(id);
      const key = correlationKey(message.deviceId, message.payload.commandId);
      const complete = this.pending.get(key);
      if (!complete) return 'unmatched_ack';

      this.pending.delete(key);
      complete({ kind: 'ack', receipt: { acknowledgment: message, receivedAt } });
    } else {
      this.inFlightIds.add(id);
      try {
        await this.options.onEvent({ event: message, receivedAt });
        if (!this.closed) this.remember(id);
      } finally {
        this.inFlightIds.delete(id);
      }
    }

    return 'accepted';
  }

  async sendHallCommand(deviceId: string, payload: HallCommand['payload']): Promise<HallCommandResult> {
    if (this.closed) throw new Error('Device gateway is closed');

    const command = hallCommandSchema.parse({
      schemaVersion: DEVICE_SCHEMA_VERSION,
      commandId: `${this.commandIdPrefix}:${++this.sequence}`,
      deviceId,
      type: 'light.set',
      payload,
    });
    const { commandId } = command;
    const key = correlationKey(deviceId, commandId);
    const body = JSON.stringify(command);
    const completion = new Promise<CommandCompletion>((resolve) => this.pending.set(key, resolve));

    try {
      for (let attempts = 1; ; attempts += 1) {
        const outcome = await this.sendAttempt(body, completion);
        if (outcome.kind === 'ack') {
          return { commandId, attempts, status: outcome.receipt.acknowledgment.payload.status, ...outcome.receipt };
        }
        if (outcome.kind === 'closed' || attempts === this.maxAttempts) {
          return { commandId, attempts, status: outcome.kind };
        }
      }
    } finally {
      this.pending.delete(key);
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.unsubscribe();
    } finally {
      for (const complete of this.pending.values()) complete({ kind: 'closed' });
      this.pending.clear();
      this.seenIds.clear();
      this.inFlightIds.clear();
    }
  }

  private remember(id: string): void {
    this.seenIds.add(id);
    if (this.seenIds.size > this.recentIdLimit) {
      const oldest = this.seenIds.values().next();
      if (!oldest.done) this.seenIds.delete(oldest.value);
    }
  }

  private sendAttempt(body: string, completion: Promise<CommandCompletion>): Promise<AttemptOutcome> {
    return new Promise((resolve) => {
      const controller = new AbortController();
      const finish = (outcome: AttemptOutcome) => {
        if (controller.signal.aborted) return;
        clearTimeout(timer);
        controller.abort();
        resolve(outcome);
      };
      const timer = setTimeout(() => finish({ kind: 'timeout' }), this.ackTimeoutMs);

      void completion.then(finish);
      void Promise.resolve().then(async () => {
        if (!controller.signal.aborted) {
          await this.transport.publish(MQTT_TOPICS_V1.hall.commands, body, controller.signal);
        }
      }).catch(() => finish({ kind: 'transport_error' }));
    });
  }
}
