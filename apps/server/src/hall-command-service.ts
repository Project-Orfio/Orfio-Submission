import { MQTT_TOPICS_V1 } from '@orfio/contracts';
import type { HallCommand } from '@orfio/contracts';
import { DeviceGateway } from './device-gateway.js';
import type { DeviceTransport } from './device-gateway.js';

type LightTarget = HallCommand['payload']['state'];
type Uncertainty = 'timeout' | 'transport_error' | 'closed' | 'session_changed' | 'gateway_error';

export type HallServiceResult =
  | { status: 'busy' | 'unavailable' | 'reconciliation_required' }
  | { status: 'succeeded' | 'failed'; commandId: string }
  | { status: 'unknown'; reason: Uncertainty; commandId?: string };

const commandDeadlineMs = 10_000;

function firmwareId(id: string): boolean {
  return id.length <= 64 && /^[A-Za-z0-9]/.test(id) && !/[^A-Za-z0-9._:-]/.test(id);
}

/**
 * Internal command service for one configured light, not registered in production.
 * The transport must bind the authenticated Hall identity and discard
 * retained, stale-session, malformed and non-QoS1 traffic. attach() means the
 * subscriptions are ready, NOT that the physical device is alive or armed.
 * No HTTP route, production startup registration or actuator enablement.
 */
export class HallCommandService {
  private gateway?: DeviceGateway;
  private active = false;
  private uncertain = false;

  constructor(private readonly deviceId: string, private readonly actuatorId: string) {
    if (!firmwareId(deviceId) || !firmwareId(actuatorId)) {
      throw new Error('Hall identifiers must match the firmware ASCII ID limit');
    }
  }

  attach(transport: DeviceTransport): void {
    if (this.gateway || this.active) throw new Error('Detach and drain the previous Hall session first');

    // Keep Gate events out of the Hall command session, even in a test transport.
    const hallOnly: DeviceTransport = {
      subscribe: (handler) => transport.subscribe((topic, body) =>
        topic === MQTT_TOPICS_V1.hall.events || topic === MQTT_TOPICS_V1.hall.acks
          ? handler(topic, body) : Promise.resolve(undefined)),
      publish: (topic, body, signal) => transport.publish(topic, body, signal),
    };
    const gateway: DeviceGateway = new DeviceGateway(hallOnly, {
      maxAttempts: 1,
      ackTimeoutMs: commandDeadlineMs,
      onEvent: ({ event }) => {
        // Any observed matching boot invalidates this session, including
        // previously confirmed idle readiness. Pending outcomes become unknown.
        // Ignore other devices; a boot is never evidence of current light state.
        if (this.gateway === gateway &&
            event.deviceId === this.deviceId && event.type === 'device.boot') {
          this.detach();
        }
      },
    });
    this.gateway = gateway;
  }

  detach(): void {
    const gateway = this.gateway;
    this.gateway = undefined;
    if (this.active) this.uncertain = true;
    gateway?.close();
  }

  // A future authenticated local operator workflow must establish reconciliation
  // independently. This method neither observes state nor arms real hardware.
  clearUncertaintyAfterLocalReconciliation(): boolean {
    if (!this.gateway || this.active || !this.uncertain) return false;
    this.uncertain = false;
    return true;
  }

  async setLight(state: LightTarget): Promise<HallServiceResult> {
    if (state !== 'on' && state !== 'off') throw new Error('Expected explicit on or off');
    if (this.active) return { status: 'busy' };
    const gateway = this.gateway;
    if (!gateway) return { status: 'unavailable' };
    if (this.uncertain) return { status: 'reconciliation_required' };
    this.active = true;
    try {
      const result = await gateway.sendHallCommand(this.deviceId, { actuatorId: this.actuatorId, state });
      if (this.gateway !== gateway) {
        this.uncertain = true;
        return { status: 'unknown', reason: 'session_changed', commandId: result.commandId };
      }
      if (result.status === 'succeeded' || result.status === 'failed') {
        // Historical terminal ACK only; never infer current observed light state.
        return { status: result.status, commandId: result.commandId };
      }
      this.uncertain = true;
      return { status: 'unknown', reason: result.status, commandId: result.commandId };
    } catch {
      this.uncertain = true;
      return { status: 'unknown', reason: 'gateway_error' };
    } finally {
      this.active = false;
    }
  }
}
