import { describe, expect, test } from 'vitest';
import { currentDoorOutcome, expireDoorFeedback, reconnectDoorFeedback } from './door-feedback';
import type { DoorFeedback } from './door-feedback';

const pending: DoorFeedback = { outcome: { status: 'identity_pending' }, expiresAtMs: 7000 };

describe('door feedback preview', () => {
  test('restores a pending scan with its original deadline', () => {
    expect(reconnectDoorFeedback(pending, 6999)).toEqual(pending);
    expect(currentDoorOutcome(pending, 6999)).toEqual({ status: 'identity_pending' });
    expect(reconnectDoorFeedback(pending, 7000).outcome).toEqual({ status: 'ready' });
    expect(currentDoorOutcome(pending, 7000)).toEqual({ status: 'ready' });
    expect(expireDoorFeedback(pending, 7000)).toEqual({
      outcome: { status: 'scan_expired' }, expiresAtMs: 10000,
    });
    expect(expireDoorFeedback(pending, 10000).outcome).toEqual({ status: 'ready' });
  });

  test.each(['accepted', 'allowed_no_credit', 'unknown_card', 'entry_blocked', 'room_full',
    'scan_expired', 'unidentified_entry'] as const)('does not replay %s on reconnect', (status) => {
    const feedback: DoorFeedback = { outcome: { status }, expiresAtMs: 7000 };
    expect(currentDoorOutcome(feedback, 4000)).toEqual({ status });
    expect(reconnectDoorFeedback(feedback, 4000).outcome).toEqual({ status: 'ready' });
  });

  test('preserves active unavailable states', () => {
    for (const status of ['device_offline', 'system_error'] as const) {
      const feedback: DoorFeedback = { outcome: { status }, expiresAtMs: null };
      expect(reconnectDoorFeedback(feedback, 4000)).toEqual(feedback);
    }
  });
});
