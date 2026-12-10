import { expect, test } from 'vitest';
import { ownDoorStream } from './door-stream-owner';

test('two tabs cannot start streams together; hiding or closing releases ownership', async () => {
  // Model the browser lock queue; actual multi-tab Chrome remains a runtime gate.
  let tail = Promise.resolve();
  const manager = {
    request(_name: string, options: { signal: AbortSignal }, callback: () => Promise<void>) {
      const result = tail.then(async () => {
        if (options.signal.aborted) return;
        await callback();
      });
      tail = result;
      return result;
    },
  };
  const first = new AbortController();
  const second = new AbortController();
  const abandoned = new AbortController();
  const starts: string[] = [];
  const a = ownDoorStream(manager, first.signal, () => { starts.push('first'); });
  const b = ownDoorStream(manager, second.signal, () => { starts.push('second'); });
  const c = ownDoorStream(manager, abandoned.signal, () => { starts.push('abandoned'); });
  await Promise.resolve();
  expect(starts).toEqual(['first']);
  abandoned.abort();
  first.abort();
  await a;
  await Promise.resolve();
  expect(starts).toEqual(['first', 'second']);
  second.abort();
  await Promise.all([b, c]);
  expect(starts).toEqual(['first', 'second']);
});
