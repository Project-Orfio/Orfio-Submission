import { MQTT_TOPICS_V1, hallAcknowledgmentSchema, hallCommandSchema, hallEventSchema } from '@orfio/contracts';
import { connect } from 'mqtt';
import type { MqttClient } from 'mqtt';
import type { DeviceTransport } from './device-gateway.js';
import { readGateMqttConfig } from './mqtt-config.js';

type Handler = Parameters<DeviceTransport['subscribe']>[0];
interface HallMqttConfig {
  url: string;
  username: string;
  password: string;
  deviceId: string;
  actuatorId: string;
}

const topics = MQTT_TOPICS_V1.hall;
const maxFrame = 512;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const validId = (value: string) => value.length <= 64 && /^[A-Za-z0-9]/.test(value) && !/[^A-Za-z0-9._:-]/.test(value);

/**
 * Single-use authenticated MQTT 3.1.1 session. The caller owns reconnection and
 * must detach its command service on loss before attaching a fresh session.
 * Broker ACLs must bind the Hall publisher to its exclusive credentials/topics.
 * A matching payload device ID is an additional filter, not authentication.
 * No production registration, automatic reconnect, offline queue or replay.
 */
export class HallMqttTransport implements DeviceTransport {
  private readonly config: HallMqttConfig;
  private client?: MqttClient;
  private handler?: Handler;
  private phase: 'new' | 'starting' | 'ready' | 'closed' = 'new';
  private timer?: ReturnType<typeof setTimeout>;
  private rejectStart?: (error: Error) => void;
  private rejectPublish?: (error: Error) => void;
  private ending?: Promise<void>;

  constructor(config: HallMqttConfig, private readonly onClosed: () => void) {
    // Reuse the accepted private-IPv4 URL and credential validation without
    // reading environment variables or defining a new environment interface.
    const checked = readGateMqttConfig({
      ORFIO_MQTT_URL: config.url, ORFIO_MQTT_USERNAME: config.username, ORFIO_MQTT_PASSWORD: config.password,
    });
    if (!checked || !validId(config.deviceId) || !validId(config.actuatorId)) {
      throw new Error('Invalid Hall MQTT configuration');
    }
    this.config = { ...config, ...checked };
  }

  start(): Promise<void> {
    if (this.phase !== 'new') return Promise.reject(new Error('Hall MQTT session cannot be restarted'));
    this.phase = 'starting';
    return new Promise<void>((resolve, reject) => {
      this.rejectStart = reject;
      const client = connect(this.config.url, {
        username: this.config.username, password: this.config.password,
        protocolVersion: 4, clean: true, manualConnect: true,
        connectTimeout: 5000, reconnectPeriod: 0, resubscribe: false,
        queueQoSZero: false, log: () => {},
      });
      this.client = client;
      const fail = () => { void this.close().catch(() => {}); };
      this.timer = setTimeout(fail, 5000);
      client.on('error', fail);
      client.on('close', fail);
      client.on('offline', fail);
      client.on('connect', (packet) => {
        if (this.phase !== 'starting' || packet.sessionPresent) { fail(); return; }
        client.subscribe([topics.events, topics.acks], { qos: 1 }, (error, grants) => {
          if (this.phase !== 'starting') return;
          if (error || grants?.length !== 2 || ![topics.events, topics.acks].every(
            (topic) => grants.some((grant) => grant.topic === topic && grant.qos === 1))) {
            fail();
            return;
          }
          clearTimeout(this.timer);
          this.rejectStart = undefined;
          this.phase = 'ready';
          resolve();
        });
      });
      client.handleMessage = (packet, done) => {
        const handler = this.handler;
        // Before SUBACK there is no command service or pending command.
        // Early Hall events cannot establish readiness or complete a command.
        if (this.phase !== 'ready' || !handler || packet.qos !== 1 || packet.retain ||
            !Buffer.isBuffer(packet.payload) || packet.payload.length > maxFrame) { done(); return; }
        const schema = packet.topic === topics.events ? hallEventSchema :
          packet.topic === topics.acks ? hallAcknowledgmentSchema : undefined;
        if (!schema) { done(); return; }
        let body: string;
        try {
          body = decoder.decode(packet.payload);
          const parsed = schema.safeParse(JSON.parse(body));
          if (!parsed.success || parsed.data.deviceId !== this.config.deviceId ||
              parsed.data.id.length > 128 ||
              (parsed.data.type === 'command.ack' && !validId(parsed.data.payload.commandId)) ||
              (parsed.data.type === 'actuator.state' && parsed.data.payload.actuatorId !== this.config.actuatorId)) {
            done();
            return;
          }
        } catch {
          done();
          return;
        }
        void Promise.resolve().then(() => {
          if (this.phase === 'ready' && this.handler === handler) return handler(packet.topic, body);
        }).then(() => done(), () => { fail(); done(new Error('Hall event handling failed')); });
      };
      client.connect();
    });
  }

  subscribe(handler: Handler): () => void {
    if (this.phase !== 'ready' || !this.client?.connected || this.handler) {
      throw new Error('Hall MQTT requires a ready, unused session');
    }
    this.handler = handler;
    return () => {
      if (this.handler !== handler) return;
      this.handler = undefined;
      // A gateway detach (including observed Hall boot) retires this session.
      void this.close().catch(() => {});
    };
  }

  async publish(topic: string, body: string, signal: AbortSignal): Promise<void> {
    const client = this.client;
    if (this.phase !== 'ready' || !client?.connected || !this.handler || signal.aborted || this.rejectPublish) {
      throw new Error('Hall MQTT publish unavailable');
    }
    if (topic !== topics.commands || Buffer.byteLength(body) > maxFrame) throw new Error('Invalid Hall command');
    const parsed = hallCommandSchema.safeParse(JSON.parse(body));
    if (!parsed.success || parsed.data.deviceId !== this.config.deviceId ||
        parsed.data.payload.actuatorId !== this.config.actuatorId || !validId(parsed.data.commandId)) {
      throw new Error('Invalid Hall command');
    }
    return new Promise<void>((resolve, reject) => {
      const finish = (error?: Error) => {
        if (this.rejectPublish !== finish) return;
        this.rejectPublish = undefined;
        signal.removeEventListener('abort', abort);
        if (error) reject(error);
        else resolve();
      };
      const abort = () => {
        // A cancelled QoS1 publish may already have reached the broker.
        // Retire the session rather than leaving a queued outgoing packet.
        finish(new Error('Hall MQTT publish cancelled'));
        void this.close().catch(() => {});
      };
      this.rejectPublish = finish;
      signal.addEventListener('abort', abort, { once: true });
      try {
        client.publish(topic, body, { qos: 1, retain: false }, (error) => {
          if (error) {
            finish(new Error('Hall MQTT publish failed'));
            void this.close().catch(() => {});
          } else finish();
        });
      } catch {
        finish(new Error('Hall MQTT publish failed'));
        void this.close().catch(() => {});
      }
    });
  }

  close(): Promise<void> {
    if (this.phase === 'closed') return this.ending ?? Promise.resolve();
    this.phase = 'closed';
    clearTimeout(this.timer);
    this.handler = undefined;
    this.rejectStart?.(new Error('Hall MQTT session failed or closed'));
    this.rejectStart = undefined;
    this.rejectPublish?.(new Error('Hall MQTT session closed'));
    this.ending = this.client?.endAsync(true) ?? Promise.resolve();
    this.onClosed();
    return this.ending;
  }
}
