import { doorOutcomeSchema, linkHealthSchema } from '@orfio/contracts';
import type { DeviceTelemetry } from '@orfio/contracts';
import type { DoorFeedback } from './door-feedback';

export type GateLink = Exclude<DeviceTelemetry, 'unavailable'>['gate'];
export type FrameName = 'snapshot' | 'feedback' | 'heartbeat';

export function readDoorFrame(name: FrameName, payload: string, seq: number):
  { sentAtMs: number; feedback?: DoorFeedback; gateLink?: GateLink } | undefined {
  if (payload.length > 512 || (seq === 0) !== (name === 'snapshot')) return;
  let data: unknown;
  try {
    data = JSON.parse(payload);
  } catch {
    return;
  }
  if (!data || typeof data !== 'object' || !('v' in data) || data.v !== 1 ||
      !('seq' in data) || data.seq !== seq || !('sentAtMs' in data) ||
      typeof data.sentAtMs !== 'number' || !Number.isSafeInteger(data.sentAtMs) || data.sentAtMs < 0) return;
  const sentAtMs = data.sentAtMs;
  const health = 'gateLink' in data ? linkHealthSchema.safeParse(data.gateLink) : undefined;
  if (health && !health.success) return;
  const link = health?.success ? { gateLink: health.data } : {};
  const length = Object.keys(data).length - (health ? 1 : 0);
  if (name === 'heartbeat') return length === 3 ? { sentAtMs, ...link } : undefined;
  if (length !== 5 || !('outcome' in data) || !('expiresAtMs' in data)) return;
  const outcome = doorOutcomeSchema.safeParse(data.outcome);
  if (!outcome.success) return;
  const status = outcome.data.status;
  const timeless = status === 'ready' || status === 'device_offline' || status === 'system_error';
  if (name === 'snapshot' && !timeless && status !== 'identity_pending') return;
  const deadline = data.expiresAtMs;
  if (timeless ? deadline !== null : typeof deadline !== 'number' || !Number.isSafeInteger(deadline) ||
    deadline <= sentAtMs || deadline - sentAtMs > (status === 'identity_pending' ? 6000 : 3000)) return;
  return { sentAtMs, ...link, feedback: { outcome: outcome.data, expiresAtMs: deadline as number | null } };
}
