import type { DoorOutcome } from '@orfio/contracts';

export interface DoorFeedback {
  outcome: DoorOutcome;
  expiresAtMs: number | null;
}

const ready = { status: 'ready' } as const;

export function currentDoorOutcome(feedback: DoorFeedback, nowMs: number): DoorOutcome {
  return feedback.expiresAtMs !== null && feedback.expiresAtMs <= nowMs ? ready : feedback.outcome;
}

export function expireDoorFeedback(feedback: DoorFeedback, nowMs: number): DoorFeedback {
  const deadline = feedback.expiresAtMs;
  if (deadline === null || deadline > nowMs) return feedback;
  if (feedback.outcome.status === 'identity_pending' && nowMs < deadline + 3000) {
    return { outcome: { status: 'scan_expired' }, expiresAtMs: deadline + 3000 };
  }
  return { outcome: ready, expiresAtMs: null };
}

export function reconnectDoorFeedback(feedback: DoorFeedback, nowMs: number): DoorFeedback {
  const outcome = currentDoorOutcome(feedback, nowMs);
  if (outcome.status === 'identity_pending') return feedback;

  return {
    outcome: outcome.status === 'device_offline' || outcome.status === 'system_error' ? outcome : ready,
    expiresAtMs: null,
  };
}
