import { MQTT_TOPICS_V1 } from '@orfio/contracts';
import { connect } from 'mqtt';
import type { MqttClient } from 'mqtt';
import type { DeviceTransport } from './device-gateway.js';
import type { GateMqttConfig } from './mqtt-config.js';
import type { DeviceHealthMonitor } from './device-health.js';

type Handler = Parameters<DeviceTransport['subscribe']>[0];
type MqttNotice = 'connected' | 'connection failed' | 'disconnected' |
  'subscription failed' | 'subscription timed out' | 'event persistence failed';

interface TransportOptions {
  health?: DeviceHealthMonitor;
  onSubscriptionStarting?: () => void;
  onGateBoundary?: (deviceId: string) => void;
  report?: (notice: MqttNotice) => void;
  retryBaseMs?: number;
  subscriptionTimeoutMs?: number;
}

const topic = MQTT_TOPICS_V1.gate.events;
const maxPayloadBytes = 4096;
const maxRetryMs = 30_000;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export class GateMqttTransport implements DeviceTransport {
  private handler?: Handler;
  private client?: MqttClient;
  private retryTimer?: NodeJS.Timeout;
  private closeConnection?: () => Promise<void>;
  private closing?: Promise<void>;
  private stopped = false;
  private retryDelayMs: number;
  private readonly retryBaseMs: number;

  constructor(private readonly config: GateMqttConfig, private readonly options: TransportOptions = {}) {
    this.retryBaseMs = options.retryBaseMs ?? 1000;
    this.retryDelayMs = this.retryBaseMs;
  }

  subscribe(handler: Handler): () => void {
    if (this.handler) throw new Error('Gate MQTT already has a subscriber');
    this.handler = handler;
    return () => {
      if (this.handler === handler) this.handler = undefined;
    };
  }

  start(): void {
    if (!this.stopped && !this.client && !this.retryTimer) this.open();
  }

  async publish(): Promise<never> {
    throw new Error('Publishing is unavailable on the Gate ingress transport');
  }

  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.stopped = true;
    clearTimeout(this.retryTimer);
    this.closing = this.closeConnection?.() ?? Promise.resolve();
    return this.closing;
  }

  private open(): void {
    const client = connect(this.config.url, {
      username: this.config.username,
      password: this.config.password,
      protocolVersion: 4,
      clean: true,
      manualConnect: true,
      connectTimeout: 5000,
      reconnectPeriod: 0,
      resubscribe: false,
      queueQoSZero: false,
      log: () => {},
    });
    this.client = client;
    let active = false;
    let ending: Promise<void> | undefined;
    let subTimer: NodeJS.Timeout | undefined;

    const end = () => {
      clearTimeout(subTimer);
      active = false;
      this.options.health?.endSubscription();
      ending ??= client.endAsync(true);
      return ending;
    };
    this.closeConnection = end;

    const fail = (notice: MqttNotice) => {
      if (ending || this.stopped) return;
      // Clear old health observations before the synchronous report can emit door feedback.
      const closed = end();
      this.options.report?.(notice);
      const retry = () => this.scheduleRetry(client);
      void closed.then(retry, retry);
    };

    client.on('error', () => fail('connection failed'));
    client.on('close', () => fail('disconnected'));
    client.on('connect', () => {
      if (ending || this.stopped) return;
      // A broker may send PUBLISH before SUBACK. Establish the durable
      // continuity boundary before SUBSCRIBE, then process eligible packets
      // immediately so the MQTT packet loop never waits for its own SUBACK.
      try {
        this.options.onSubscriptionStarting?.();
      } catch {
        fail('event persistence failed');
        return;
      }
      active = true;
      subTimer = setTimeout(() => fail('subscription timed out'), this.options.subscriptionTimeoutMs ?? 5000);
      client.subscribe(topic, { qos: 1 }, (error, grants) => {
        clearTimeout(subTimer);
        if (ending || this.stopped) return;
        const grant = grants?.[0];
        if (error || grants?.length !== 1 || grant?.topic !== topic || grant.qos !== 1) {
          fail('subscription failed');
          return;
        }
        this.retryDelayMs = this.retryBaseMs;
        this.options.report?.('connected');
        // Health grants are independent. A denied or delayed status SUBACK
        // must not disable an independently granted role or attendance ingestion.
        // Pre-SUBACK frames are ignored; producers send recurring heartbeats.
        const health = this.options.health;
        if (health) {
          health.beginSubscription([]);
          for (const requested of health.topics) {
            client.subscribe(requested, { qos: 1 }, (statusError, statusGrants) => {
              if (ending || this.stopped || !active) return;
              const granted = statusGrants?.[0];
              if (!statusError && statusGrants?.length === 1 &&
                  granted?.topic === requested && granted.qos === 1) {
                health.grantTopic(requested);
              }
            });
          }
        }
      });
    });

    // MQTT.js waits for this callback before handling the next packet and sending PUBACK.
    client.handleMessage = (packet, done) => {
      if (packet.topic !== topic) {
        if (active && Buffer.isBuffer(packet.payload)) {
          try {
            this.options.health?.receive(packet.topic, packet.payload, packet.qos, packet.retain === true,
              this.options.onGateBoundary);
          } catch {
            // The boundary must be durable before any subsequent observation.
            fail('event persistence failed');
            done(new Error('Gate continuity persistence failed'));
            return;
          }
        }
        done();
        return;
      }
      const handler = this.handler;
      if (!active || !handler || packet.topic !== topic || packet.qos !== 1 ||
        packet.retain || !Buffer.isBuffer(packet.payload) || packet.payload.length > maxPayloadBytes) {
        done();
        return;
      }
      let body: string;
      try {
        body = decoder.decode(packet.payload);
      } catch {
        done();
        return;
      }
      void handler(packet.topic, body).then(
        () => done(),
        () => {
          fail('event persistence failed');
          done(new Error('Gate event persistence failed'));
        },
      );
    };

    client.connect();
  }

  private scheduleRetry(client: MqttClient): void {
    if (this.client !== client || this.stopped) return;
    this.client = undefined;
    this.closeConnection = undefined;
    const delay = Math.min(maxRetryMs, this.retryDelayMs + Math.random() * this.retryDelayMs / 4);
    this.retryDelayMs = Math.min(maxRetryMs, this.retryDelayMs * 2);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      this.start();
    }, delay);
  }
}
