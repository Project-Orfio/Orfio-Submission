import { expect, test } from 'vitest';
import { DeviceHealthMonitor } from './device-health.js';
import { readDeviceHealthConfig } from './mqtt-config.js';
import { createServer } from './app.js';

test('GET /health reports that the server is up', async () => {
  const server = createServer();

  try {
    const response = await server.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  } finally {
    await server.close();
  }
});

test('health observation is opt-in and requires valid distinct identities and MQTT', () => {
  const mqtt = { url: 'mqtt://127.0.0.1:1883', username: 'synthetic', password: 'synthetic' };
  expect(readDeviceHealthConfig({}, undefined)).toBeUndefined();
  expect(readDeviceHealthConfig({}, mqtt)).toBeUndefined();
  expect(readDeviceHealthConfig({ ORFIO_HEALTH_GATE_ID: 'gate-01' }, mqtt)).toEqual({ gate: 'gate-01' });
  expect(readDeviceHealthConfig({ ORFIO_HEALTH_GATE_ID: 'gate-01', ORFIO_HEALTH_HALL_ID: 'hall-01' }, mqtt))
    .toEqual({ gate: 'gate-01', hall: 'hall-01' });
  for (const env of [{ ORFIO_HEALTH_HALL_ID: 'hall-01' }, { ORFIO_HEALTH_GATE_ID: '' },
    { ORFIO_HEALTH_GATE_ID: 'invalid id' }, { ORFIO_HEALTH_GATE_ID: 'x'.repeat(65) },
    { ORFIO_HEALTH_GATE_ID: 'gate-01', ORFIO_HEALTH_HALL_ID: 'gate-01' }]) {
    expect(() => readDeviceHealthConfig(env, mqtt)).toThrow('Device health requires');
  }
  expect(() => readDeviceHealthConfig({ ORFIO_HEALTH_GATE_ID: 'gate-01' }, undefined)).toThrow();
  expect(() => createServer({ deviceHealth: new DeviceHealthMonitor({ gate: 'gate-01' }) })).toThrow();
});
