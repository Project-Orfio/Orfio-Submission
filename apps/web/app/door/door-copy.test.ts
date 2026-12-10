import { doorStatusSchema } from '@orfio/contracts';
import { expect, test } from 'vitest';
import { doorCopy } from './door-copy';
import { demoDoorSource } from './door-demo-source';
import { unavailableDoorSource } from './door-source';

test('defines distinct feedback for every F-01 door status', () => {
  const statuses = doorStatusSchema.options;
  expect(Object.keys(doorCopy.statuses).sort()).toEqual([...statuses].sort());
  expect(new Set(statuses.map((status) => doorCopy.statuses[status].title)).size).toBe(statuses.length);
  expect(doorCopy.statuses.identity_pending.detail).toBe('Waiting to confirm your passage.');
  expect(doorCopy.statuses.accepted.tone).toBe('success');
  expect(doorCopy.statuses.allowed_no_credit.tone).toBe('warning');
  expect(doorCopy.statuses.device_offline.tone).toBe('offline');
});

test('the demo adapter selects only contract statuses and starts ready', () => {
  expect(demoDoorSource.current()).toEqual({ status: 'ready' });
  for (const status of doorStatusSchema.options) {
    expect(demoDoorSource.select(status)).toEqual({ status });
  }
  expect(demoDoorSource.select('invented_status')).toEqual({ status: 'system_error' });
});

test('the live placeholder reports an unavailable door status', () => {
  expect(unavailableDoorSource.current()).toEqual({ status: 'device_offline' });
});
