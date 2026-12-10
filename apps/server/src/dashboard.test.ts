import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { dashboardSnapshotSchema } from '@orfio/contracts';
import { initializeDatabase, seedDemoDatabase } from '@orfio/db';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { createServer } from './app.js';
import { AttendanceEngine } from './attendance-engine.js';

const start = '2030-01-15T09:00:00.000Z';
const end = '2030-01-15T10:00:00.000Z';
const url = '/dashboard/snapshot';
let directory: string;
let path: string;
let db: DatabaseSync;
let server: ReturnType<typeof createServer>;
let now: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'orfio-dashboard-'));
  path = join(directory, 'dashboard.sqlite');
  initializeDatabase(path);
  seedDemoDatabase(path);
  db = new DatabaseSync(path);
  now = start;
  server = createServer({ dashboardDatabasePath: path, now: () => new Date(now) });
});

afterEach(async () => {
  await server.close();
  db.close();
  rmSync(directory, { recursive: true, force: true });
});

async function snapshot() {
  const result = await server.inject(url);
  expect(result.statusCode).toBe(200);
  expect(result.headers['cache-control']).toBe('no-store');
  return dashboardSnapshotSchema.parse(result.json());
}

test('shares F-04’s inclusive start, exclusive end and ambiguity rules', async () => {
  expect(await snapshot()).toMatchObject({ occupancy: 0, deviceTelemetry: 'unavailable', recentPassages: [],
    lecture: { state: 'none', next: { courseCode: 'UR112-DEMO', startsAt: start, endsAt: end } } });

  db.exec("UPDATE lectures SET status = 'active'");
  now = '2030-01-15T08:59:59.999Z';
  expect((await snapshot()).lecture).toEqual({ state: 'none', next: null });
  now = start;
  expect((await snapshot()).lecture).toMatchObject({ state: 'active', creditedCount: 0, entryPolicy: 'allowed', attendancePolicy: 'closed' });

  db.exec(`INSERT INTO lectures (id, course_code, title, starts_at, ends_at, status, capacity, entry_policy, attendance_policy)
    SELECT 'other', course_code, title, starts_at, ends_at, status, capacity, entry_policy, attendance_policy FROM lectures`);
  expect((await snapshot()).lecture).toEqual({ state: 'ambiguous' });
  now = end;
  expect((await snapshot()).lecture).toEqual({ state: 'none', next: null });
});

test('returns independent occupancy and credit with no student, device or event identifiers', async () => {
  db.exec("UPDATE lectures SET status = 'active', attendance_policy = 'open'");
  db.prepare(`INSERT INTO attendance (lecture_id, student_id, method, credited, check_in_at)
    VALUES ('demo-lecture-001', 'demo-student-002', 'fixture', 0, ?)`).run(start);
  const engine = new AttendanceEngine(path);
  const envelope = { schemaVersion: 1, deviceId: 'private-gate-01', uptimeMs: 0 } as const;
  engine.process({ receivedAt: start, event: { ...envelope, id: 'private-scan-01', type: 'rfid.scanned', payload: { uid: '00DE0001' } } });
  engine.process({ receivedAt: start, event: { ...envelope, id: 'private-entry-01', type: 'passage.detected', payload: { direction: 'entry' } } });
  expect(await snapshot()).toMatchObject({ occupancy: 1, lecture: { creditedCount: 1 } });
  engine.process({ receivedAt: start, event: { ...envelope, id: 'private-exit-01', type: 'passage.detected', payload: { direction: 'exit' } } });

  const report = await snapshot();
  expect(report).toEqual({
    asOf: start, occupancy: 0, deviceTelemetry: 'unavailable',
    lecture: { state: 'active', courseCode: 'UR112-DEMO', title: 'Demo Lecture', capacity: 30,
      startsAt: start, endsAt: end, entryPolicy: 'allowed', attendancePolicy: 'open', creditedCount: 1 },
    recentPassages: [{ direction: 'exit', receivedAt: start }, { direction: 'entry', receivedAt: start }],
  });
  expect(JSON.stringify(report)).not.toMatch(/demo-student|Demo Student|DEMO-000|00DE|private-|(student|device|event)Id|rfid/i);
});

test('rejects non-loopback peers and hostnames even with spoofed forwarded addresses', async () => {
  const remote = await server.inject({ url, remoteAddress: '192.168.1.2', headers: { host: 'localhost', 'x-forwarded-for': '127.0.0.1' } });
  const rebound = await server.inject({ url, remoteAddress: '127.0.0.1', headers: { host: 'elsewhere.example' } });
  expect(remote.statusCode).toBe(403);
  expect(rebound.statusCode).toBe(403);
});

test('reports an unavailable database without disclosing its path', async () => {
  const unavailable = createServer({ dashboardDatabasePath: join(directory, 'private-missing.sqlite') });
  try {
    const result = await unavailable.inject(url);
    expect(result.statusCode).toBe(503);
    expect(result.json()).toEqual({ error: 'Dashboard database unavailable' });
    expect((await unavailable.inject('/health')).statusCode).toBe(200);
  } finally {
    await unavailable.close();
  }
});
