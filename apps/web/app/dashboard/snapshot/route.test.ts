import { afterEach, expect, test, vi } from 'vitest';
import { GET } from './route';

function request(host = 'localhost:3000', site = 'same-origin') {
  return new Request('http://localhost:3000/dashboard/snapshot', { headers: { host, 'sec-fetch-site': site } });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test('rejects external hosts and cross-origin browsers before calling Fastify', async () => {
  const upstream = vi.fn();
  vi.stubGlobal('fetch', upstream);
  expect((await GET(request('other.example'))).status).toBe(403);
  expect((await GET(request('localhost:3000', 'cross-site'))).status).toBe(403);
  expect(upstream).not.toHaveBeenCalled();
});

test('rejects invalid configured upstream origins and returns a distinct unreachable status', async () => {
  const upstream = vi.fn().mockRejectedValue(new Error('disconnected'));
  vi.stubGlobal('fetch', upstream);
  vi.stubEnv('ORFIO_DASHBOARD_SERVER_ORIGIN', 'http://192.168.1.10:3001');
  expect((await GET(request())).status).toBe(500);
  expect(upstream).not.toHaveBeenCalled();
  vi.stubEnv('ORFIO_DASHBOARD_SERVER_ORIGIN', 'http://127.0.0.1:3100');
  const response = await GET(request());
  expect(response.status).toBe(504);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(upstream.mock.calls[0]?.[0].href).toBe('http://127.0.0.1:3100/dashboard/snapshot');
});

test('refuses unexpected fields in responses even from the configured Fastify server', async () => {
  const snapshot = { asOf: '2030-01-15T09:00:00.000Z', occupancy: 1,
    lecture: { state: 'none', next: null }, recentPassages: [], deviceTelemetry: 'unavailable' };
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({ ...snapshot, recentPassages: [{
      direction: 'entry', receivedAt: snapshot.asOf, studentName: 'Private synthetic value',
    }] }))
    .mockResolvedValueOnce(Response.json(snapshot)));
  const invalid = await GET(request());
  expect(invalid.status).toBe(502);
  expect(await invalid.text()).not.toContain('Private synthetic value');
  const valid = await GET(request());
  expect(valid.status).toBe(200);
  expect(await valid.json()).toEqual(snapshot);
});

test('accepts anonymous health only and rejects diagnostic identity leakage', async () => {
  const snapshot = { asOf: '2030-01-15T09:00:00.000Z', occupancy: 1,
    lecture: { state: 'none', next: null }, recentPassages: [], deviceTelemetry: { gate: 'online', hall: 'unknown' } };
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json(snapshot))
    .mockResolvedValueOnce(Response.json({ ...snapshot, deviceTelemetry: { ...snapshot.deviceTelemetry, deviceId: 'private' } })));
  const valid = await GET(request());
  expect(valid.status).toBe(200);
  expect(await valid.json()).toEqual(snapshot);
  expect((await GET(request())).status).toBe(502);
});
