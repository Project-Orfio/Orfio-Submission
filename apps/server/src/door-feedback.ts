import type { DoorOutcome } from '@orfio/contracts';
import type { AttendanceEventResult } from './attendance-engine.js';

interface Feedback {
  outcome: DoorOutcome;
  expiresAtMs: number | null;
}

const ready: Feedback = { outcome: { status: 'ready' }, expiresAtMs: null };
const holdMs = 3000;

export class DoorFeedbackFeed {
  private current: Feedback = { outcome: { status: 'device_offline' }, expiresAtMs: null };
  private gate?: string;
  private timer?: NodeJS.Timeout;
  private readonly subscribers = new Set<(value: Feedback) => void>();

  constructor(readonly now = Date.now) {}

  snapshot(): Feedback {
    const { outcome, expiresAtMs } = this.current;
    if (outcome.status === 'identity_pending' && expiresAtMs !== null && expiresAtMs > this.now()) return this.current;
    return outcome.status === 'device_offline' || outcome.status === 'system_error' ? this.current : ready;
  }

  subscribe(listener: (value: Feedback) => void): () => void {
    this.subscribers.add(listener);
    return () => { this.subscribers.delete(listener); };
  }

  availability(status: 'ready' | 'device_offline' | 'system_error'): void {
    this.gate = undefined;
    this.set({ outcome: { status }, expiresAtMs: null });
  }

  subscriptionConnected(): void {
    // SUBACK may arrive after valid committed feedback. Do not erase it.
    if (this.current.outcome.status === 'device_offline') this.availability('ready');
  }

  boot(deviceId: string): void {
    if (deviceId === this.gate) this.availability('ready');
  }

  invalidateGateIdentity(deviceId: string): void {
    if (deviceId === this.gate && this.current.outcome.status === 'identity_pending') {
      this.availability('ready');
    }
  }

  committed(deviceId: string, result: AttendanceEventResult): void {
    if (result.status !== 'processed') return;
    const { decision } = result;
    if (decision.kind === 'exit' || !decision.doorOutcome) return;
    const now = this.now();
    const expiresAtMs = decision.kind === 'scan' && decision.doorOutcome.status === 'identity_pending'
      ? decision.expiresAtMs : now + holdMs;
    if (expiresAtMs === null || expiresAtMs <= now) return;

    this.gate = deviceId;
    this.set({ outcome: decision.doorOutcome, expiresAtMs });
  }

  close(): void {
    clearTimeout(this.timer);
    this.subscribers.clear();
  }

  private set(value: Feedback): void {
    clearTimeout(this.timer);
    this.current = value;
    for (const listener of this.subscribers) listener(value);
    const deadline = value.expiresAtMs;
    if (deadline !== null) {
      this.timer = setTimeout(() => {
        const expiresAtMs = deadline + holdMs;
        if (value.outcome.status === 'identity_pending' && this.now() < expiresAtMs) {
          this.set({ outcome: { status: 'scan_expired' }, expiresAtMs });
        } else {
          this.availability('ready');
        }
      }, Math.max(0, deadline - this.now()));
      this.timer.unref();
    }
  }
}
