import {
  DEVICE_SCHEMA_VERSION,
  MQTT_TOPICS_V1,
  gateEventSchema,
  hallAcknowledgmentSchema,
  hallCommandSchema,
  hallEventSchema,
} from '@orfio/contracts';
import type { DeviceEvent, HallCommand, PassageDetectedEvent, SensorHealthEvent } from '@orfio/contracts';

type Role = 'gate' | 'hall';
type Receiver = (topic: string, body: string) => Promise<unknown>;

export interface WireMessage {
  topic: string;
  body: string;
}

interface SimulatedNode {
  deviceId: string;
  online: boolean;
  boot: number;
  sequence: number;
  uptimeMs: number;
}

interface HallExchange {
  command: HallCommand;
  state?: WireMessage;
  acknowledgment: WireMessage;
}

export const SIMULATED_HALL_ID = 'hall-01';
export const SIMULATED_LIGHT_ID = 'light-01';

export class DeviceSimulator {
  private receiver?: Receiver;
  private readonly nodes: Record<Role, SimulatedNode> = {
    gate: { deviceId: 'gate-01', online: true, boot: 0, sequence: 0, uptimeMs: 0 },
    hall: { deviceId: SIMULATED_HALL_ID, online: true, boot: 0, sequence: 0, uptimeMs: 0 },
  };
  private readonly commands = new Map<string, HallExchange>();
  private dropAcknowledgment = false;

  constructor(private readonly runId = 'sim') {}

  subscribe(handler: Receiver): () => void {
    if (this.receiver) throw new Error('Simulator already has a subscriber');
    this.receiver = handler;
    return () => {
      if (this.receiver === handler) this.receiver = undefined;
    };
  }

  async publish(topic: string, body: string, signal: AbortSignal): Promise<void> {
    if (topic !== MQTT_TOPICS_V1.hall.commands) throw new Error(`Unsupported simulator command topic: ${topic}`);
    const command = hallCommandSchema.parse(JSON.parse(body));
    if (signal.aborted || !this.nodes.hall.online || command.deviceId !== SIMULATED_HALL_ID) return;

    let exchange = this.commands.get(command.commandId);
    if (exchange) {
      if (exchange.command.payload.actuatorId !== command.payload.actuatorId || exchange.command.payload.state !== command.payload.state) {
        throw new Error(`Conflicting command ID: ${command.commandId}`);
      }
    } else {
      exchange = this.execute(command);
      this.commands.set(command.commandId, exchange);
    }

    if (exchange.state) await this.replay(exchange.state);
    if (signal.aborted || !this.nodes.hall.online) return;
    if (this.dropAcknowledgment) {
      this.dropAcknowledgment = false;
      return;
    }
    await this.replay(exchange.acknowledgment);
  }

  advance(ms: number): void {
    if (!Number.isSafeInteger(ms) || ms < 0 || Object.values(this.nodes).some((node) => !Number.isSafeInteger(node.uptimeMs + ms))) {
      throw new RangeError('Simulator time must advance by a nonnegative safe integer without overflowing uptime');
    }
    for (const node of Object.values(this.nodes)) node.uptimeMs += ms;
  }

  setOnline(role: Role, online: boolean): void {
    this.nodes[role].online = online;
  }

  dropNextAcknowledgment(): void {
    this.dropAcknowledgment = true;
  }

  boot(role: Role): Promise<WireMessage> {
    const node = this.nodes[role];
    node.boot += 1;
    node.sequence = 0;
    node.uptimeMs = 0;
    return this.emit(role, { ...this.envelope(role), type: 'device.boot', payload: { firmwareVersion: 'sim-1' } });
  }

  scan(uid: string): Promise<WireMessage> {
    return this.emit('gate', { ...this.envelope('gate'), type: 'rfid.scanned', payload: { uid } });
  }

  passage(direction: PassageDetectedEvent['payload']['direction']): Promise<WireMessage> {
    return this.emit('gate', { ...this.envelope('gate'), type: 'passage.detected', payload: { direction } });
  }

  sensorHealth(sensor: SensorHealthEvent['payload']['sensor'], status: SensorHealthEvent['payload']['status']): Promise<WireMessage> {
    return this.emit('gate', { ...this.envelope('gate'), type: 'sensor.health', payload: { sensor, status } });
  }

  async replay({ topic, body }: WireMessage): Promise<unknown> {
    return this.receiver?.(topic, body);
  }

  private async emit(role: Role, event: DeviceEvent): Promise<WireMessage> {
    const frame = this.eventFrame(role, event);
    if (this.nodes[role].online) await this.replay(frame);
    return frame;
  }

  private eventFrame(role: Role, event: DeviceEvent): WireMessage {
    const schema = role === 'gate' ? gateEventSchema : hallEventSchema;
    return { topic: MQTT_TOPICS_V1[role].events, body: JSON.stringify(schema.parse(event)) };
  }

  private envelope(role: Role): Omit<DeviceEvent, 'type' | 'payload'> {
    const node = this.nodes[role];
    return {
      schemaVersion: DEVICE_SCHEMA_VERSION,
      id: `${node.deviceId}:${this.runId}:boot-${node.boot}:${++node.sequence}`,
      deviceId: node.deviceId,
      uptimeMs: node.uptimeMs,
    };
  }

  private execute(command: HallCommand): HallExchange {
    const supported = command.payload.actuatorId === SIMULATED_LIGHT_ID;
    const state = supported
      ? this.eventFrame('hall', { ...this.envelope('hall'), type: 'actuator.state', payload: command.payload })
      : undefined;
    const acknowledgment = hallAcknowledgmentSchema.parse({
      ...this.envelope('hall'),
      type: 'command.ack',
      payload: { commandId: command.commandId, status: supported ? 'succeeded' : 'failed' },
    });

    return { command, state, acknowledgment: { topic: MQTT_TOPICS_V1.hall.acks, body: JSON.stringify(acknowledgment) } };
  }
}

export async function runGateScenario(simulator: DeviceSimulator): Promise<void> {
  await simulator.boot('gate');
  await simulator.sensorHealth('S1', 'ok');
  simulator.advance(100);
  await simulator.scan('00DE0001');
  simulator.advance(100);
  const entry = await simulator.passage('entry');
  await simulator.replay(entry);
  simulator.advance(300);
  await simulator.passage('exit');
}
