import { afterEach, expect, test, vi } from 'vitest';
import { DoorSessions } from './door-sessions.js';
import { LecturerSessions } from './lecturer-sessions.js';

const sessions: LecturerSessions[] = [];
function setup(): LecturerSessions {
  vi.useFakeTimers();
  const store = new LecturerSessions(() => Date.now());
  sessions.push(store);
  return store;
}

function pair(store: LecturerSessions): { code: string; token: string } {
  const code = store.issueCode();
  if (!code) throw new Error('Expected local pairing code');
  const result = store.pair(code);
  if (result.status !== 'paired') throw new Error('Expected paired session');
  return { code, token: result.token };
}

afterEach(() => {
  for (const store of sessions.splice(0)) store.close();
  vi.useRealTimers();
});

test('allows one short-lived code and one session; rejects malformed and replayed credentials', () => {
  const store = setup();
  const code = store.issueCode()!;
  expect(code).toMatch(/^[A-Za-z0-9_-]{22}$/);
  expect(store.issueCode()).toBeUndefined();
  expect(store.pair(code + '\n')).toEqual({ status: 'invalid' });
  expect(store.pair('!'.repeat(22))).toEqual({ status: 'invalid' });
  expect(store.pair('A'.repeat(22))).toEqual({ status: 'invalid' });
  const result = store.pair(code);
  expect(result.status).toBe('paired');
  if (result.status !== 'paired') throw new Error('Expected session');
  expect(result.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(store.authorize(result.token)?.aborted).toBe(false);
  expect(store.authorize(result.token + '\n')).toBeUndefined();
  expect(store.authorize('A'.repeat(43))).toBeUndefined();
  expect(store.pair(code)).toEqual({ status: 'occupied' });
  expect(store.issueCode()).toBeUndefined();
  store.revoke();
  expect(store.pair(code)).toEqual({ status: 'invalid' });
});

test('expires pending code exactly at two minutes and permits fresh issuance', () => {
  const store = setup();
  const code = store.issueCode()!;
  vi.advanceTimersByTime(120_000);
  expect(store.pair(code)).toEqual({ status: 'invalid' });
  const next = pair(store);
  expect(next.code).not.toBe(code);
  expect(store.authorize(next.token)).toBeDefined();
});

test('idle expiry aborts outstanding authorized work without another HTTP request', () => {
  const store = setup();
  const { token } = pair(store);
  const signal = store.authorize(token)!;
  vi.advanceTimersByTime(29 * 60_000);
  expect(signal.aborted).toBe(false);
  expect(store.authorize(token)).toBe(signal);
  vi.advanceTimersByTime(30 * 60_000 - 1);
  expect(signal.aborted).toBe(false);
  vi.advanceTimersByTime(1);
  expect(signal.aborted).toBe(true);
  expect(store.authorize(token)).toBeUndefined();
  expect(vi.getTimerCount()).toBe(0);
});

test('authenticated activity cannot extend the four-hour absolute lifetime', () => {
  const store = setup();
  const { token } = pair(store);
  const signal = store.authorize(token)!;
  for (let i = 0; i < 15; i++) {
    vi.advanceTimersByTime(15 * 60_000);
    expect(store.authorize(token)).toBe(signal);
  }
  vi.advanceTimersByTime(15 * 60_000);
  expect(signal.aborted).toBe(true);
  expect(store.authorize(token)).toBeUndefined();
});

test('rejects a door role token; lecturer credential does not authenticate a door session', () => {
  const store = setup();
  const door = new DoorSessions(() => Date.now());
  try {
    const doorPair = door.pair(door.createCode()!)!;
    const lecturer = pair(store);
    expect(store.authorize(doorPair.token)).toBeUndefined();
    expect(door.isActive(lecturer.token)).toBe(false);
    expect(store.authorize(lecturer.token)).toBeDefined();
    expect(door.isActive(doorPair.token)).toBe(true);
  } finally {
    door.close();
  }
});

test('logout and local revoke abort current work and do not authorize stale tokens', () => {
  const store = setup();
  const first = pair(store);
  const signal = store.authorize(first.token)!;
  expect(store.logout('A'.repeat(43))).toBe(false);
  expect(signal.aborted).toBe(false);
  expect(store.logout(first.token)).toBe(true);
  expect(signal.aborted).toBe(true);
  expect(store.authorize(first.token)).toBeUndefined();
  const second = pair(store);
  const secondSignal = store.authorize(second.token)!;
  expect(store.logout(first.token)).toBe(false);
  expect(secondSignal.aborted).toBe(false);
  store.revoke();
  expect(secondSignal.aborted).toBe(true);
  const unused = store.issueCode()!;
  store.revoke();
  expect(store.pair(unused)).toEqual({ status: 'invalid' });
  expect(vi.getTimerCount()).toBe(0);
});

test('restart loses all prior authority and close is terminal', () => {
  const store = setup();
  const { token } = pair(store);
  const signal = store.authorize(token)!;
  const fresh = new LecturerSessions(() => Date.now());
  sessions.push(fresh);
  expect(fresh.authorize(token)).toBeUndefined();
  store.close();
  expect(signal.aborted).toBe(true);
  expect(store.authorize(token)).toBeUndefined();
  expect(store.issueCode()).toBeUndefined();
  expect(vi.getTimerCount()).toBe(0);
});
