import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DoorFeedbackFeed } from './door-feedback.js';
import { initializeDatabase, seedDemoDatabase } from '@orfio/db';
import { createServer as createApp } from './app.js';
import { createLecturerBackend } from './lecturer-backend.js';
import { HallCommandService } from './hall-command-service.js';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { MQTT_TOPICS_V1 } from '@orfio/contracts';
import { Aedes } from 'aedes';
import { connectAsync } from 'mqtt';
import { afterEach, expect, test, vi } from 'vitest';
import { DeviceHealthMonitor } from './device-health.js';
import { GateMqttTransport } from './gate-mqtt-transport.js';

const topics = MQTT_TOPICS_V1.gate;
const password = 'synthetic-status-password';
const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => { while (cleanup.length) await cleanup.pop()?.(); });

async function fixture(denyStatus = false, includeHall = false) {
  const aedes = await Aedes.createBroker({
    authenticate(client, username, supplied, done) {
      done(null, supplied?.toString() === password &&
        (client.id === 'fixture-gate' ? username === 'gate' : username === 'server'));
    },
    authorizeSubscribe(client, subscription, done) {
      done(null, client.id !== 'fixture-gate' &&
        (subscription.topic === topics.events || (!denyStatus && subscription.topic === topics.status))
        ? subscription : null);
    },
  });
  const listener = createServer(aedes.handle);
  const listening = once(listener, 'listening');
  listener.listen(0, '127.0.0.1');
  await listening;
  cleanup.push(async () => {
    const closed = once(listener, 'close');
    listener.close();
    await new Promise<void>((resolve) => { aedes.close(resolve); });
    await closed;
  });
  const url = `mqtt://127.0.0.1:${(listener.address() as { port: number }).port}`;
  const fields = { schemaVersion: 1, deviceId: 'gate-01', connectionId: '0000000000000001' };
  const client = await connectAsync(url, {
    clientId: 'fixture-gate', username: 'gate', password, protocolVersion: 4,
    clean: true, reconnectPeriod: 0, connectTimeout: 1000,
    will: { topic: topics.status, payload: JSON.stringify({ ...fields, kind: 'offline' }), qos: 1, retain: false },
  });
  cleanup.push(() => client.endAsync(true));
  let clock = 0;
  const health = new DeviceHealthMonitor({ gate: 'gate-01', ...(includeHall ? { hall: 'hall-01' } : {}) }, () => clock);
  const report = vi.fn();
  const transport = new GateMqttTransport({ url, username: 'server', password }, { health, report });
  const event = vi.fn(async () => undefined);
  transport.subscribe(event);
  cleanup.push(() => transport.close());
  transport.start();
  await vi.waitFor(() => expect(report).toHaveBeenCalledWith('connected'));
  let sequence = 0;
  return { url, health, client, transport, event, setClock(value: number) { clock = value; },
    async heartbeat() {
      await client.publishAsync(topics.status, JSON.stringify({
        ...fields, kind: 'heartbeat', sequence: ++sequence, uptimeMs: 1000,
      }), { qos: 1, retain: false });
    },
    async passage() {
      await client.publishAsync(topics.events, JSON.stringify({
        schemaVersion: 1, id: 'fixture-passage', deviceId: 'gate-01', uptimeMs: 100,
        type: 'passage.detected', payload: { direction: 'entry' },
      }), { qos: 1 });
    },
  };
}

test('live MQTT subscription observes heartbeat, expiry, actual broker Will and disconnect', async () => {
  const f = await fixture();
  expect(f.health.read('gate')).toBe('unknown');
  // Early pre-SUBACK frames may be ignored, as they would be on a real broker.
  await vi.waitFor(async () => {
    await f.heartbeat();
    expect(f.health.read('gate')).toBe('online');
  });
  f.setClock(15000);
  expect(f.health.read('gate')).toBe('stale');
  await vi.waitFor(async () => {
    await f.heartbeat();
    expect(f.health.read('gate')).toBe('online');
  });
  await f.passage();
  await vi.waitFor(() => expect(f.event).toHaveBeenCalledTimes(1));
  // Break the TCP stream rather than sending a clean MQTT DISCONNECT.
  f.client.stream.destroy();
  await vi.waitFor(() => expect(f.health.read('gate')).toBe('offline'), { timeout: 4000 });
  expect(f.event).toHaveBeenCalledTimes(1);
  await f.transport.close();
  expect(f.health.read('gate')).toBe('unknown');
}, 10000);

test('a refused health subscription leaves Gate events operational', async () => {
  const f = await fixture(true);
  await f.heartbeat();
  await f.passage();
  await vi.waitFor(() => expect(f.event).toHaveBeenCalledTimes(1));
  expect(f.health.read('gate')).toBe('unknown');
});

test('a refused Hall status grant does not disable granted Gate health or Gate events', async () => {
  const f = await fixture(false, true);
  await vi.waitFor(async () => {
    await f.heartbeat();
    expect(f.health.read('gate')).toBe('online');
  });
  expect(f.health.read('hall')).toBe('unknown');
  await f.passage();
  await vi.waitFor(() => expect(f.event).toHaveBeenCalledTimes(1));
  expect(f.health.read('gate')).toBe('online');
  expect(f.health.read('hall')).toBe('unknown');
});

test('configured server and lecturer expose the same anonymous link observation without changing attendance', async () => {
  const f = await fixture(false, true);
  const directory = mkdtempSync(join(tmpdir(), 'orfio-status-'));
  cleanup.push(() => rmSync(directory, { recursive: true, force: true }));
  const databasePath = join(directory, 'status.sqlite');
  initializeDatabase(databasePath);
  seedDemoDatabase(databasePath);
  let clock = 0;
  const monitor = new DeviceHealthMonitor({ gate: 'gate-01', hall: 'hall-01' }, () => clock);
  const now = () => new Date('2030-01-15T09:00:00.000Z');
  const app = createApp({ dashboardDatabasePath: databasePath, now,
    gateMqtt: { url: f.url, username: 'server', password }, deviceHealth: monitor });
  cleanup.push(() => app.close());
  const lecturer = createLecturerBackend(databasePath, new HallCommandService('hall-01', 'light-01'), now, monitor);
  const snapshot = async () => {
    const response = await app.inject('/dashboard/snapshot');
    expect(response.statusCode).toBe(200);
    expect(response.body).not.toMatch(/gate-01|hall-01|connectionId|sequence/);
    return response.json();
  };
  expect((await snapshot()).deviceTelemetry).toEqual({ gate: 'unknown', hall: 'unknown' });
  await vi.waitFor(async () => {
    await f.heartbeat();
    expect((await snapshot()).deviceTelemetry).toEqual({ gate: 'online', hall: 'unknown' });
  });
  expect(lecturer.management?.read()?.snapshot.deviceTelemetry).toEqual({ gate: 'online', hall: 'unknown' });
  const changed = lecturer.management?.change({ lectureId: 'demo-lecture-001', expectedRevision: 0, action: 'start' });
  expect(changed).toMatchObject({ status: 'ok', room: { snapshot: {
    deviceTelemetry: { gate: 'online', hall: 'unknown' }, occupancy: 0,
    lecture: { state: 'active', creditedCount: 0 },
  } } });
  await f.passage();
  await vi.waitFor(async () => expect((await snapshot()).occupancy).toBe(1));
  clock = 15000;
  expect((await snapshot()).deviceTelemetry).toEqual({ gate: 'stale', hall: 'unknown' });
  expect(lecturer.management?.read()?.snapshot.deviceTelemetry).toEqual({ gate: 'stale', hall: 'unknown' });
  f.client.stream.destroy();
  await vi.waitFor(async () => expect((await snapshot()).deviceTelemetry).toEqual({ gate: 'offline', hall: 'unknown' }));
  expect((await snapshot()).occupancy).toBe(1);
  await app.close();
  expect(monitor.snapshot()).toEqual({ gate: 'unknown', hall: 'unknown' });
}, 10000);

test('Gate-only reconnect fences an observed scan without changing occupancy or other Gate identity', async () => {
  const f = await fixture();
  const dir = mkdtempSync(join(tmpdir(), 'orfio-continuity-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'events.sqlite');
  initializeDatabase(path); seedDemoDatabase(path);
  const db = new DatabaseSync(path);
  cleanup.push(() => db.close());
  db.exec("UPDATE lectures SET status = 'active', attendance_policy = 'open'");
  const now = () => new Date('2030-01-15T09:00:00.000Z');
  const feed = new DoorFeedbackFeed(() => now().getTime());
  cleanup.push(() => feed.close());
  const monitor = new DeviceHealthMonitor({ gate: 'gate-01' });
  const app = createApp({ dashboardDatabasePath: path, now, doorFeedback: feed, deviceHealth: monitor,
    gateMqtt: { url: f.url, username: 'server', password } });
  cleanup.push(() => app.close());
  await app.ready();
  await vi.waitFor(async () => {
    await f.heartbeat();
    expect(monitor.read('gate')).toBe('online');
  });
  let client = f.client;
  const send = (id: string, type: string, payload: object, deviceId = 'gate-01') =>
    client.publishAsync(topics.events, JSON.stringify({ schemaVersion: 1, deviceId, id, type, payload, uptimeMs: 100 }), { qos: 1 });
  const pending = (id: string) => db.prepare('SELECT student_id FROM pending_gate_identity WHERE device_id = ?').get(id);
  await send('other-scan', 'rfid.scanned', { uid: '00DE0001' }, 'other-gate');
  await send('old-scan', 'rfid.scanned', { uid: '00DE0001' });
  await vi.waitFor(() => {
    expect(pending('gate-01')).toBeDefined();
    expect(pending('other-gate')).toBeDefined();
    expect(feed.snapshot().outcome.status).toBe('identity_pending');
  });
  f.client.stream.destroy();
  await vi.waitFor(() => {
    expect(monitor.read('gate')).toBe('offline');
    expect(pending('gate-01')).toBeUndefined();
    expect(feed.snapshot().outcome.status).toBe('ready');
  });
  expect(pending('other-gate')).toBeDefined();
  const fields = { schemaVersion: 1, deviceId: 'gate-01', connectionId: '0000000000000002' };
  client = await connectAsync(f.url, { clientId: 'fixture-gate', username: 'gate', password,
    clean: true, reconnectPeriod: 0, connectTimeout: 1000 });
  const reopened = client;
  cleanup.push(() => reopened.endAsync(true));
  await client.publishAsync(topics.status, JSON.stringify({ ...fields, kind: 'heartbeat', sequence: 1, uptimeMs: 100 }), { qos: 1 });
  await vi.waitFor(() => expect(monitor.read('gate')).toBe('online'));
  await send('new-entry', 'passage.detected', { direction: 'entry' });
  await vi.waitFor(() => expect(db.prepare('SELECT identified FROM presence_events WHERE device_event_id = ?')
    .get('new-entry')).toEqual({ identified: 0 }));
  await send('fresh-scan', 'rfid.scanned', { uid: '00DE0001' });
  await vi.waitFor(() => expect(pending('gate-01')).toBeDefined());
  await client.publishAsync(topics.status, JSON.stringify({ ...fields, kind: 'heartbeat', sequence: 2, uptimeMs: 200 }), { qos: 1 });
  await send('fresh-entry', 'passage.detected', { direction: 'entry' });
  await vi.waitFor(async () => expect((await app.inject('/dashboard/snapshot')).json()).toMatchObject({
    occupancy: 2, lecture: { creditedCount: 1 },
  }));
  expect(pending('other-gate')).toBeDefined();
}, 10000);

test('the first failure feedback cannot carry a previous online Gate observation', async () => {
  const f = await fixture();
  const dir = mkdtempSync(join(tmpdir(), 'orfio-health-failure-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'events.sqlite');
  initializeDatabase(path); seedDemoDatabase(path);
  const db = new DatabaseSync(path);
  cleanup.push(() => db.close());
  const now = () => new Date('2030-01-15T09:00:00.000Z');
  const feed = new DoorFeedbackFeed(() => now().getTime());
  cleanup.push(() => feed.close());
  const monitor = new DeviceHealthMonitor({ gate: 'gate-01' });
  const app = createApp({ dashboardDatabasePath: path, now, doorFeedback: feed, deviceHealth: monitor,
    gateMqtt: { url: f.url, username: 'server', password } });
  cleanup.push(() => app.close());
  await app.ready();
  await vi.waitFor(async () => {
    await f.heartbeat();
    expect(monitor.read('gate')).toBe('online');
  });
  const frames: string[] = [];
  feed.subscribe(value => {
    if (value.outcome.status === 'system_error') frames.push(monitor.read('gate'));
  });
  db.exec("CREATE TRIGGER reject_qa_receipt BEFORE INSERT ON attendance_event_results BEGIN SELECT raise(ABORT, 'synthetic error'); END");
  await f.passage();
  await vi.waitFor(() => expect(frames).not.toHaveLength(0));
  expect(frames[0]).toBe('unknown');
  expect(db.prepare('SELECT count(*) AS n FROM presence_events').get()).toEqual({ n: 0 });
}, 10000);
