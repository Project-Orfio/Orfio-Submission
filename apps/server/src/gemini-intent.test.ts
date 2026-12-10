import { expect, test, vi } from 'vitest';
import { createGeminiIntentProvider, parseGeminiIntent, readGeminiIntentProvider } from './gemini-intent.js';
const call = { type: 'function_call', name: 'propose_intent', arguments: { intent: 'block-entry' }, id: 'synthetic' };
const result = { status: 'requires_action', steps: [call] };
test('only one valid pending function call may propose an intent', () => {
  expect(parseGeminiIntent(result)).toBe('block-entry');
  for (const value of [
    { ...result, status: 'failed' }, { ...result, steps: [call, call] },
    { ...result, steps: [{ ...call, name: 'gpio' }] },
    { ...result, steps: [{ ...call, arguments: { intent: 'block-entry', lectureId: 'injected' } }] },
    { ...result, steps: [{ ...call, arguments: { intent: 'unsupported' } }] },
    { ...result, steps: [{ ...call, arguments: { intent: 'constructor' } }] },
    { ...result, steps: [{ type: 'model_output', content: [] }, call] }, null,
  ]) expect(parseGeminiIntent(value)).toBeUndefined();
});
test('fixed endpoint, bounded text only, no context or automatic retry', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(result));
  const provider = createGeminiIntentProvider('synthetic-key', fetcher);
  const controller = new AbortController();
  expect(await provider('Please prevent entry', controller.signal)).toBe('block-entry');
  expect(fetcher).toHaveBeenCalledOnce();
  const [url, init] = fetcher.mock.calls[0]!;
  expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions');
  expect(init).toMatchObject({ redirect: 'error', headers: { 'x-goog-api-key': 'synthetic-key' } });
  expect(JSON.parse(String(init?.body))).toMatchObject({ model: 'gemini-3.1-flash-lite', store: false, input: 'Please prevent entry' });
  expect(String(init?.body)).not.toContain('synthetic-key');
  expect(await provider('Student 90240017', controller.signal)).toBeUndefined();
  controller.abort();
  expect(await provider('Please stop entry', controller.signal)).toBeUndefined();
  expect(fetcher).toHaveBeenCalledOnce();
  expect(readGeminiIntentProvider({ GEMINI_API_KEY: 'synthetic-key' })).toBeUndefined();
  expect(readGeminiIntentProvider({ ORFIO_ASSISTANT_GEMINI: '1' })).toBeUndefined();
});
test('provider failures, oversized response and invalid JSON degrade without execution', async () => {
  for (const response of [new Response('quota', { status: 429 }), new Response('unavailable', { status: 503 }),
    new Response('x'.repeat(32769)), new Response('not JSON')]) {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response);
    expect(await createGeminiIntentProvider('synthetic', fetcher)('Please stop entry', new AbortController().signal)).toBeUndefined();
    expect(fetcher).toHaveBeenCalledOnce();
  }
  const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error('network unavailable'));
  expect(await createGeminiIntentProvider('synthetic', fetcher)('Please stop entry', new AbortController().signal)).toBeUndefined();
});
