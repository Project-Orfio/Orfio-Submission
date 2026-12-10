import { performance } from 'node:perf_hooks';
import type { DeviceTelemetry } from '@orfio/contracts';
import { DEVICE_STATUS_FRESH_MS, MQTT_TOPICS_V1, deviceStatusSchema } from '@orfio/contracts';

type Role = 'gate' | 'hall';
export type DeviceLinkHealth = 'unknown' | 'online' | 'stale' | 'offline';
interface Link {
  readonly id: string;
  retired: Set<string>;
  active?: { connectionId: string; sequence: number; receipt: number };
  offline: boolean;
  saturated: boolean;
}

const idPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const maxRetired = 32;

/** One expected device per role. Broker connectivity alone is never liveness.
 * All observations are local to a clean, granted subscription epoch.
 */
export class DeviceHealthMonitor {
  private readonly links = new Map<Role, Link>();
  private subscribed = false;
  private readonly grantedTopics = new Set<string>();
  private lastClock = 0;

  constructor(ids: { gate: string; hall?: string }, private readonly now = () => performance.now()) {
    if (!idPattern.test(ids.gate) || (ids.hall !== undefined &&
        (!idPattern.test(ids.hall) || ids.hall === ids.gate))) throw new Error('Invalid health device configuration');
    this.links.set('gate', this.link(ids.gate));
    if (ids.hall !== undefined) this.links.set('hall', this.link(ids.hall));
  }

  get topics(): string[] {
    return [...this.links.keys()].map((role) => MQTT_TOPICS_V1[role].status);
  }

  beginSubscription(grantedTopics: readonly string[] = this.topics): void {
    this.endSubscription();
    const now = this.now();
    if (!Number.isFinite(now) || now < 0) return;
    this.lastClock = now;
    this.subscribed = true;
    for (const topic of grantedTopics) this.grantTopic(topic);
  }

  /** Accept only topics explicitly granted in the current subscription epoch. */
  grantTopic(topic: string): void {
    if (this.subscribed && this.topics.includes(topic)) this.grantedTopics.add(topic);
  }

  endSubscription(): void {
    this.subscribed = false;
    this.grantedTopics.clear();
    for (const [role, link] of this.links) this.links.set(role, this.link(link.id));
  }

  read(role: Role): DeviceLinkHealth {
    const now = this.clock();
    const link = this.links.get(role);
    if (now === undefined || !link || link.saturated) return 'unknown';
    if (link.active) return now - link.active.receipt < DEVICE_STATUS_FRESH_MS ? 'online' : 'stale';
    return link.offline ? 'offline' : 'unknown';
  }

  snapshot(): DeviceTelemetry {
    return { gate: this.read('gate'), hall: this.read('hall') };
  }

  receive(topic: string, payload: Buffer, qos: number, retained: boolean, onGateBoundary?: (deviceId: string) => void): boolean {
    if (!this.subscribed || !this.grantedTopics.has(topic) || qos !== 1 || retained || !Buffer.isBuffer(payload) ||
        payload.length === 0 || payload.length > 512) return false;
    const role = topic === MQTT_TOPICS_V1.gate.status ? 'gate' :
      topic === MQTT_TOPICS_V1.hall.status ? 'hall' : undefined;
    const link = role && this.links.get(role);
    if (!link || link.saturated) return false;
    let input: unknown;
    try { input = JSON.parse(decoder.decode(payload)); } catch { return false; }
    const parsed = deviceStatusSchema.safeParse(input);
    if (!parsed.success || parsed.data.deviceId !== link.id) return false;
    const message = parsed.data;
    const now = this.clock();
    if (now === undefined || link.retired.has(message.connectionId)) return false;
    if (message.kind === 'offline') {
      if (!this.retire(link, message.connectionId)) return false;
      // A delayed Will for a different session must not erase a newer heartbeat.
      if (link.active?.connectionId === message.connectionId) {
        link.active = undefined;
        link.offline = true;
        if (role === 'gate') onGateBoundary?.(link.id);
      }
      return true;
    }
    const changedConnection = link.active?.connectionId !== message.connectionId;
    if (!changedConnection) {
      if (message.sequence <= link.active!.sequence) return false;
    } else if (link.active && !this.retire(link, link.active.connectionId)) return false;
    link.active = { connectionId: message.connectionId, sequence: message.sequence, receipt: now };
    link.offline = false;
    // Negative continuity evidence only: never create identity or authorize credit.
    if (changedConnection && role === 'gate') onGateBoundary?.(link.id);
    return true;
  }

  private link(id: string): Link {
    return { id, retired: new Set(), offline: false, saturated: false };
  }

  private retire(link: Link, id: string): boolean {
    if (link.retired.has(id)) return true;
    if (link.retired.size >= maxRetired) {
      link.saturated = true;
      link.active = undefined;
      link.offline = false;
      return false;
    }
    link.retired.add(id);
    return true;
  }

  private clock(): number | undefined {
    if (!this.subscribed) return undefined;
    const now = this.now();
    if (!Number.isFinite(now) || now < this.lastClock) {
      this.endSubscription();
      return undefined;
    }
    this.lastClock = now;
    return now;
  }
}
