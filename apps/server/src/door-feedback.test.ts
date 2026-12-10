import { afterEach, expect, test, vi } from 'vitest';
import { DoorFeedbackFeed } from './door-feedback.js';

afterEach(() => vi.useRealTimers());

test('keeps F-04 pending expiry and projects only current feedback on reconnect', () => {
  vi.useFakeTimers();
  vi.setSystemTime(100);
  const feed = new DoorFeedbackFeed();
  const listener = vi.fn();
  feed.subscribe(listener);
  feed.committed('gate', { status: 'processed', decision: {
    kind: 'scan', expiresAtMs: 6100, doorOutcome: { status: 'identity_pending' },
  } });
  vi.advanceTimersByTime(5999);
  expect(feed.snapshot()).toEqual({ outcome: { status: 'identity_pending' }, expiresAtMs: 6100 });
  vi.advanceTimersByTime(1);
  expect(listener).toHaveBeenLastCalledWith({ outcome: { status: 'scan_expired' }, expiresAtMs: 9100 });
  expect(feed.snapshot()).toEqual({ outcome: { status: 'ready' }, expiresAtMs: null });
  vi.advanceTimersByTime(3000);
  expect(listener).toHaveBeenLastCalledWith({ outcome: { status: 'ready' }, expiresAtMs: null });
  feed.close();
});

test('ignores duplicates, preserves the current door on another gate boot, and clears on a continuity gap', () => {
  vi.useFakeTimers();
  const feed = new DoorFeedbackFeed();
  const listener = vi.fn();
  feed.subscribe(listener);
  expect(feed.snapshot().outcome.status).toBe('device_offline');
  feed.committed('gate', { status: 'processed', decision: {
    kind: 'scan', expiresAtMs: Date.now() + 6000, doorOutcome: { status: 'identity_pending' },
  } });
  feed.subscriptionConnected(); // A committed scan preceded SUBACK.
  expect(feed.snapshot().outcome.status).toBe('identity_pending');
  feed.committed('gate', { status: 'duplicate' });
  feed.boot('unrelated-gate');
  expect(listener).toHaveBeenCalledTimes(1);
  feed.boot('gate');
  expect(feed.snapshot().outcome.status).toBe('ready');
  feed.availability('device_offline');
  expect(feed.snapshot().outcome.status).toBe('device_offline');
  feed.close();
});

test('a status boundary clears only pending feedback for the affected Gate', () => {
  vi.useFakeTimers();
  const feed = new DoorFeedbackFeed();
  const listener = vi.fn();
  feed.subscribe(listener);
  feed.committed('gate', { status: 'processed', decision: {
    kind: 'scan', expiresAtMs: Date.now() + 6000, doorOutcome: { status: 'identity_pending' },
  } });
  feed.invalidateGateIdentity('other');
  expect(listener).toHaveBeenCalledTimes(1);
  feed.invalidateGateIdentity('gate');
  expect(feed.snapshot().outcome.status).toBe('ready');
  feed.committed('gate', { status: 'processed', decision: {
    kind: 'entry', lectureId: 'lecture', studentId: 'student', attendanceCredited: true,
    occupancyBefore: 0, occupancyAfter: 1, consumePending: true, policyViolations: [], exitAtZero: false,
    doorOutcome: { status: 'accepted' },
  } });
  const count = listener.mock.calls.length;
  feed.invalidateGateIdentity('gate');
  expect(listener).toHaveBeenCalledTimes(count);
  expect(listener.mock.calls.at(-1)?.[0].outcome.status).toBe('accepted');
  feed.close();
});
