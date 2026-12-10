import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { request } from 'node:https';
import { createConnection, createServer as createTcpServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { checkServerIdentity } from 'node:tls';
import { MQTT_TOPICS_V1, gateEventSchema } from '@orfio/contracts';
import type { GateEvent } from '@orfio/contracts';
import { initializeDatabase, seedDemoDatabase } from '@orfio/db';
import { Aedes } from 'aedes';
import { connectAsync, type MqttClient } from 'mqtt';
import { afterEach, expect, test, vi } from 'vitest';
import { createServer } from './app.js';
import { AttendanceEngine } from './attendance-engine.js';
import { HallCommandService } from './hall-command-service.js';
import { createLecturerBackend } from './lecturer-backend.js';
import { startLecturerHttps } from './lecturer-https.js';
import { LecturerSessions } from './lecturer-sessions.js';
import { DoorFeedbackFeed } from './door-feedback.js';
import { createDoorHttps } from './door-https.js';
import { startDoorOperator } from './door-operator.js';
import { DoorSessions } from './door-sessions.js';
import { GateMqttTransport } from './gate-mqtt-transport.js';
import { readGateMqttConfig } from './mqtt-config.js';

const topic = MQTT_TOPICS_V1.gate.events;
const password = 'synthetic-broker-password';
const testTime = '2030-01-15T09:00:00.000Z';
const envelope = { schemaVersion: 1, deviceId: 'synthetic-gate', uptimeMs: 123 } as const;
const cleanup: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  while (cleanup.length) await cleanup.pop()?.();
});

async function broker(port = 0) {
  let denySubscription = false;
  const aedes = await Aedes.createBroker({
    authenticate(_client, username, supplied, done) {
      done(null, (username === 'server' || username === 'gate') && supplied?.toString() === password);
    },
    authorizeSubscribe(client, subscription, done) {
      done(null, !denySubscription && client.id !== 'publisher' && subscription.topic === topic ? subscription : null);
    },
  });
  const listener = createTcpServer(aedes.handle);
  const listening = once(listener, 'listening');
  listener.listen(port, '127.0.0.1');
  await listening;
  const assigned = (listener.address() as { port: number }).port;
  let stopping: Promise<void> | undefined;
  const stop = () => {
    stopping ??= closeBroker(listener, aedes);
    return stopping;
  };
  cleanup.push(stop);
  return {
    aedes, port: assigned, stop,
    url: `mqtt://127.0.0.1:${assigned}`,
    denySubscription(value: boolean) { denySubscription = value; },
  };
}

async function closeBroker(listener: Server, aedes: Aedes) {
  const closing = once(listener, 'close');
  listener.close();
  await new Promise<void>((resolve) => { aedes.close(resolve); });
  await closing;
}

async function publisher(url: string): Promise<MqttClient> {
  const client = await connectAsync(url, {
    clientId: 'publisher', username: 'gate', password, clean: true, reconnectPeriod: 0, connectTimeout: 1000,
  });
  cleanup.push(() => client.endAsync(true));
  return client;
}

function database() {
  const directory = mkdtempSync(join(tmpdir(), 'orfio-mqtt-'));
  cleanup.push(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'events.sqlite');
  initializeDatabase(path);
  seedDemoDatabase(path);
  const db = new DatabaseSync(path);
  cleanup.push(() => db.close());
  db.exec("UPDATE lectures SET status = 'active', attendance_policy = 'open'");
  return { path, db };
}

function passage(id: string, direction: 'entry' | 'exit'): GateEvent {
  return { ...envelope, id, type: 'passage.detected', payload: { direction } };
}

async function send(client: MqttClient, event: GateEvent) {
  await client.publishAsync(topic, JSON.stringify(event), { qos: 1 });
}

test('validates MQTT config without exposing credentials', () => {
  expect(readGateMqttConfig({})).toBeUndefined();
  expect(() => readGateMqttConfig({ ORFIO_MQTT_PASSWORD: password })).toThrow(/requires/);
  for (const url of [
    'mqtt://203.0.113.2', 'mqtt://0.0.0.0', 'mqtt://broker.example', 'mqtts://127.0.0.1',
    'mqtt://u:secret@127.0.0.1', 'mqtt://127.0.0.1:0', 'mqtt://127.0.0.1/?a=1',
  ]) {
    expect(() => readGateMqttConfig({
      ORFIO_MQTT_URL: url, ORFIO_MQTT_USERNAME: 'server', ORFIO_MQTT_PASSWORD: password,
    })).toThrow(/^ORFIO_MQTT_URL must be a credential-free/);
  }
  expect(readGateMqttConfig({
    ORFIO_MQTT_URL: 'mqtt://192.168.1.2:1883', ORFIO_MQTT_USERNAME: 'server', ORFIO_MQTT_PASSWORD: password,
  })).toMatchObject({ username: 'server' });
});

test('persists ordered Gate observations and exposes an anonymized snapshot across restarts', async () => {
  const { path, db } = database();
  const { aedes, url } = await broker();
  const gate = await publisher(url);
  await gate.publishAsync(topic, JSON.stringify(passage('retained-entry', 'entry')), { qos: 1, retain: true });

  const startServer = async () => {
    const subscribed = once(aedes, 'subscribe');
    const app = createServer({
      dashboardDatabasePath: path, now: () => new Date(testTime), gateMqtt: { url, username: 'server', password },
    });
    cleanup.push(() => app.close());
    await app.ready();
    await subscribed;
    return app;
  };
  const app = await startServer();
  const scan = { ...envelope, id: 'private-scan', type: 'rfid.scanned', payload: { uid: '00DE0001' } } as const;
  const entry = passage('private-entry', 'entry');
  await send(gate, { ...envelope, id: 'private-boot', type: 'device.boot', payload: { firmwareVersion: 'test-1' } });
  await gate.publishAsync(topic, '{', { qos: 1 });
  const invalidUtf8 = Buffer.from(JSON.stringify({
    ...envelope, id: 'invalid-utf8-boot', type: 'device.boot', payload: { firmwareVersion: 'corrupt-byte' },
  }));
  invalidUtf8[invalidUtf8.indexOf('corrupt-byte')] = 0xff;
  await gate.publishAsync(topic, invalidUtf8, { qos: 1 });
  await gate.publishAsync(topic, JSON.stringify({ ...entry, id: 'wrong-version', schemaVersion: 2 }), { qos: 1 });
  await gate.publishAsync(topic, JSON.stringify(passage('qos-zero', 'entry')), { qos: 0 });
  await gate.publishAsync(topic, 'x'.repeat(4097), { qos: 1 });
  await gate.publishAsync(MQTT_TOPICS_V1.hall.events, JSON.stringify(passage('wrong-topic', 'entry')), { qos: 1 });
  await send(gate, scan);
  await send(gate, entry);
  await send(gate, entry);
  await vi.waitFor(async () => {
    const result = await app.inject('/dashboard/snapshot');
    expect(result.statusCode).toBe(200);
    expect(result.json()).toMatchObject({
      occupancy: 1, deviceTelemetry: 'unavailable', lecture: { creditedCount: 1 },
      recentPassages: [{ direction: 'entry', receivedAt: testTime }],
    });
    expect(result.body).not.toMatch(/private-|synthetic-gate|00DE0001|demo-student/i);
  });
  expect(db.prepare('SELECT COUNT(*) AS count FROM attendance_event_results').get()).toMatchObject({ count: 2 });

  await app.close();
  await send(gate, passage('offline-exit', 'exit'));
  const restarted = await startServer();
  await send(gate, scan);
  await send(gate, entry);
  await send(gate, passage('private-exit', 'exit'));
  await vi.waitFor(async () => {
    const result = await restarted.inject('/dashboard/snapshot');
    expect(result.json()).toMatchObject({
      occupancy: 0, lecture: { creditedCount: 1 },
      recentPassages: [{ direction: 'exit', receivedAt: testTime }, { direction: 'entry', receivedAt: testTime }],
    });
  });
  expect(db.prepare('SELECT COUNT(*) AS count FROM attendance_event_results').get()).toMatchObject({ count: 3 });
  expect((await restarted.inject({
    url: '/dashboard/snapshot', remoteAddress: '192.168.1.5', headers: { host: 'localhost' },
  })).statusCode).toBe(403);
});

test('retries refused subscriptions and reconnects after broker interruption, then stops', async () => {
  const first = await broker();
  first.denySubscription(true);
  const report = vi.fn();
  const transport = new GateMqttTransport({ url: first.url, username: 'server', password }, {
    report, retryBaseMs: 20,
  });
  cleanup.push(() => transport.close());
  const consume = vi.fn(async () => undefined);
  transport.subscribe(consume);
  transport.start();
  await vi.waitFor(() => expect(report).toHaveBeenCalledWith('subscription failed'));
  first.denySubscription(false);
  await vi.waitFor(() => expect(report).toHaveBeenCalledWith('connected'));

  await first.stop();
  await vi.waitFor(() => expect(report).toHaveBeenCalledWith('disconnected'));
  report.mockClear();
  const restarted = await broker(first.port);
  await vi.waitFor(() => expect(report).toHaveBeenCalledWith('connected'));
  const gate = await publisher(restarted.url);
  await send(gate, passage('reconnected-entry', 'entry'));
  await vi.waitFor(() => expect(consume).toHaveBeenCalledTimes(1));

  await transport.close();
  await send(gate, passage('after-shutdown', 'exit'));
  expect(consume).toHaveBeenCalledTimes(1);
  await expect(transport.publish()).rejects.toThrow('Gate ingress');
});

test('rejects invalid credentials and cancels pending reconnects on shutdown', async () => {
  const { aedes, url } = await broker();
  const report = vi.fn();
  const transport = new GateMqttTransport({ url, username: 'server', password: 'wrong-secret' }, {
    report, retryBaseMs: 40,
  });
  cleanup.push(() => transport.close());
  transport.start();
  await vi.waitFor(() => expect(report).toHaveBeenCalledWith('connection failed'), { interval: 5 });
  await transport.close();
  const count = report.mock.calls.length;
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(report).toHaveBeenCalledTimes(count);
  expect(report.mock.calls.flat().join(' ')).not.toContain('wrong-secret');
  expect(aedes.connectedClients).toBe(0);
});

test('serializes messages and sends subscriber PUBACK only after the consumer completes', async () => {
  const { aedes, url } = await broker();
  const report = vi.fn();
  const transport = new GateMqttTransport({ url, username: 'server', password }, { report, retryBaseMs: 20 });
  cleanup.push(() => transport.close());
  let release = () => {};
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const consume = vi.fn()
    .mockImplementationOnce(() => pending)
    .mockRejectedValueOnce(new Error('private-scan-identifier'));
  transport.subscribe(consume);
  transport.start();
  await vi.waitFor(() => expect(report).toHaveBeenCalledWith('connected'));
  const gate = await publisher(url);
  const subscriberAck = vi.fn();
  aedes.on('ack', (_packet, client) => {
    if (client.id !== gate.options.clientId) subscriberAck();
  });

  const first = passage('first-entry', 'entry');
  const second = passage('failed-exit', 'exit');
  await Promise.all([send(gate, first), send(gate, second)]);
  await vi.waitFor(() => expect(consume).toHaveBeenCalledTimes(1));
  expect(subscriberAck).not.toHaveBeenCalled();
  release();
  await vi.waitFor(() => expect(report).toHaveBeenCalledWith('event persistence failed'));
  expect(consume).toHaveBeenCalledTimes(2);
  await vi.waitFor(() => expect(subscriberAck).toHaveBeenCalledTimes(1));
  expect(report.mock.calls.flat().join(' ')).not.toContain('private-scan-identifier');
});

test('requires a new scan after Gate boot, broker reconnect, or server restart', async () => {
  const { path, db } = database();
  const first = await broker();
  const startServer = async (instance: Awaited<ReturnType<typeof broker>>) => {
    const subscribed = once(instance.aedes, 'subscribe');
    const app = createServer({
      dashboardDatabasePath: path, now: () => new Date(testTime),
      gateMqtt: { url: instance.url, username: 'server', password },
    });
    cleanup.push(() => app.close());
    await app.ready();
    await subscribed;
    return app;
  };
  let app = await startServer(first);
  let gate = await publisher(first.url);
  const pending = (deviceId: string) => db.prepare(
    'SELECT student_id FROM pending_gate_identity WHERE device_id = ?',
  ).get(deviceId);
  const scan = (id: string, deviceId: string = envelope.deviceId) => send(gate, {
    ...envelope, deviceId, id, type: 'rfid.scanned', payload: { uid: '00DE0001' },
  });
  const fresh = 'synthetic-other-gate';
  await scan('before-boot');
  await scan('other-gate-scan', fresh);
  await vi.waitFor(() => expect(pending(fresh)).toBeDefined());

  const boot: GateEvent = {
    ...envelope, id: 'new-boot', type: 'device.boot', payload: { firmwareVersion: 'test-1' },
  };
  await send(gate, boot);
  await send(gate, passage('after-device-boot', 'entry'));
  await vi.waitFor(() => expect(db.prepare(
    'SELECT identified FROM presence_events WHERE device_event_id = ?',
  ).get('after-device-boot')).toEqual({ identified: 0 }));
  expect(pending(fresh)).toBeDefined();

  await scan('before-disconnect');
  await vi.waitFor(() => expect(pending(envelope.deviceId)).toBeDefined());
  await first.stop();
  const second = await broker(first.port);
  await once(second.aedes, 'subscribe');
  gate = await publisher(second.url);
  await send(gate, passage('after-reconnect', 'entry'));
  await vi.waitFor(() => expect(db.prepare(
    'SELECT identified FROM presence_events WHERE device_event_id = ?',
  ).get('after-reconnect')).toEqual({ identified: 0 }));
  expect(pending(fresh)).toBeUndefined();

  await scan('before-server-restart');
  await vi.waitFor(() => expect(pending(envelope.deviceId)).toBeDefined());
  await app.close();
  app = await startServer(second);
  await send(gate, passage('after-server-restart', 'entry'));
  await vi.waitFor(() => expect(db.prepare(
    'SELECT identified FROM presence_events WHERE device_event_id = ?',
  ).get('after-server-restart')).toEqual({ identified: 0 }));

  await scan('fresh-scan');
  await send(gate, passage('fresh-entry', 'entry'));
  await vi.waitFor(async () => expect((await app.inject('/dashboard/snapshot')).json()).toMatchObject({
    occupancy: 4, lecture: { creditedCount: 1 },
  }));
}, 10000);

test('committed MQTT observations reach an authenticated HTTPS feed with durable boot and passage deduplication', async () => {
  const { path, db } = database();
  const { aedes, url } = await broker();
  let now = new Date(testTime);
  const feed = new DoorFeedbackFeed(() => now.getTime());
  let app = await start();
  const gate = await publisher(url);
  const sessions = new DoorSessions();
  const certDir = mkdtempSync(join(tmpdir(), 'orfio-door-https-'));
  cleanup.push(() => rmSync(certDir, { recursive: true, force: true }));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-noenc', '-days', '1',
    '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', 'key.pem', '-out', 'cert.pem'],
  { cwd: certDir, stdio: 'ignore' });
  const cert = readFileSync(join(certDir, 'cert.pem'));
  const key = readFileSync(join(certDir, 'key.pem'));
  const origin = 'https://127.0.0.1';
  let gateLink: 'unknown' | 'online' | 'offline' = 'unknown';
  const front = createDoorHttps({ tls: { cert, key }, origin, webPort: 1, sessions, feed, gateHealth: () => gateLink });
  cleanup.push(() => front.close());
  front.server.listen(0, '127.0.0.1');
  await once(front.server, 'listening');
  const { port } = front.server.address() as { port: number };

  const operatorStop = await startDoorOperator(join(certDir, 'runtime'), sessions);
  cleanup.push(operatorStop);
  const operator = join(certDir, 'runtime', 'operator.sock');
  expect(statSync(operator).mode & 0o777).toBe(0o600);
  function admin(command: string) {
    return new Promise<string>((resolve, reject) => {
      const socket = createConnection(operator);
      let result = '';
      socket.setEncoding('utf8');
      socket.on('error', reject);
      socket.once('connect', () => socket.write(command + '\n'));
      socket.on('data', (chunk) => { result += chunk; });
      socket.once('end', () => resolve(result.trim()));
    });
  }

  function get(path: string, { method = 'GET', body, ...headers }: {
    method?: string; body?: string; cookie?: string; origin?: string; host?: string; 'x-forwarded-host'?: string;
  } = {}) {
    return new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port, path, ca: cert, method, agent: false,
        checkServerIdentity: (_host, peer) => checkServerIdentity('127.0.0.1', peer),
        headers: { host: '127.0.0.1', ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
      }, resolve);
      req.on('error', reject);
      req.end(body);
    });
  }
  async function status(path: string, options?: Parameters<typeof get>[1]) {
    const reply = await get(path, options);
    reply.resume();
    return reply.statusCode;
  }

  async function listen(cookie: string) {
    const reply = await get('/door/events', { cookie });
    cleanup.push(() => { reply.destroy(); });
    expect(reply.statusCode).toBe(200);
    const frames: { name: string; data: Record<string, unknown> }[] = [];
    let pending = '';
    reply.setEncoding('utf8');
    reply.on('error', () => {});
    reply.on('data', (chunk: string) => {
      pending += chunk;
      for (let index = pending.indexOf('\n\n'); index >= 0; index = pending.indexOf('\n\n')) {
        const block = pending.slice(0, index);
        pending = pending.slice(index + 2);
        const [header, data] = block.split('\n');
        if (header && data) frames.push({ name: header.slice(7), data: JSON.parse(data.slice(6)) });
      }
    });
    return { frames, closed: once(reply, 'close').catch(() => {}) };
  }

  async function start() {
    const subscribed = once(aedes, 'subscribe');
    const server = createServer({
      dashboardDatabasePath: path, now: () => now, doorFeedback: feed,
      gateMqtt: { url, username: 'server', password },
    });
    cleanup.push(() => server.close());
    await server.ready();
    await subscribed;
    return server;
  }

  expect(await status('/door/events')).toBe(401);
  expect(await status('/dashboard/snapshot')).toBe(404);
  expect(await status('/visualizer')).toBe(404);
  expect(await status('/_next/static/../server/private')).toBe(404);
  expect(await status('/icon.svg?next=dashboard')).toBe(404);
  expect(await status('/door/session', { host: 'elsewhere.example' })).toBe(403);
  expect(await status('/door/session', { 'x-forwarded-host': '127.0.0.1' })).toBe(403);
  expect(await status('/door/pair', { method: 'POST', origin: 'https://elsewhere.example', body: '{}' })).toBe(403);
  expect(await status('/door/pair', { method: 'POST', origin, body: 'x'.repeat(257) })).toBe(413);

  const code = await admin('pair');
  const pairing = await get('/door/pair', { method: 'POST', origin, body: JSON.stringify({ code }) });
  pairing.resume();
  expect(pairing.statusCode).toBe(204);
  const [setCookie] = pairing.headers['set-cookie'] ?? [];
  expect(setCookie).toMatch(/; Secure; HttpOnly; SameSite=Strict; Path=\/; Max-Age=28800$/);
  const cookie = setCookie?.split(';')[0] ?? '';
  expect(await status('/door/session', { cookie })).toBe(204);

  const stream = await listen(cookie);
  await vi.waitFor(() => expect(stream.frames[0]).toMatchObject({
    name: 'snapshot', data: { v: 1, seq: 0, outcome: { status: 'ready' }, expiresAtMs: null, gateLink: 'unknown' },
  }));
  const initialBoot: GateEvent = {
    ...envelope, id: 'first-boot', type: 'device.boot', payload: { firmwareVersion: 'test-1' },
  };
  const scan: GateEvent = { ...envelope, id: 'live-scan', type: 'rfid.scanned', payload: { uid: '00DE0001' } };
  gateLink = 'online';
  await send(gate, initialBoot);
  await send(gate, scan);
  await vi.waitFor(() => expect(stream.frames[1]).toMatchObject({ name: 'feedback', data: {
    seq: 1, outcome: { status: 'identity_pending' }, expiresAtMs: now.getTime() + 6000, gateLink: 'online',
  } }));
  const resumed = await listen(cookie);
  await stream.closed;
  await vi.waitFor(() => expect(resumed.frames[0]?.data).toMatchObject({
    outcome: { status: 'identity_pending' }, expiresAtMs: now.getTime() + 6000,
  }));
  const entry = passage('live-entry', 'entry');
  gateLink = 'offline';
  await send(gate, entry);
  await send(gate, entry);
  await vi.waitFor(() => expect(resumed.frames[1]?.data).toMatchObject({ outcome: { status: 'accepted' }, gateLink: 'offline' }));
  expect(JSON.stringify(resumed.frames)).not.toMatch(/00DE0001|synthetic-gate|demo-student|live-entry/);
  expect((await app.inject('/dashboard/snapshot')).json()).toMatchObject({ occupancy: 1, lecture: { creditedCount: 1 } });

  await send(gate, passage('demo-unidentified-entry', 'entry'));
  await vi.waitFor(() => expect(resumed.frames.at(-1)?.data.outcome).toEqual({ status: 'unidentified_entry' }));
  db.exec("UPDATE students SET rfid_uid = '00DE0002' WHERE id = 'demo-student-002'");
  db.exec("UPDATE lectures SET attendance_policy = 'closed'");
  const secondScan: GateEvent = { ...scan, id: 'demo-closed-scan', payload: { uid: '00DE0002' } };
  await send(gate, secondScan);
  await send(gate, passage('demo-closed-entry', 'entry'));
  await vi.waitFor(() => expect(resumed.frames.at(-1)?.data.outcome).toEqual({ status: 'allowed_no_credit' }));
  db.exec("UPDATE lectures SET attendance_policy = 'open', entry_policy = 'blocked'");
  await send(gate, { ...secondScan, id: 'demo-blocked-scan' });
  await send(gate, passage('demo-blocked-entry', 'entry'));
  await vi.waitFor(() => expect(resumed.frames.at(-1)?.data.outcome).toEqual({ status: 'entry_blocked' }));
  expect((await app.inject('/dashboard/snapshot')).json()).toMatchObject({ occupancy: 4, lecture: { creditedCount: 1 } });
  db.exec("UPDATE lectures SET entry_policy = 'allowed'");
  for (let index = 0; index < 3; index++) await send(gate, passage(`demo-exit-${index}`, 'exit'));
  await vi.waitFor(async () => expect((await app.inject('/dashboard/snapshot')).json()).toMatchObject({
    occupancy: 1, lecture: { creditedCount: 1 },
  }));

  // Exercise normal lecturer composition on the same temporary database as Gate.
  const lecturerSessions = new LecturerSessions();
  const lecturer = await startLecturerHttps({ tls: { cert, key }, port: 0, webPort: 1,
    sessions: lecturerSessions,
    backend: createLecturerBackend(path, new HallCommandService('hall-01', 'light-01')),
  });
  cleanup.push(() => lecturer.close());
  function lecturerRequest(path: string, cookie?: string, body?: string) {
    return new Promise<{ status?: number; data: string; cookie?: string }>((resolve, reject) => {
      const req = request(lecturer.origin + path, { ca: cert, agent: false, method: body ? 'POST' : 'GET',
        headers: { origin: lecturer.origin, ...(cookie && { cookie }),
          ...(body && { 'content-type': 'application/json' }) },
      }, async (reply) => {
        try {
          reply.setEncoding('utf8');
          let data = '';
          for await (const chunk of reply) data += chunk;
          resolve({ status: reply.statusCode, data, cookie: reply.headers['set-cookie']?.[0]?.split(';')[0] });
        } catch (error) { reject(error); }
      });
      req.on('error', reject);
      req.end(body);
    });
  }
  const csvPath = '/lecturer/attendance.csv?lectureId=demo-lecture-001';
  expect(await status(csvPath, { cookie })).toBe(404);
  expect((await lecturerRequest(csvPath, cookie)).status).toBe(401);
  const lecturerPairing = await lecturerRequest('/lecturer/pair', undefined,
    JSON.stringify({ code: lecturerSessions.issueCode() }));
  expect(lecturerPairing.status).toBe(204);
  const lecturerCookie = lecturerPairing.cookie!;
  const hall = await lecturerRequest('/lecturer/hall/light', lecturerCookie, '{"state":"on"}');
  expect(hall).toMatchObject({ status: 503, data: '{"status":"unavailable"}' });
  const dates = new URLSearchParams({ from: '2030-01-15T00:00:00.000Z', to: '2030-01-16T00:00:00.000Z' });
  const lectureList = await lecturerRequest('/lecturer/lectures?' + dates, lecturerCookie);
  expect(lectureList.status).toBe(200);
  expect(JSON.parse(lectureList.data)).toMatchObject({ lectures: [{ id: 'demo-lecture-001' }] });
  const csv = await lecturerRequest(csvPath, lecturerCookie);
  expect(csv.status).toBe(200);
  expect(csv.data).toContain('"DEMO-0001","Demo Student One","rfid","yes"');
  expect(csv.data).not.toMatch(/00DE0001|demo-student|live-entry|DEMO-0002/);
  db.prepare("UPDATE students SET display_name = ? WHERE id = 'demo-student-001'").run('x'.repeat(2 * 1024 * 1024));
  expect(await lecturerRequest(csvPath, lecturerCookie)).toMatchObject({ status: 422, data: '' });
  db.exec("UPDATE students SET display_name = 'Demo Student One' WHERE id = 'demo-student-001'");
  lecturerSessions.revoke();
  expect((await lecturerRequest(csvPath, lecturerCookie)).status).toBe(401);

  const current = await listen(cookie);
  await resumed.closed;
  await vi.waitFor(() => expect(current.frames[0]?.data.outcome).toEqual({ status: 'ready' }));
  const label = await admin('list');
  expect(await admin('revoke ' + label)).toBe('Revoked');
  await current.closed;
  expect(await status('/door/events', { cookie })).toBe(401);
  const usedCode = { method: 'POST', origin, body: JSON.stringify({ code }) };
  for (let attempt = 0; attempt < 3; attempt++) {
    expect(await status('/door/pair', usedCode)).toBe(401);
  }
  expect(await status('/door/pair', usedCode)).toBe(429);

  await app.close();
  app = await start();
  now = new Date(now.getTime() + 1);
  await send(gate, { ...scan, id: 'fresh-after-restart' });
  await send(gate, initialBoot); // An old delivery must not clear the fresh scan in the new gateway.
  await send(gate, entry);
  await send(gate, passage('second-entry', 'entry'));
  await vi.waitFor(async () => expect((await app.inject('/dashboard/snapshot')).json()).toMatchObject({
    occupancy: 2, lecture: { creditedCount: 1 },
  }));
  expect(db.prepare("SELECT identified FROM presence_events WHERE device_event_id = 'second-entry'").get())
    .toEqual({ identified: 1 });
  expect(db.prepare("SELECT count(*) AS count FROM audit_log WHERE entity_type = 'gate_boot_event'").get())
    .toEqual({ count: 1 });
}, 15000);

test('commits a valid pre-SUBACK delivery after the continuity boundary and before PUBACK', async () => {
  // Minimal loopback MQTT packet-order fixture. Unlike a normal broker it
  // deliberately withholds SUBACK until it sees the early PUBLISH's PUBACK.
  const order: string[] = [];
  let closePeer = () => {};
  const listener = createTcpServer((socket) => {
    closePeer = () => socket.destroy();
    socket.on('error', () => {});
    let buffered = Buffer.alloc(0);
    let subscriptionId: Buffer | undefined;
    const event = passage('before-suback', 'entry');
    const name = Buffer.from(topic);
    const payload = Buffer.concat([Buffer.from([name.length >> 8, name.length & 255]), name,
      Buffer.from([0, 7]), Buffer.from(JSON.stringify(event))]);
    function packet(type: number, body: Buffer) {
      const length: number[] = [];
      let remaining = body.length;
      do {
        const digit = remaining % 128;
        remaining = Math.floor(remaining / 128);
        length.push(digit | (remaining ? 128 : 0));
      } while (remaining);
      return Buffer.concat([Buffer.from([type, ...length]), body]);
    }
    socket.on('data', (chunk) => {
      buffered = Buffer.concat([buffered, chunk]);
      while (buffered.length >= 2) {
        let size = 0, multiplier = 1, cursor = 1;
        for (; cursor < buffered.length; cursor++) {
          const digit = buffered[cursor]!;
          size += (digit & 127) * multiplier;
          multiplier *= 128;
          if (!(digit & 128)) break;
        }
        if (cursor >= buffered.length || buffered.length < cursor + 1 + size) return;
        const type = buffered[0]! >> 4;
        const body = buffered.subarray(cursor + 1, cursor + 1 + size);
        buffered = buffered.subarray(cursor + 1 + size);
        if (type === 1) socket.write(Buffer.from([0x20, 2, 0, 0]));
        if (type === 8) {
          subscriptionId = Buffer.from(body.subarray(0, 2));
          socket.write(packet(0x32, payload));
        }
        if (type === 4 && body.equals(Buffer.from([0, 7])) && subscriptionId) {
          order.push('puback');
          socket.write(packet(0x90, Buffer.concat([subscriptionId, Buffer.from([1])])));
        }
      }
    });
  });
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  cleanup.push(() => new Promise<void>((resolve) => { closePeer(); listener.close(() => resolve()); }));
  const port = (listener.address() as { port: number }).port;
  const { path, db } = database();
  const engine = new AttendanceEngine(path);
  const transport = new GateMqttTransport({ url: `mqtt://127.0.0.1:${port}`, username: 'server', password }, {
    onSubscriptionStarting() { engine.invalidatePendingIdentity(); order.push('boundary'); },
    report(notice) { if (notice === 'connected') order.push('connected'); },
  });
  cleanup.push(() => transport.close());
  transport.subscribe(async (_topic, body) => {
    const event = gateEventSchema.parse(JSON.parse(body));
    engine.process({ event, receivedAt: testTime });
    order.push('committed');
  });
  transport.start();
  await vi.waitFor(() => expect(order).toEqual(['boundary', 'committed', 'puback', 'connected']));
  expect(db.prepare('SELECT count(*) AS count FROM presence_events').get()).toEqual({ count: 1 });
});

test('strict same-topic session binding survives Gate reconnect even without status observation', async () => {
  const { path, db } = database();
  const { aedes, url } = await broker();
  const subscribed = once(aedes, 'subscribe');
  const app = createServer({ dashboardDatabasePath: path, now: () => new Date(testTime),
    gateMqtt: { url, username: 'server', password, strictGateId: envelope.deviceId } });
  cleanup.push(() => app.close());
  await app.ready(); await subscribed;
  let gate = await publisher(url);
  const a = 'aaaaaaaaaaaaaaaa', b = 'bbbbbbbbbbbbbbbb';
  const marker = (connectionId: string): GateEvent => ({ ...envelope, type: 'gate.session.started',
    id: envelope.deviceId + ':session-' + connectionId, payload: { connectionId } });
  const scan = (id: string, connectionId: string): GateEvent => ({ ...envelope, id, connectionId,
    type: 'rfid.scanned', payload: { uid: '00DE0001' } });
  const entry = (id: string, connectionId: string): GateEvent => ({ ...envelope, id, connectionId,
    type: 'passage.detected', payload: { direction: 'entry' } });
  await send(gate, marker(a)); await send(gate, scan('old-bound', a));
  await vi.waitFor(() => expect(db.prepare('SELECT student_id FROM pending_gate_identity').get()).toBeDefined());
  await gate.endAsync(true);
  gate = await publisher(url);
  await send(gate, entry('early-unconfirmed', b));
  await send(gate, marker(b));
  await send(gate, marker(a));
  await send(gate, entry('no-rescan', b));
  await send(gate, scan('new-bound', b));
  await send(gate, entry('credited', b));
  await send(gate, entry('credited', b));
  await vi.waitFor(async () => expect((await app.inject('/dashboard/snapshot')).json()).toMatchObject({
    occupancy: 3, lecture: { creditedCount: 1 }, deviceTelemetry: 'unavailable',
  }));
  expect(db.prepare('SELECT identified FROM presence_events WHERE device_event_id = ?').get('early-unconfirmed')).toEqual({ identified: 0 });
  expect(db.prepare('SELECT identified FROM presence_events WHERE device_event_id = ?').get('no-rescan')).toEqual({ identified: 0 });
  expect(db.prepare('SELECT identified FROM presence_events WHERE device_event_id = ?').get('credited')).toEqual({ identified: 1 });
}, 10000);
