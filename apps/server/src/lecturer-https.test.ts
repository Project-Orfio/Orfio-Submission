import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import { request } from 'node:https';
import { checkServerIdentity } from 'node:tls';
import { DatabaseSync } from 'node:sqlite';
import { initializeDatabase, seedDemoDatabase } from '@orfio/db';
import { AttendanceEngine } from './attendance-engine.js';
import { DeviceHealthMonitor } from './device-health.js';
import { HallCommandService } from './hall-command-service.js';
import { createLecturerBackend } from './lecturer-backend.js';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { DoorSessions } from './door-sessions.js';
import { LecturerSessions } from './lecturer-sessions.js';
import { startLecturerHttps } from './lecturer-https.js';
import { startLecturerOperator } from './lecturer-operator.js';
import { createLecturerDemoBackend } from './lecturer-demo-backend.js';
import type { LecturerBackend } from './lecturer-backend.js';

const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => { while (cleanup.length) await cleanup.pop()?.(); });

async function fixture(backend = createLecturerDemoBackend(new Date('2030-01-15T12:00:00.000Z')),
  intentProvider?: import('./gemini-intent.js').IntentProvider) {
  const dir = mkdtempSync(join(tmpdir(), 'orfio-lecturer-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-noenc', '-days', '1',
    '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', 'key.pem', '-out', 'cert.pem'],
  { cwd: dir, stdio: 'ignore' });
  const cert = readFileSync(join(dir, 'cert.pem'));
  const key = readFileSync(join(dir, 'key.pem'));
  const upstream = vi.fn();
  const web = createServer((req, res) => {
    upstream(req.url, req.headers.cookie, req.headers.authorization);
    res.setHeader('Content-Type', 'text/html');
    res.end('Synthetic public shell');
  });
  web.listen(0, '127.0.0.1');
  await once(web, 'listening');
  cleanup.push(() => new Promise<void>((resolve) => web.close(() => resolve())));
  const sessions = new LecturerSessions();
  const front = await startLecturerHttps({ tls: { cert, key }, port: 0,
    webPort: (web.address() as { port: number }).port, sessions, backend, intentProvider });
  cleanup.push(() => front.close());
  const runtime = join(dir, 'runtime');
  const stop = await startLecturerOperator(runtime, sessions);
  cleanup.push(stop);
  const operator = join(runtime, 'lecturer.sock');

  function admin(command: string) {
    return new Promise<string>((resolve, reject) => {
      const socket = createConnection(operator);
      socket.setEncoding('utf8');
      let output = '';
      socket.on('error', reject);
      socket.once('connect', () => socket.write(command + '\n'));
      socket.on('data', (chunk: string) => { output += chunk; });
      socket.once('end', () => resolve(output.trim()));
    });
  }

  function send(path: string, options: { method?: string; body?: string; headers?: Record<string, string>;
    trusted?: boolean; signal?: AbortSignal } = {}) {
    return new Promise<{ status: number | undefined; headers: IncomingHttpHeaders; body: string }>((resolve, reject) => {
      const req = request(front.origin + path, { method: options.method ?? 'GET', agent: false, signal: options.signal,
        ...(options.trusted === false ? {} : { ca: cert }),
        // TLS identity is the actual dialed IP, independent of the HTTP Host under test.
        checkServerIdentity: (_host, peer) => checkServerIdentity('127.0.0.1', peer),
        headers: { origin: front.origin, ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...options.headers },
      }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => { body += chunk; });
        res.on('error', reject);
        res.once('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
      });
      req.on('error', reject);
      req.end(options.body);
    });
  }

  async function pair() {
    const code = await admin('pair');
    const result = await send('/lecturer/pair', { method: 'POST', body: JSON.stringify({ code }) });
    expect(result.status).toBe(204);
    const cookie = result.headers['set-cookie']?.[0] ?? '';
    expect(cookie).toContain('; Secure; HttpOnly; SameSite=Strict; Path=/lecturer; Max-Age=14400');
    expect(cookie).not.toContain('Domain=');
    return cookie.split(';')[0]!;
  }
  return { dir, runtime, operator, admin, send, pair, sessions, upstream, origin: front.origin };
}

const range = '/lecturer/lectures?from=2030-01-15T00%3A00%3A00.000Z&to=2030-01-16T00%3A00%3A00.000Z';

test('local TLS and operator permissions, role isolation, pairing and revocation', async () => {
  const f = await fixture();
  expect(statSync(f.runtime).mode & 0o777).toBe(0o700);
  expect(statSync(f.operator).mode & 0o777).toBe(0o600);
  mkdirSync(join(f.dir, 'bad'), { mode: 0o700 });
  chmodSync(join(f.dir, 'bad'), 0o755);
  await expect(startLecturerOperator(join(f.dir, 'bad'), f.sessions)).rejects.toThrow('0700');
  await expect(f.send('/lecturer', { trusted: false })).rejects.toThrow();
  expect((await f.send('/lecturer/session')).status).toBe(401);
  const door = new DoorSessions();
  cleanup.push(() => door.close());
  const doorPair = door.pair(door.createCode()!)!;
  expect((await f.send('/lecturer/session', { headers: { cookie: '__Secure-orfio-lecturer=' + doorPair.token } })).status).toBe(401);
  const cookie = await f.pair();
  expect(await f.admin('pair')).toBe('Pairing unavailable');
  expect((await f.send('/lecturer/session', { headers: { cookie } })).status).toBe(204);
  expect((await f.send('/lecturer/session', { headers: { cookie: cookie + '; ' + cookie } })).status).toBe(401);
  expect(door.isActive(cookie.split('=')[1]!)).toBe(false);
  expect(await f.admin('revoke')).toBe('Revoked');
  expect((await f.send('/lecturer/session', { headers: { cookie } })).status).toBe(401);
  const fresh = await f.pair();
  expect(fresh).not.toBe(cookie);
  const logout = await f.send('/lecturer/logout', { method: 'POST', body: '{}', headers: { cookie: fresh } });
  expect(logout.status).toBe(204);
  expect(logout.headers['set-cookie']?.[0]).toContain('Max-Age=0');
  expect((await f.send('/lecturer/session', { headers: { cookie: fresh } })).status).toBe(401);
});

test('strict origin, host, methods, path allowlist and no credential forwarding to UI', async () => {
  const f = await fixture();
  const cookie = await f.pair();
  const headers = { cookie };
  const invalidHeaders: Record<string, string>[] = [{ origin: 'https://evil.example' }, { host: 'evil.example' },
    { 'sec-fetch-site': 'same-site' }, { 'sec-fetch-site': 'cross-site' }, { 'x-forwarded-host': 'localhost' }];
  for (const extra of invalidHeaders) {
    expect((await f.send('/lecturer/session', { headers: { ...headers, ...extra } })).status).toBe(403);
  }
  for (const path of ['/door/events', '/dashboard/snapshot', '/lecturer/../dashboard', '/lecturer/%2e%2e/dashboard',
    '/lecturer/unknown', '/_next/static/../private']) {
    expect((await f.send(path, { headers })).status).not.toBe(200);
  }
  const shell = await f.send('/lecturer', { headers: { ...headers, authorization: 'fixture' } });
  expect(shell.status).toBe(200);
  expect(f.upstream).toHaveBeenCalledExactlyOnceWith('/lecturer', undefined, undefined);
  expect(shell.headers['cache-control']).toBe('no-store');
  expect(shell.headers['x-content-type-options']).toBe('nosniff');
  expect((await f.send('/icon.svg?icon.fixture.svg', { headers })).status).toBe(200);
  expect(f.upstream).toHaveBeenLastCalledWith('/icon.svg', undefined, undefined);
  expect((await f.send('/icon.svg?target=/dashboard', { headers })).status).toBe(404);
  expect((await f.send('/lecturer/hall/light', { headers })).status).toBe(404);
  expect((await f.send('/lecturer/hall/light', { method: 'POST', body: '{"state":"on"}',
    headers: { ...headers, origin: '' } })).status).toBe(403);
});

test('bounded pairing, malformed bodies and occupied session', async () => {
  const f = await fixture();
  const code = await f.admin('pair');
  const send = (body: string) => f.send('/lecturer/pair', { method: 'POST', body });
  expect((await send('{"code":"short"}')).status).toBe(400);
  expect((await send(JSON.stringify({ code, extra: true }))).status).toBe(400);
  expect((await send(JSON.stringify({ code: 'A'.repeat(22) }))).status).toBe(401);
  expect((await send(JSON.stringify({ code }))).status).toBe(204);
  expect((await send(JSON.stringify({ code }))).status).toBe(409);
  expect((await send(JSON.stringify({ code }))).status).toBe(429);
});

test('authorized date range and synthetic CSV enforce selection, privacy, bounds and attachment headers', async () => {
  const f = await fixture();
  expect((await f.send(range)).status).toBe(401);
  const headers = { cookie: await f.pair() };
  const list = await f.send(range, { headers });
  expect(list.status).toBe(200);
  expect(JSON.parse(list.body)).toMatchObject({ lectures: [{ id: 'demo-lecture', status: 'ended' }] });
  expect(list.body).not.toMatch(/DEMO-0001|طالب/);
  expect((await f.send(range + '&from=duplicate', { headers })).status).toBe(400);
  expect((await f.send(range + '&unknown=1', { headers })).status).toBe(400);
  expect((await f.send(range.replace('2030-01-16', '2030-03-16'), { headers })).status).toBe(422);
  expect((await f.send('/lecturer/attendance.csv?lectureId=missing', { headers })).status).toBe(404);
  const csv = await f.send('/lecturer/attendance.csv?lectureId=demo-lecture', { headers });
  expect(csv.status).toBe(200);
  expect(csv.headers['content-type']).toBe('text/csv; charset=utf-8');
  expect(csv.headers['content-disposition']).toBe('attachment; filename="orfio-attendance.csv"');
  expect(csv.headers['cache-control']).toBe('no-store');
  expect(csv.body).toContain('طالب تجريبي');
});

test('mock command is single-flight; invalid body, revocation and subsequent explicit pairing', async () => {
  const started = vi.fn();
  const backend: LecturerBackend = {
    ...createLecturerDemoBackend(),
    setLight(_state, signal) {
      started();
      return new Promise((resolve) => {
        const cancel = () => resolve({ status: 'unknown', reason: 'closed' });
        if (signal.aborted) cancel();
        else signal.addEventListener('abort', cancel, { once: true });
      });
    },
  };
  const f = await fixture(backend);
  const headers = { cookie: await f.pair() };
  const post = (body: string) => f.send('/lecturer/hall/light', { method: 'POST', body, headers });
  expect((await post('{"state":"on","deviceId":"other"}')).status).toBe(400);
  expect((await post('{"state":"' + 'x'.repeat(300) + '"}')).status).toBe(400);
  expect(started).not.toHaveBeenCalled();
  const pending = post('{"state":"on"}');
  await vi.waitFor(() => expect(started).toHaveBeenCalledTimes(1));
  const busy = await post('{"state":"off"}');
  expect(busy.status).toBe(409);
  expect(JSON.parse(busy.body)).toEqual({ status: 'busy' });
  await f.admin('revoke');
  expect((await pending).status).toBe(401);
  expect((await post('{"state":"off"}')).status).toBe(401);
  expect(started).toHaveBeenCalledTimes(1);
  expect(await f.pair()).not.toBe(headers.cookie);
});

test('synthetic backend returns a terminal result, never observed physical state', async () => {
  const f = await fixture();
  const headers = { cookie: await f.pair() };
  const result = await f.send('/lecturer/hall/light', { method: 'POST', body: '{"state":"off"}', headers });
  expect(result.status).toBe(200);
  const body = JSON.parse(result.body);
  expect(body).toMatchObject({ status: 'succeeded', commandId: expect.any(String) });
  expect(Object.keys(body).sort()).toEqual(['commandId', 'status']);
});

test('revocation bounds HTTP wait even if the backend ignores abort; new commands stay busy until drain', async () => {
  let finish: (() => void) | undefined;
  let commandSignal: AbortSignal | undefined;
  const started = vi.fn();
  const backend: LecturerBackend = {
    ...createLecturerDemoBackend(),
    setLight(_state, signal) {
      started();
      commandSignal = signal;
      return new Promise((resolve) => {
        finish = () => resolve({ status: 'succeeded', commandId: 'late-fixture-result' });
      });
    },
  };
  const f = await fixture(backend);
  cleanup.push(() => finish?.());
  const first = await f.pair();
  const post = (cookie: string) => f.send('/lecturer/hall/light', {
    method: 'POST', body: '{"state":"on"}', headers: { cookie },
  });
  const pending = post(first);
  await vi.waitFor(() => expect(started).toHaveBeenCalledTimes(1));
  await f.admin('revoke');
  expect(commandSignal?.aborted).toBe(true);
  expect((await pending).status).toBe(401);
  const second = await f.pair();
  expect((await post(second)).status).toBe(409);
  expect(started).toHaveBeenCalledTimes(1);
  finish?.();
  await Promise.resolve();
  const next = post(second);
  await vi.waitFor(() => expect(started).toHaveBeenCalledTimes(2));
  finish?.();
  expect(JSON.parse((await next).body)).toMatchObject({ status: 'succeeded' });
});

test('an uncooperative backend cannot extend the twelve-second HTTP command deadline', async () => {
  let finish: (() => void) | undefined;
  let signal: AbortSignal | undefined;
  const backend: LecturerBackend = {
    ...createLecturerDemoBackend(),
    setLight(_state, value) {
      signal = value;
      return new Promise((resolve) => {
        finish = () => resolve({ status: 'succeeded', commandId: 'late-fixture-result' });
      });
    },
  };
  const f = await fixture(backend);
  cleanup.push(() => finish?.());
  const headers = { cookie: await f.pair() };
  const send = () => f.send('/lecturer/hall/light', { method: 'POST', body: '{"state":"off"}', headers });
  const result = await send();
  expect(result.status).toBe(200);
  expect(JSON.parse(result.body)).toEqual({ status: 'unknown', reason: 'timeout' });
  expect(signal?.aborted).toBe(true);
  expect((await send()).status).toBe(409);
  finish?.();
}, 20_000);

test('authorized lifecycle revisions serialize and committed policies govern subsequent Gate observations', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orfio-lecture-workflow-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const database = join(dir, 'lecture.sqlite');
  initializeDatabase(database);
  seedDemoDatabase(database);
  const db = new DatabaseSync(database);
  cleanup.push(() => db.close());
  const lectureId = 'demo-lecture-001';
  db.exec("UPDATE students SET rfid_uid = '00DE0002' WHERE id = 'demo-student-002'");
  const now = new Date('2030-01-15T09:00:00.000Z');
  const f = await fixture(createLecturerBackend(database, new HallCommandService('hall-01', 'light-01'), () => now));
  const room = '/lecturer/room?lectureId=' + lectureId;
  expect((await f.send(room)).status).toBe(401);
  expect((await f.send('/lecturer/lecture', { method: 'POST', body: '{}' })).status).toBe(401);
  const cookie = await f.pair();
  const headers = { cookie };
  const send = (action: string, expectedRevision: number, value?: string, extra = {}) =>
    f.send('/lecturer/lecture', { method: 'POST', body: JSON.stringify({ lectureId, expectedRevision, action, value }),
      headers: { ...headers, ...extra } });
  expect((await send('start', 0, undefined, { origin: 'https://different.example' })).status).toBe(403);
  expect((await send('entry', 0, 'open')).status).toBe(400);
  expect((await f.send(room + '&lectureId=other', { headers })).status).toBe(400);
  expect((await f.send('/lecturer/room?lectureId=missing', { headers })).status).toBe(404);
  db.prepare('UPDATE lectures SET title = ? WHERE id = ?').run('x'.repeat(2049), lectureId);
  expect((await send('start', 0)).status).toBe(503);
  expect(db.prepare('SELECT status FROM lectures WHERE id = ?').get(lectureId)?.status).toBe('scheduled');
  db.prepare('UPDATE lectures SET title = ? WHERE id = ?').run('Demo Lecture', lectureId);
  expect((await send('start', 0)).status).toBe(200);

  const engine = new AttendanceEngine(database);
  function entry(sequence: number, uid: string) {
    const stamp = new Date(now.getTime() + sequence).toISOString();
    const common = { schemaVersion: 1, deviceId: 'synthetic-gate', uptimeMs: sequence } as const;
    engine.process({ receivedAt: stamp, event: { ...common, type: 'rfid.scanned', id: 'scan-' + sequence, payload: { uid } } });
    return engine.process({ receivedAt: stamp, event: { ...common, type: 'passage.detected',
      id: 'entry-' + sequence, payload: { direction: 'entry' } } });
  }
  expect(entry(1, '00DE0001')).toMatchObject({ decision: { doorOutcome: { status: 'allowed_no_credit' }, occupancyAfter: 1 } });
  const contenders = await Promise.all([send('attendance', 1, 'open'), send('attendance', 1, 'open')]);
  expect(contenders.map((result) => result.status).sort()).toEqual([200, 409]);
  expect(contenders.find((result) => result.status === 409)?.body).toBe('{"reason":"stale"}');
  expect(JSON.parse(contenders.find((result) => result.status === 200)!.body).selected).toMatchObject({
    revision: 2, attendancePolicy: 'open', entryPolicy: 'allowed',
  });
  expect(entry(2, '00DE0001')).toMatchObject({ decision: { doorOutcome: { status: 'accepted' }, occupancyAfter: 2 } });
  const blocked = await send('entry', 2, 'blocked');
  expect(blocked.status).toBe(200);
  expect(JSON.parse(blocked.body)).toMatchObject({ selected: { attendancePolicy: 'open', entryPolicy: 'blocked' },
    snapshot: { occupancy: 2, lecture: { creditedCount: 1 } } });
  expect(entry(3, '00DE0002')).toMatchObject({ decision: { doorOutcome: { status: 'entry_blocked' }, occupancyAfter: 3 } });
  const ended = await send('end', 3);
  expect(ended.status).toBe(200);
  expect(JSON.parse(ended.body)).toMatchObject({ activeLectureId: null, selected: { status: 'ended' }, snapshot: { occupancy: 3 } });
  expect(entry(4, '00DE0002')).toMatchObject({ decision: { doorOutcome: { status: 'allowed_no_credit' },
    lectureId: null, occupancyAfter: 4 } });
  expect(db.prepare('SELECT count(*) AS count FROM attendance WHERE credited = 1').get()?.count).toBe(1);
  const audit = db.prepare('SELECT actor, action, previous_metadata, new_metadata, created_at FROM audit_log ORDER BY id').all();
  expect(audit.map((row) => row.action)).toEqual(['lecture.start', 'lecture.attendance', 'lecture.entry', 'lecture.end']);
  expect(audit[2]).toMatchObject({ actor: 'lecturer', created_at: now.toISOString(),
    previous_metadata: '{"status":"active","entryPolicy":"allowed","attendancePolicy":"open"}',
    new_metadata: '{"status":"active","entryPolicy":"blocked","attendancePolicy":"open"}' });
  await f.admin('revoke');
  expect((await send('end', 4)).status).toBe(401);
});

test('concurrent start requests for overlapping lectures admit exactly one', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orfio-lecture-starts-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const database = join(dir, 'lecture.sqlite');
  initializeDatabase(database);
  seedDemoDatabase(database);
  const db = new DatabaseSync(database);
  cleanup.push(() => db.close());
  db.exec(`INSERT INTO lectures
    SELECT 'other', course_code, title, starts_at, ends_at, status, capacity, entry_policy, attendance_policy
    FROM lectures WHERE id = 'demo-lecture-001'`);
  const clock = () => new Date('2030-01-15T09:20:00.000Z');
  const f = await fixture(createLecturerBackend(database, new HallCommandService('hall-01', 'light-01'), clock));
  const cookie = await f.pair();
  const contenders = await Promise.all(['demo-lecture-001', 'other'].map((lectureId) =>
    f.send('/lecturer/lecture', { method: 'POST', headers: { cookie },
      body: JSON.stringify({ lectureId, expectedRevision: 0, action: 'start' }) })));
  expect(contenders.map((result) => result.status).sort()).toEqual([200, 409]);
  expect(contenders.find((result) => result.status === 409)?.body).toBe('{"reason":"active_conflict"}');
  expect(db.prepare("SELECT count(*) AS count FROM lectures WHERE status = 'active'").get()?.count).toBe(1);
  expect(db.prepare('SELECT count(*) AS count FROM audit_log').get()?.count).toBe(1);
});

test('assistant API shares lecturer authorization, revisions and single-flight Hall admission', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orfio-assistant-https-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const database = join(dir, 'assistant.sqlite');
  initializeDatabase(database); seedDemoDatabase(database);
  const lectureId = 'demo-lecture-001';
  let finish: ((value: { status: 'unavailable' }) => void) | undefined;
  const backend = createLecturerBackend(database, new HallCommandService('hall-01', 'light-01'),
    () => new Date('2030-01-15T09:05:00.000Z'));
  const light = vi.spyOn(backend, 'setLight').mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const f = await fixture(backend);
  const send = (body: object, headers?: Record<string, string>) => f.send('/lecturer/assistant',
    { method: 'POST', body: JSON.stringify(body), headers });
  const start = { action: 'propose', text: 'start lecture', lectureId };
  expect((await send(start)).status).toBe(401);
  const headers = { cookie: await f.pair() };
  expect((await send(start, { ...headers, origin: 'https://different.example' })).status).toBe(403);
  expect((await send({ ...start, intent: 'light-on' }, headers)).status).toBe(400);
  expect(JSON.parse((await send({ action: 'propose', text: 'room occupancy' }, headers)).body))
    .toMatchObject({ status: 'answer', metric: 'occupancy', count: 0 });
  const proposal = JSON.parse((await send(start, headers)).body);
  expect(proposal).toMatchObject({ status: 'confirm', target: { kind: 'lecture', change: { action: 'start', lectureId } } });
  expect(backend.management?.read(lectureId)?.selected?.status).toBe('scheduled');
  const confirm = { action: 'confirm', token: proposal.token, lectureId };
  expect(JSON.parse((await send(confirm, headers)).body)).toMatchObject({ status: 'lecture', result: { status: 'ok' } });
  expect(JSON.parse((await send(confirm, headers)).body)).toEqual({ status: 'rejected' });
  const p = JSON.parse((await send({ action: 'propose', text: 'light on' }, headers)).body);
  const pending = send({ action: 'confirm', token: p.token }, headers);
  try {
    await vi.waitFor(() => expect(light).toHaveBeenCalledTimes(1));
    const direct = await f.send('/lecturer/hall/light', { method: 'POST', headers, body: '{"state":"off"}' });
    expect(direct.status).toBe(409);
    expect(light).toHaveBeenCalledTimes(1);
  } finally { finish?.({ status: 'unavailable' }); }
  expect(JSON.parse((await pending).body)).toEqual({ status: 'light', result: { status: 'unavailable' } });
  const q = JSON.parse((await send({ action: 'propose', text: 'open attendance', lectureId }, headers)).body);
  expect((await send({ action: 'cancel' }, headers)).status).toBe(204);
  expect(JSON.parse((await send({ action: 'confirm', token: q.token, lectureId }, headers)).body)).toEqual({ status: 'rejected' });
  const old = JSON.parse((await send(start, headers)).body);
  await f.admin('revoke');
  expect((await send({ action: 'confirm', token: old.token, lectureId }, headers)).status).toBe(401);
  const newHeaders = { cookie: await f.pair() };
  expect(JSON.parse((await send({ action: 'confirm', token: old.token, lectureId }, newHeaders)).body)).toEqual({ status: 'rejected' });
}, 10000);

test('cloud interpretation requires per-request consent, respects local priority and cannot resurrect canceled proposals', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orfio-assistant-cloud-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const database = join(dir, 'assistant.sqlite');
  initializeDatabase(database); seedDemoDatabase(database);
  const backend = createLecturerBackend(database, new HallCommandService('hall-01', 'light-01'),
    () => new Date('2030-01-15T09:05:00.000Z'));
  let finish: ((intent: 'start-lecture') => void) | undefined;
  const provider = vi.fn<import('./gemini-intent.js').IntentProvider>()
    .mockResolvedValueOnce('start-lecture').mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const f = await fixture(backend, provider);
  const headers = { cookie: await f.pair() };
  const send = (body: object) => f.send('/lecturer/assistant', { method: 'POST', body: JSON.stringify(body), headers });
  const request = { action: 'propose', text: 'Please begin the lesson', lectureId: 'demo-lecture-001' };
  expect(JSON.parse((await send(request)).body)).toEqual({ status: 'unsupported' });
  expect(JSON.parse((await send({ ...request, text: 'room occupancy', cloudConsent: true })).body)).toMatchObject({ status: 'answer' });
  expect(provider).not.toHaveBeenCalled();
  const proposal = JSON.parse((await send({ ...request, cloudConsent: true })).body);
  expect(proposal).toMatchObject({ status: 'confirm', intent: 'start-lecture' });
  expect(backend.management?.read(request.lectureId)?.selected?.status).toBe('scheduled');
  const pending = send({ ...request, cloudConsent: true });
  try {
    await vi.waitFor(() => expect(provider).toHaveBeenCalledTimes(2));
    expect((await send({ action: 'cancel' })).status).toBe(204);
    expect(provider.mock.calls[1]?.[1].aborted).toBe(true);
    expect(JSON.parse((await pending).body)).toEqual({ status: 'unsupported' });
    expect(JSON.parse((await send({ ...request, cloudConsent: true })).body)).toEqual({ status: 'unsupported' });
    expect(provider).toHaveBeenCalledTimes(2);
  } finally { finish?.('start-lecture'); }
  expect(JSON.parse((await send({ action: 'confirm', token: proposal.token, lectureId: request.lectureId })).body))
    .toEqual({ status: 'rejected' });
  expect(backend.management?.read(request.lectureId)?.selected?.status).toBe('scheduled');
}, 10000);

test('the five-second provider response deadline and revoke do not wait for a stalled provider', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orfio-assistant-deadline-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const database = join(dir, 'assistant.sqlite');
  initializeDatabase(database); seedDemoDatabase(database);
  const backend = createLecturerBackend(database, new HallCommandService('hall-01', 'light-01'),
    () => new Date('2030-01-15T09:05:00.000Z'));
  let finish: ((intent: 'end-lecture') => void) | undefined;
  const provider = vi.fn<import('./gemini-intent.js').IntentProvider>()
    .mockImplementationOnce(() => new Promise(() => {}))
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const cloud = { action: 'propose', text: 'Kindly commence the session', lectureId: 'demo-lecture-001', cloudConsent: true };
  const local = { ...cloud, text: 'room occupancy' };
  const send = (f: Awaited<ReturnType<typeof fixture>>, cookie: string, body: object) => f.send('/lecturer/assistant',
    { method: 'POST', body: JSON.stringify(body), headers: { cookie } });
  // The first listener's provider never settles, including after its deadline.
  const first = await fixture(backend, provider);
  const firstCookie = await first.pair();
  const started = performance.now();
  const timed = await send(first, firstCookie, cloud);
  expect(performance.now() - started).toBeLessThan(8000);
  expect(timed.status).toBe(200);
  expect(JSON.parse(timed.body)).toEqual({ status: 'unsupported' });
  expect(provider.mock.calls[0]?.[1].aborted).toBe(true);
  expect(JSON.parse((await send(first, firstCookie, local)).body)).toMatchObject({ status: 'answer' });
  expect(JSON.parse((await send(first, firstCookie, cloud)).body)).toEqual({ status: 'unsupported' });
  expect(provider).toHaveBeenCalledTimes(1);

  const second = await fixture(backend, provider);
  const pending = send(second, await second.pair(), cloud);
  try {
    await vi.waitFor(() => expect(provider).toHaveBeenCalledTimes(2));
    await second.admin('revoke');
    expect((await pending).status).toBe(401);
    const newCookie = await second.pair();
    expect(JSON.parse((await send(second, newCookie, cloud)).body)).toEqual({ status: 'unsupported' });
    expect(provider).toHaveBeenCalledTimes(2);
    const current = JSON.parse((await send(second, newCookie, { ...local, text: 'start lecture' })).body);
    expect(current).toMatchObject({ status: 'confirm', intent: 'start-lecture' });
    finish?.('end-lecture');
    const result = await send(second, newCookie, { action: 'confirm', token: current.token, lectureId: cloud.lectureId });
    expect(JSON.parse(result.body)).toMatchObject({ status: 'lecture', result: { status: 'ok' } });
  } finally { finish?.('end-lecture'); }
}, 12000);

test('replacement and browser disconnect abort the response while retaining the provider slot until settlement', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orfio-assistant-replace-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const database = join(dir, 'assistant.sqlite');
  initializeDatabase(database); seedDemoDatabase(database);
  const backend = createLecturerBackend(database, new HallCommandService('hall-01', 'light-01'),
    () => new Date('2030-01-15T09:05:00.000Z'));
  let finish: ((intent: 'end-lecture') => void) | undefined;
  const provider = vi.fn<import('./gemini-intent.js').IntentProvider>()
    .mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const f = await fixture(backend, provider);
  const headers = { cookie: await f.pair() };
  const send = (body: object, signal?: AbortSignal) => f.send('/lecturer/assistant',
    { method: 'POST', body: JSON.stringify(body), headers, signal });
  const input = { action: 'propose', text: 'Kindly commence the session', lectureId: 'demo-lecture-001', cloudConsent: true };
  const pending = send(input);
  try {
    await vi.waitFor(() => expect(provider).toHaveBeenCalledTimes(1));
    const newest = JSON.parse((await send({ ...input, text: 'start lecture' })).body);
    expect(newest).toMatchObject({ status: 'confirm', intent: 'start-lecture' });
    expect(JSON.parse((await pending).body)).toEqual({ status: 'unsupported' });
    expect(provider.mock.calls[0]?.[1].aborted).toBe(true);
    finish?.('end-lecture');
    expect(JSON.parse((await send({ action: 'confirm', token: newest.token, lectureId: input.lectureId })).body))
      .toMatchObject({ status: 'lecture', result: { status: 'ok' } });

    const controller = new AbortController();
    const disconnected = expect(send(input, controller.signal)).rejects.toThrow(/abort/i);
    await vi.waitFor(() => expect(provider).toHaveBeenCalledTimes(2));
    controller.abort();
    await disconnected;
    await vi.waitFor(() => expect(provider.mock.calls[1]?.[1].aborted).toBe(true));
    expect(JSON.parse((await send(input)).body)).toEqual({ status: 'unsupported' });
    expect(provider).toHaveBeenCalledTimes(2);
  } finally { finish?.('end-lecture'); }
});

test('manual correction is private, atomic, idempotent and preserves original physical entry', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orfio-manual-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const database = join(dir, 'manual.sqlite');
  initializeDatabase(database); seedDemoDatabase(database);
  const db = new DatabaseSync(database);
  cleanup.push(() => db.close());
  db.exec("UPDATE lectures SET status = 'active', attendance_policy = 'open', capacity = 10");
  const lectureId = 'demo-lecture-001';
  const stamp = '2030-01-15T09:05:00.000Z';
  const engine = new AttendanceEngine(database);
  const entry = (id: string, at = stamp) => engine.process({ receivedAt: at, event: {
    schemaVersion: 1, deviceId: 'synthetic-gate', id, type: 'passage.detected', uptimeMs: 1, payload: { direction: 'entry' },
  } });
  const time = (offset: number) => new Date(Date.parse(stamp) + offset).toISOString();
  entry('valid-one');
  entry('valid-two', time(1000));
  entry('legacy', time(2000));
  db.exec("UPDATE attendance_event_results SET result_json = json_remove(result_json, '$.manualIdentityEvidence') WHERE device_event_id = 'legacy'");
  db.exec("UPDATE lectures SET attendance_policy = 'closed'");
  entry('closed-entry', time(3000));
  db.exec("UPDATE lectures SET attendance_policy = 'open', entry_policy = 'blocked'");
  entry('blocked-entry', time(4000));
  db.exec("UPDATE lectures SET entry_policy = 'allowed', capacity = 1");
  entry('full-entry', time(5000));
  db.exec("UPDATE lectures SET capacity = 30");
  entry('out-of-order', time(-1000));
  entry('invalid-transition', time(6000));
  entry('extended-v1', time(7000));
  db.exec(`UPDATE attendance_event_results
    SET result_json = json_set(result_json, '$.occupancyAfter', 999) WHERE device_event_id = 'invalid-transition';
    UPDATE attendance_event_results
    SET result_json = json_set(result_json, '$.manualIdentityEvidence.extra', 1) WHERE device_event_id = 'extended-v1'`);
  entry('ambiguous', time(8100));
  const f = await fixture(createLecturerBackend(database, new HallCommandService('hall-01', 'light-01'),
    () => new Date('2030-01-15T09:10:00.000Z')));
  const url = '/lecturer/manual/passages?lectureId=' + lectureId;
  const correction = { lectureId, passageId: 'valid-one', universityId: 'DEMO-0001', reason: 'Verified university card' };
  const post = (body: object, headers?: Record<string, string>) => f.send('/lecturer/manual/correct',
    { method: 'POST', body: JSON.stringify(body), headers });
  expect((await f.send(url)).status).toBe(401);
  expect((await post(correction)).status).toBe(401);
  const headers = { cookie: await f.pair() };
  expect((await post(correction, { ...headers, origin: 'https://other.example' })).status).toBe(403);
  expect((await post({ ...correction, unexpected: true }, headers)).status).toBe(400);
  expect((await f.send(url + '&lectureId=other', { headers })).status).toBe(400);
  const listed = async () => JSON.parse((await f.send(url, { headers })).body);
  expect((await listed()).passages[0]).toEqual({ passageId: 'ambiguous', receivedAt: time(8100) });
  // A later, ineligible observation on the same displayed second invalidates
  // the selected candidate before commit even though the other entry is hidden.
  db.exec("UPDATE lectures SET attendance_policy = 'closed'");
  entry('same-second', time(8900));
  db.exec("UPDATE lectures SET attendance_policy = 'open'");
  expect(await listed()).toEqual({
    passages: [{ passageId: 'valid-two', receivedAt: time(1000) }, { passageId: 'valid-one', receivedAt: stamp }], truncated: false,
  });
  const original = db.prepare('SELECT * FROM presence_events ORDER BY rowid').all();
  const receipts = db.prepare('SELECT * FROM attendance_event_results ORDER BY rowid').all();
  for (const passageId of ['closed-entry', 'blocked-entry', 'full-entry', 'out-of-order', 'invalid-transition',
    'extended-v1', 'ambiguous', 'same-second', 'legacy', 'missing']) {
    expect(JSON.parse((await post({ ...correction, passageId }, headers)).body)).toEqual({ reason: 'passage_ineligible' });
  }
  expect(JSON.parse((await post({ ...correction, universityId: 'missing' }, headers)).body)).toEqual({ reason: 'student_unavailable' });
  db.exec("UPDATE students SET active = 0 WHERE university_id = 'DEMO-0002'");
  expect(JSON.parse((await post({ ...correction, universityId: 'DEMO-0002' }, headers)).body))
    .toEqual({ reason: 'student_unavailable' });
  db.exec("UPDATE lectures SET attendance_policy = 'closed'");
  expect(JSON.parse((await post(correction, headers)).body)).toEqual({ reason: 'lecture_unavailable' });
  db.exec("UPDATE lectures SET attendance_policy = 'open'");
  db.exec("CREATE TRIGGER reject_manual BEFORE INSERT ON manual_attendance_corrections BEGIN SELECT raise(ABORT, 'test rollback'); END");
  expect((await post(correction, headers)).status).toBe(503);
  expect(db.prepare('SELECT * FROM attendance').all()).toEqual([]);
  expect(db.prepare('SELECT * FROM audit_log').all()).toEqual([]);
  db.exec('DROP TRIGGER reject_manual');
  const results = await Promise.all([post(correction, headers), post(correction, headers)]);
  expect(results.map(r => r.status)).toEqual([200, 200]);
  expect(results.map(r => JSON.parse(r.body).replayed).sort()).toEqual([false, true]);
  expect(JSON.parse((await post({ ...correction, universityId: 'DEMO-0002' }, headers)).body)).toEqual({ reason: 'passage_used' });
  expect(JSON.parse((await post({ ...correction, passageId: 'valid-two' }, headers)).body)).toEqual({ reason: 'already_recorded' });
  expect(db.prepare('SELECT method, credited, check_in_at FROM attendance').all()).toEqual([{ method: 'manual', credited: 1, check_in_at: stamp }]);
  expect(db.prepare('SELECT count(*) AS count FROM audit_log').get()?.count).toBe(1);
  expect(db.prepare('SELECT count(*) AS count FROM manual_attendance_corrections').get()?.count).toBe(1);
  expect(db.prepare('SELECT * FROM presence_events ORDER BY rowid').all()).toEqual(original);
  expect(db.prepare('SELECT * FROM attendance_event_results ORDER BY rowid').all()).toEqual(receipts);
  expect(db.prepare('SELECT count FROM room_occupancy').get()?.count).toBe(11);
  expect((await f.send('/lecturer/attendance.csv?lectureId=' + lectureId, { headers })).body).toContain('manual');
  expect(JSON.parse((await f.send('/lecturer/room?lectureId=' + lectureId, { headers })).body).snapshot)
    .toMatchObject({ occupancy: 11, lecture: { creditedCount: 1 } });
  await f.admin('revoke');
  expect((await post(correction, headers)).status).toBe(401);
}, 10000);

test('combined assistant policies govern correction eligibility while link health remains diagnostic', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orfio-integrated-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const database = join(dir, 'combined.sqlite');
  initializeDatabase(database); seedDemoDatabase(database);
  const lectureId = 'demo-lecture-001';
  let wall = Date.parse('2030-01-15T09:05:00.000Z');
  const now = () => new Date(wall);
  let healthClock = 0;
  const health = new DeviceHealthMonitor({ gate: 'synthetic-gate' }, () => healthClock);
  health.beginSubscription();
  const heartbeat = { schemaVersion: 1, deviceId: 'synthetic-gate', connectionId: '1234567890abcdef',
    kind: 'heartbeat', sequence: 1, uptimeMs: 0 };
  expect(health.receive('orfio/v1/gate/status', Buffer.from(JSON.stringify(heartbeat)), 1, false)).toBe(true);
  const f = await fixture(createLecturerBackend(database, new HallCommandService('hall-01', 'light-01'), now, health));
  const headers = { cookie: await f.pair() };
  const post = (path: string, body: object) => f.send(path, { method: 'POST', headers, body: JSON.stringify(body) });
  async function command(text: string) {
    const proposal = JSON.parse((await post('/lecturer/assistant', { action: 'propose', text, lectureId })).body);
    expect(proposal.status).toBe('confirm');
    return JSON.parse((await post('/lecturer/assistant', { action: 'confirm', token: proposal.token, lectureId })).body);
  }
  const start = await command('start lecture');
  expect(start).toMatchObject({ status: 'lecture', result: { status: 'ok', room: { snapshot: {
    occupancy: 0, deviceTelemetry: { gate: 'online', hall: 'unknown' },
  } } } });
  const engine = new AttendanceEngine(database);
  const entry = (id: string) => engine.process({ receivedAt: now().toISOString(), event: {
    schemaVersion: 1, id, deviceId: 'synthetic-gate', uptimeMs: 1, type: 'passage.detected', payload: { direction: 'entry' },
  } });
  entry('before-open');
  expect(await command('افتح الحضور')).toMatchObject({ status: 'lecture', result: { status: 'ok' } });
  wall += 1000;
  entry('eligible-entry');
  const candidates = () => f.send('/lecturer/manual/passages?lectureId=' + lectureId, { headers });
  const correction = { lectureId, passageId: 'eligible-entry', universityId: 'DEMO-0001', reason: 'Synthetic verified card' };
  expect(JSON.parse((await candidates()).body).passages.map((p: { passageId: string }) => p.passageId)).toEqual(['eligible-entry']);
  expect(await command('اقفل الحضور')).toMatchObject({ status: 'lecture', result: { status: 'ok' } });
  expect((await candidates()).status).toBe(409);
  expect((await post('/lecturer/manual/correct', correction)).status).toBe(409);
  expect(await command('open attendance')).toMatchObject({ status: 'lecture', result: { status: 'ok' } });
  healthClock = 15_000;
  expect((await post('/lecturer/manual/correct', correction)).status).toBe(200);
  expect(JSON.parse((await post('/lecturer/assistant', { action: 'propose', text: 'attendance count' })).body))
    .toMatchObject({ status: 'answer', metric: 'attendance', count: 1 });
  expect(JSON.parse((await post('/lecturer/assistant', { action: 'propose', text: 'room occupancy' })).body))
    .toMatchObject({ status: 'answer', metric: 'occupancy', count: 2 });
  const room = JSON.parse((await f.send('/lecturer/room?lectureId=' + lectureId, { headers })).body);
  expect(room.snapshot).toMatchObject({ occupancy: 2, deviceTelemetry: { gate: 'stale', hall: 'unknown' },
    lecture: { state: 'active', creditedCount: 1 } });
  expect((await f.send('/lecturer/attendance.csv?lectureId=' + lectureId, { headers })).body).toContain('manual');
  expect(await command('light on')).toEqual({ status: 'light', result: { status: 'unavailable' } });
}, 10000);
