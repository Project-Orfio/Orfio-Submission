import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DoorSessions } from './door-sessions.js';

let sessions: DoorSessions;

beforeEach(() => {
  vi.useFakeTimers();
  sessions = new DoorSessions(() => Date.now());
});

afterEach(() => {
  sessions.close();
  vi.useRealTimers();
});

function code() {
  const result = sessions.createCode();
  if (!result) throw new Error('Expected pairing grant');
  return result;
}

function pair(grant = code()) {
  const result = sessions.pair(grant);
  if (!result) throw new Error('Expected tablet session');
  return result;
}

function open(token: string) {
  const result = sessions.openStream(token);
  if (!result) throw new Error('Expected active tablet stream');
  return result;
}

test('caps outstanding pairing codes and atomically redeems only valid unexpired codes', () => {
  const first = code();
  const second = code();
  expect(first).toMatch(/^[A-Za-z0-9_-]{22}$/);
  expect(sessions.createCode()).toBeUndefined();
  expect(sessions.pair('x'.repeat(257))).toBeUndefined();
  vi.advanceTimersByTime(119_999);
  const { token } = pair(first);
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(sessions.pair(first)).toBeUndefined();
  vi.advanceTimersByTime(1);
  expect(sessions.pair(second)).toBeUndefined();
  expect(code()).not.toBe(second);
});

test('keeps at most two tablet sessions and allows a slot after revocation', () => {
  const first = pair();
  const second = pair();
  const third = code();
  expect(sessions.pair(third)).toBeUndefined();
  expect(sessions.list()).toEqual([first.label, second.label]);
  sessions.revoke(first.label);
  expect(sessions.isActive(first.token)).toBe(false);
  expect(sessions.isActive(pair(third).token)).toBe(true);
});

test('replacing a stream aborts the old one without letting old cleanup release the new one', () => {
  const tablet = pair();
  const previous = open(tablet.token);
  previous.signal.addEventListener('abort', previous.release, { once: true });
  const current = open(tablet.token);
  expect(previous.signal.aborted).toBe(true);
  expect(current.signal.aborted).toBe(false);
  sessions.revoke(tablet.label);
  expect(current.signal.aborted).toBe(true);
  expect(sessions.openStream(tablet.token)).toBeUndefined();
});

test('session expiration aborts an already-open stream without a heartbeat or request', () => {
  const tablet = pair();
  const stream = open(tablet.token);
  vi.advanceTimersByTime(28_799_999);
  expect(stream.signal.aborted).toBe(false);
  expect(sessions.isActive(tablet.token)).toBe(true);
  vi.advanceTimersByTime(1);
  expect(stream.signal.aborted).toBe(true);
  expect(sessions.isActive(tablet.token)).toBe(false);
  expect(sessions.list()).toEqual([]);
});

test('shutdown aborts every stream, invalidates outstanding codes and clears timers', () => {
  const first = open(pair().token);
  const second = open(pair().token);
  const grant = code();
  sessions.close();
  expect(first.signal.aborted && second.signal.aborted).toBe(true);
  expect(sessions.pair(grant)).toBeUndefined();
  expect(sessions.createCode()).toBeUndefined();
  expect(vi.getTimerCount()).toBe(0);
});
