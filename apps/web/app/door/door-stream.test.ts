import { expect, test } from 'vitest';
import { readDoorFrame } from './door-stream';

const pending = { v: 1, seq: 0, sentAtMs: 100, outcome: { status: 'identity_pending' }, expiresAtMs: 6100 };
const json = JSON.stringify;

test('validates the v1 stream and rejects stale or replayed snapshot feedback', () => {
  expect(readDoorFrame('snapshot', json(pending), 0)).toMatchObject({
    sentAtMs: 100, feedback: { expiresAtMs: 6100, outcome: { status: 'identity_pending' } },
  });
  expect(readDoorFrame('heartbeat', json({ v: 1, seq: 1, sentAtMs: 101 }), 1)).toEqual({ sentAtMs: 101 });
  const accepted = { ...pending, outcome: { status: 'accepted' }, expiresAtMs: 3100 };
  expect(readDoorFrame('snapshot', json(accepted), 0)).toBeUndefined();
  expect(readDoorFrame('feedback', json({ ...accepted, seq: 1 }), 1)?.feedback?.outcome).toEqual({ status: 'accepted' });
  expect(readDoorFrame('feedback', json({ ...accepted, seq: 1 }), 2)).toBeUndefined();
  for (const bad of [{ ...pending, expiresAtMs: 100 }, { ...pending, expiresAtMs: 6101 },
    { ...pending, uid: 'sensitive-data' }, { ...pending, v: 2 }]) {
    expect(readDoorFrame('snapshot', json(bad), 0)).toBeUndefined();
  }
});

test('accepts only anonymous Gate link states independently of committed feedback', () => {
  const accepted = { ...pending, seq: 1, outcome: { status: 'accepted' }, expiresAtMs: 3100, gateLink: 'offline' };
  expect(readDoorFrame('feedback', json(accepted), 1)).toMatchObject({
    gateLink: 'offline', feedback: { outcome: { status: 'accepted' } },
  });
  for (const gateLink of ['unknown', 'online', 'stale', 'offline']) {
    expect(readDoorFrame('heartbeat', json({ v: 1, seq: 2, sentAtMs: 102, gateLink }), 2)).toEqual({ sentAtMs: 102, gateLink });
  }
  for (const bad of [{ ...accepted, gateLink: 'ready' }, { ...accepted, gateLink: { id: 'private' } },
    { ...accepted, deviceId: 'private' }]) expect(readDoorFrame('feedback', json(bad), 1)).toBeUndefined();
});
