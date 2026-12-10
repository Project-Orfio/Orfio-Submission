import { MQTT_TOPICS_V1, deviceStatusSchema } from '@orfio/contracts';
import { describe, expect, it, vi } from 'vitest';
import { DeviceHealthMonitor } from './device-health.js';

const gate = MQTT_TOPICS_V1.gate.status;
const hall = MQTT_TOPICS_V1.hall.status;
const frame = (connectionId = '0000000000000001', sequence = 1, deviceId = 'gate-01') => ({
  schemaVersion: 1, deviceId, connectionId, kind: 'heartbeat', sequence, uptimeMs: 100,
});
const will = (connectionId = '0000000000000001', deviceId = 'gate-01') => ({
  schemaVersion: 1, deviceId, connectionId, kind: 'offline',
});
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));

describe('F-23 device status', () => {
  it('strictly validates heartbeat and offline without fake Will uptime', () => {
    expect(deviceStatusSchema.safeParse(frame()).success).toBe(true);
    expect(deviceStatusSchema.safeParse(will()).success).toBe(true);
    for (const value of [{ ...frame(), sequence: 0 }, { ...frame(), sequence: 0x100000000 },
      { ...frame(), schemaVersion: 2 }, { ...frame(), connectionId: 'wrong' },
      { ...frame(), deviceId: 'x'.repeat(65) }, { ...will(), uptimeMs: 0 },
      { ...frame(), receivedAt: 'now' }]) expect(deviceStatusSchema.safeParse(value).success).toBe(false);
  });

  it('requires a granted epoch, configured identity, proper topic and fresh sequence', () => {
    let now = 0;
    const health = new DeviceHealthMonitor({ gate: 'gate-01', hall: 'hall-01' }, () => now);
    expect(health.receive(gate, bytes(frame()), 1, false)).toBe(false);
    health.beginSubscription();
    expect(health.read('gate')).toBe('unknown');
    expect(health.receive(gate, bytes(frame()), 0, false)).toBe(false);
    expect(health.receive(gate, bytes(frame()), 1, true)).toBe(false);
    expect(health.receive(hall, bytes(frame()), 1, false)).toBe(false);
    expect(health.receive(gate, Buffer.alloc(513), 1, false)).toBe(false);
    expect(health.receive(gate, Buffer.from([0xff]), 1, false)).toBe(false);
    expect(health.receive(gate, bytes(frame()), 1, false)).toBe(true);
    expect(health.read('gate')).toBe('online');
    expect(health.read('hall')).toBe('unknown');
    now = 14999;
    expect(health.receive(gate, bytes(frame()), 1, false)).toBe(false);
    expect(health.read('gate')).toBe('online');
    now = 15000;
    expect(health.read('gate')).toBe('stale');
    expect(health.receive(gate, bytes(frame('0000000000000001', 2)), 1, false)).toBe(true);
    expect(health.read('gate')).toBe('online');
    health.endSubscription();
    expect(health.read('gate')).toBe('unknown');
  });

  it('fences old connections and Wills without trusting uptime or erasing a newer connection', () => {
    const health = new DeviceHealthMonitor({ gate: 'gate-01' }, () => 1);
    health.beginSubscription();
    const send = (m: unknown) => health.receive(gate, bytes(m), 1, false);
    expect(send(frame())).toBe(true);
    expect(send(frame('0000000000000002'))).toBe(true);
    expect(send(will())).toBe(false);
    expect(send(frame('0000000000000001', 100))).toBe(false);
    expect(health.read('gate')).toBe('online');
    expect(send(will('0000000000000002'))).toBe(true);
    expect(health.read('gate')).toBe('offline');
    expect(send(frame('0000000000000002', 100))).toBe(false);
    expect(send(will('0000000000000003'))).toBe(true);
    expect(send(frame('0000000000000003'))).toBe(false);
    expect(send(frame('0000000000000004'))).toBe(true);
    expect(health.read('gate')).toBe('online');
  });

  it('bounds retirement memory and fails closed on clock regression', () => {
    let now = 10;
    const health = new DeviceHealthMonitor({ gate: 'gate-01' }, () => now);
    health.beginSubscription();
    for (let i = 0; i < 33; i++) {
      expect(health.receive(gate, bytes(will(i.toString(16).padStart(16, '0'))), 1, false)).toBe(i < 32);
    }
    expect(health.receive(gate, bytes(frame('ffffffffffffffff')), 1, false)).toBe(false);
    expect(health.read('gate')).toBe('unknown');
    health.beginSubscription();
    expect(health.receive(gate, bytes(frame()), 1, false)).toBe(true);
    now = 9;
    expect(health.read('gate')).toBe('unknown');
    expect(health.receive(gate, bytes(frame('ffffffffffffffff')), 1, false)).toBe(false);
  });

  it('isolates Gate and Hall observation and invalidates both on a new subscription epoch', () => {
    let now = 0;
    const health = new DeviceHealthMonitor({ gate: 'gate-01', hall: 'hall-01' }, () => now);
    const hallFrame = (sequence: number) => frame('0000000000000001', sequence, 'hall-01');
    health.beginSubscription();
    expect(health.receive(gate, bytes(frame()), 1, false)).toBe(true);
    expect(health.receive(hall, bytes(hallFrame(1)), 1, false)).toBe(true);
    now = 10000;
    expect(health.receive(hall, bytes(hallFrame(2)), 1, false)).toBe(true);
    now = 15000;
    expect(health.read('gate')).toBe('stale');
    expect(health.read('hall')).toBe('online');
    expect(health.receive(hall, bytes(will()), 1, false)).toBe(false);
    expect(health.receive(hall, bytes(will('0000000000000001', 'hall-01')), 1, false)).toBe(true);
    expect(health.read('gate')).toBe('stale');
    expect(health.read('hall')).toBe('offline');
    health.endSubscription();
    expect(health.read('gate')).toBe('unknown');
    expect(health.read('hall')).toBe('unknown');
    expect(health.receive(gate, bytes(frame()), 1, false)).toBe(false);
    health.beginSubscription();
    expect(health.read('gate')).toBe('unknown');
    expect(health.read('hall')).toBe('unknown');
    expect(health.receive(gate, bytes(frame('0000000000000001', 2)), 1, false)).toBe(true);
    expect(health.read('gate')).toBe('online');
    expect(health.read('hall')).toBe('unknown');
  });

  it('admits only explicitly granted roles without resetting existing observations', () => {
    let now = 0;
    const health = new DeviceHealthMonitor({ gate: 'gate-01', hall: 'hall-01' }, () => now);
    const hallFrame = bytes(frame('0000000000000002', 1, 'hall-01'));
    health.beginSubscription([]);
    expect(health.receive(gate, bytes(frame()), 1, false)).toBe(false);
    health.grantTopic(gate);
    expect(health.receive(gate, bytes(frame()), 1, false)).toBe(true);
    expect(health.receive(hall, hallFrame, 1, false)).toBe(false);
    health.grantTopic('other/topic');
    expect(health.receive(hall, hallFrame, 1, false)).toBe(false);
    now = 1000;
    health.grantTopic(hall);
    expect(health.receive(hall, hallFrame, 1, false)).toBe(true);
    now = 15000;
    expect(health.read('gate')).toBe('stale');
    expect(health.read('hall')).toBe('online');
    health.endSubscription();
    health.grantTopic(gate);
    expect(health.receive(gate, bytes(frame()), 1, false)).toBe(false);
    health.beginSubscription([]);
    expect(health.receive(hall, hallFrame, 1, false)).toBe(false);
    expect(health.read('hall')).toBe('unknown');
  });
});

it('only accepted Gate connection boundaries invalidate pending identity', () => {
  const health = new DeviceHealthMonitor({ gate: 'gate-01', hall: 'hall-01' }, () => 1);
  const boundary = vi.fn();
  health.beginSubscription();
  const send = (value: unknown, topic: string = gate, retained = false) => health.receive(topic, bytes(value), 1, retained, boundary);
  expect(send(frame(), gate, true)).toBe(false);
  expect(send(frame('0000000000000001', 1, 'hall-01'), hall)).toBe(true);
  expect(send(will('0000000000000008'))).toBe(true);
  expect(boundary).not.toHaveBeenCalled();
  expect(send(frame())).toBe(true);
  expect(send(frame('0000000000000001', 2))).toBe(true);
  expect(send(frame())).toBe(false);
  expect(send(will('0000000000000009'))).toBe(true);
  expect(boundary).toHaveBeenCalledTimes(1);
  expect(send(frame('0000000000000002'))).toBe(true);
  expect(send(will())).toBe(false);
  expect(send(will('0000000000000002'))).toBe(true);
  expect(send(will('0000000000000002'))).toBe(false);
  expect(boundary.mock.calls).toEqual([['gate-01'], ['gate-01'], ['gate-01']]);
});
