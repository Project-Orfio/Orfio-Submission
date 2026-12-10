import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { initializeDatabase, seedDemoDatabase } from '@orfio/db';
import { DeviceSimulator } from '@orfio/device-simulator';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { AttendanceEngine } from './attendance-engine.js';
import { DeviceGateway } from './device-gateway.js';
import type { ReceivedDeviceEvent } from './device-gateway.js';

const start = Date.parse('2030-01-15T09:00:00.000Z');
const time = (ms: number) => new Date(start + ms).toISOString();
const student = 'demo-student-001';
const lecture = 'demo-lecture-001';
const uid = '00DE0001';
let directory: string;
let path: string;
let engine: AttendanceEngine;

function fixture<T>(operation: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(path);
  try {
    return operation(db);
  } finally {
    db.close();
  }
}

function count(table: 'attendance' | 'presence_events' | 'attendance_event_results' | 'pending_gate_identity') {
  return fixture((db) => db.prepare(`SELECT count(*) AS count FROM ${table}`).get()?.count);
}

function scan(id: string, at: number, card = uid, deviceId = 'gate-01'): ReceivedDeviceEvent {
  return { receivedAt: time(at), event: { schemaVersion: 1, id, deviceId, uptimeMs: 800, type: 'rfid.scanned', payload: { uid: card } } };
}

function passage(id: string, at: number, direction: 'entry' | 'exit' = 'entry', deviceId = 'gate-01'): ReceivedDeviceEvent {
  return { receivedAt: time(at), event: { schemaVersion: 1, id, deviceId, uptimeMs: 1, type: 'passage.detected', payload: { direction } } };
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'orfio-attendance-'));
  path = join(directory, 'orfio.sqlite');
  initializeDatabase(path);
  seedDemoDatabase(path);
  fixture((db) => db.prepare('UPDATE lectures SET status = ?, attendance_policy = ? WHERE id = ?').run('active', 'open', lecture));
  engine = new AttendanceEngine(path);
});

afterEach(() => rmSync(directory, { recursive: true, force: true }));

test('a scan alone creates only pending identity and a valid entry records presence and one credit', () => {
  expect(engine.process(scan('scan-1', 0))).toMatchObject({ decision: { doorOutcome: { status: 'identity_pending' } } });
  expect(count('attendance')).toBe(0);
  expect(count('presence_events')).toBe(0);
  expect(fixture((db) => db.prepare('SELECT count FROM room_occupancy').get()?.count)).toBe(0);

  expect(engine.process(passage('entry-1', 5999))).toMatchObject({ decision: {
    occupancyBefore: 0, occupancyAfter: 1, studentId: student, lectureId: lecture,
    attendanceCredited: true, doorOutcome: { status: 'accepted' },
  } });
  expect(fixture((db) => db.prepare('SELECT received_at, device_uptime_ms FROM presence_events').get()))
    .toEqual({ received_at: time(5999), device_uptime_ms: 1 });
  expect(fixture((db) => db.prepare('SELECT check_in_at FROM attendance').get()?.check_in_at)).toBe(time(5999));
  expect(count('pending_gate_identity')).toBe(0);

  engine.process(scan('scan-2', 6100));
  expect(engine.process(passage('entry-2', 6200))).toMatchObject({ decision: {
    occupancyAfter: 2, attendanceCredited: false, doorOutcome: { status: 'allowed_no_credit' },
  } });
  expect(count('attendance')).toBe(1);
});

test('duplicate scans never refresh the window and the expiry boundary is exclusive', () => {
  engine = new AttendanceEngine(path, 2000);
  engine.process(scan('scan-1', 0));
  expect(engine.process(scan('scan-1', 1900))).toEqual({ status: 'duplicate' });
  expect(engine.process(passage('entry-1', 2000))).toMatchObject({ decision: {
    occupancyAfter: 1, studentId: null, attendanceCredited: false, doorOutcome: { status: 'scan_expired' },
  } });
  expect(count('pending_gate_identity')).toBe(0);
});

test('the latest distinct scan wins and cannot be used twice', () => {
  fixture((db) => db.prepare('UPDATE students SET rfid_uid = ? WHERE id = ?').run('00DE0002', 'demo-student-002'));
  engine.process(scan('scan-1', 0));
  engine.process(scan('scan-2', 1000, '00DE0002'));
  expect(engine.process(passage('entry-1', 6500))).toMatchObject({ decision: { studentId: 'demo-student-002', attendanceCredited: true } });
  expect(engine.process(passage('entry-2', 6501))).toMatchObject({ decision: { doorOutcome: { status: 'unidentified_entry' } } });
  expect(count('attendance')).toBe(1);
});

test.each(['unknown', 'inactive', 'revoked'] as const)('%s cards never receive credit', (scenario) => {
  const unknownUid = '00DE0002';
  if (scenario === 'inactive') {
    fixture((db) => db.prepare('UPDATE students SET rfid_uid = ?, active = 0 WHERE id = ?').run(unknownUid, 'demo-student-002'));
  }
  engine.process(scan('scan-active', 0));
  if (scenario === 'revoked') {
    fixture((db) => db.prepare('UPDATE students SET active = 0 WHERE id = ?').run(student));
  } else {
    expect(engine.process(scan('scan-latest', 1, unknownUid))).toMatchObject({ decision: { doorOutcome: { status: 'unknown_card' } } });
  }
  expect(engine.process(passage('entry-1', 10))).toMatchObject({ decision: {
    occupancyAfter: 1, studentId: null, attendanceCredited: false, doorOutcome: { status: 'unknown_card' },
  } });
  expect(count('attendance')).toBe(0);
});

test('exits at zero are recorded and exits never consume pending identity', () => {
  engine.process(scan('scan-1', 0));
  expect(engine.process(passage('exit-1', 10, 'exit'))).toMatchObject({ decision: {
    exitAtZero: true, occupancyAfter: 0, studentId: null, attendanceCredited: false,
  } });
  expect(count('pending_gate_identity')).toBe(1);
  expect(engine.process(passage('entry-1', 20))).toMatchObject({ decision: { attendanceCredited: true, occupancyAfter: 1 } });
  expect(engine.process(passage('exit-2', 30, 'exit'))).toMatchObject({ decision: { exitAtZero: false, occupancyAfter: 0 } });
  expect(count('presence_events')).toBe(3);
});

test('identity is gate-local and closing attendance preserves physical entry', () => {
  fixture((db) => db.prepare('UPDATE lectures SET attendance_policy = ? WHERE id = ?').run('closed', lecture));
  engine.process(scan('scan-1', 0));
  expect(engine.process(passage('other-gate', 10, 'entry', 'gate-02'))).toMatchObject({ decision: { studentId: null } });
  expect(engine.process(passage('entry-1', 20))).toMatchObject({ decision: {
    studentId: student, occupancyAfter: 2, attendanceCredited: false, doorOutcome: { status: 'allowed_no_credit' },
  } });
  expect(count('attendance')).toBe(0);
});

test('capacity is evaluated before entry and blocked or full passages still increment occupancy', () => {
  fixture((db) => {
    db.prepare('UPDATE lectures SET capacity = 1 WHERE id = ?').run(lecture);
    db.prepare('UPDATE students SET rfid_uid = ? WHERE id = ?').run('00DE0002', 'demo-student-002');
  });
  engine.process(scan('scan-1', 0));
  expect(engine.process(passage('fills-room', 1))).toMatchObject({ decision: {
    occupancyBefore: 0, occupancyAfter: 1, doorOutcome: { status: 'accepted' },
  } });
  engine.process(scan('scan-2', 2, '00DE0002'));
  expect(engine.process(passage('already-full', 3))).toMatchObject({ decision: {
    occupancyAfter: 2, studentId: 'demo-student-002', attendanceCredited: false, policyViolations: ['room_full'],
  } });
  fixture((db) => db.prepare('UPDATE lectures SET entry_policy = ? WHERE id = ?').run('blocked', lecture));
  expect(engine.process(passage('blocked-full', 4))).toMatchObject({ decision: {
    occupancyAfter: 3, policyViolations: ['entry_blocked', 'room_full'], doorOutcome: { status: 'entry_blocked' },
  } });
  expect(fixture((db) => db.prepare('SELECT diagnostics FROM presence_events WHERE device_event_id = ?').get('blocked-full')?.diagnostics))
    .toBe('{"policyViolations":["entry_blocked","room_full"],"exitAtZero":false}');
  expect(count('presence_events')).toBe(3);
  expect(count('attendance')).toBe(1);
});

test('blocked entry preserves an eligible identity and a physical crossing without credit', () => {
  fixture((db) => db.prepare('UPDATE lectures SET entry_policy = ? WHERE id = ?').run('blocked', lecture));
  engine.process(scan('scan-1', 0));
  expect(engine.process(passage('blocked-entry', 1))).toMatchObject({ decision: {
    studentId: student, occupancyAfter: 1, attendanceCredited: false,
    policyViolations: ['entry_blocked'], doorOutcome: { status: 'entry_blocked' },
  } });
  expect(count('presence_events')).toBe(1);
  expect(count('attendance')).toBe(0);
});

test('zero or overlapping active lectures never receive attendance while physical entries persist', () => {
  fixture((db) => db.prepare('UPDATE lectures SET status = ? WHERE id = ?').run('scheduled', lecture));
  engine.process(scan('scan-1', 0));
  expect(engine.process(passage('no-lecture', 1))).toMatchObject({ decision: {
    lectureId: null, occupancyAfter: 1, attendanceCredited: false, doorOutcome: { status: 'allowed_no_credit' },
  } });
  fixture((db) => {
    db.prepare('UPDATE lectures SET status = ? WHERE id = ?').run('active', lecture);
    db.prepare(`INSERT INTO lectures SELECT ?, course_code, title, starts_at, ends_at, status,
      capacity, entry_policy, attendance_policy FROM lectures WHERE id = ?`).run('overlap', lecture);
  });
  engine.process(scan('scan-2', 2));
  expect(engine.process(passage('overlap-entry', 3))).toMatchObject({ decision: {
    lectureId: null, occupancyAfter: 2, attendanceCredited: false, doorOutcome: { status: 'system_error' },
  } });
  expect(count('attendance')).toBe(0);
});

test('delayed scans and physical entries cannot replace, match, or consume newer identity', () => {
  engine.process(scan('new-scan', 100));
  expect(engine.process(scan('late-scan', 50, '00DE0002'))).toMatchObject({ decision: { doorOutcome: null } });
  expect(engine.process(passage('late-entry', 90))).toMatchObject({ decision: { occupancyAfter: 1, studentId: null, consumePending: false } });
  expect(engine.process(passage('current-entry', 110))).toMatchObject({ decision: { occupancyAfter: 2, studentId: student, attendanceCredited: true } });
  expect(engine.process(scan('late-after-consumption', 105))).toMatchObject({ decision: { doorOutcome: null } });
  expect(count('pending_gate_identity')).toBe(0);
});

test('pending identity and durable duplicate protection survive replacing the gateway and engine', async () => {
  const simulator = new DeviceSimulator('restart');
  const first = new DeviceGateway(simulator, { now: () => start, onEvent: (event) => { engine.process(event); } });
  const scanned = await simulator.scan(uid);
  first.close();

  engine = new AttendanceEngine(path);
  const second = new DeviceGateway(simulator, { now: () => start + 5000, onEvent: (event) => { engine.process(event); } });
  const entered = await simulator.passage('entry');
  second.close();

  engine = new AttendanceEngine(path);
  const replay = new DeviceGateway(simulator, { now: () => start + 10000, onEvent: (event) => { engine.process(event); } });
  try {
    await simulator.replay(scanned);
    await simulator.replay(entered);
    expect(count('attendance')).toBe(1);
    expect(count('attendance_event_results')).toBe(2);
    expect(count('presence_events')).toBe(1);
    expect(count('pending_gate_identity')).toBe(0);
    expect(fixture((db) => db.prepare('SELECT count FROM room_occupancy').get()?.count)).toBe(1);
  } finally {
    replay.close();
  }
});

test('a failed receipt write rolls back pending identity, presence, occupancy and attendance together', () => {
  engine.process(scan('scan-1', 0));
  fixture((db) => db.exec(`CREATE TRIGGER reject_event BEFORE INSERT ON attendance_event_results
    BEGIN SELECT raise(ABORT, 'forced receipt failure'); END`));
  expect(() => engine.process(passage('entry-1', 10))).toThrow('forced receipt failure');
  expect(count('attendance')).toBe(0);
  expect(count('presence_events')).toBe(0);
  expect(count('attendance_event_results')).toBe(1);
  expect(count('pending_gate_identity')).toBe(1);
  expect(fixture((db) => db.prepare('SELECT count FROM room_occupancy').get()?.count)).toBe(0);

  fixture((db) => db.exec('DROP TRIGGER reject_event'));
  expect(engine.process(passage('entry-1', 10))).toMatchObject({ decision: { occupancyAfter: 1, attendanceCredited: true } });
});

test('strict session binding rejects missing, unconfirmed, retired and cross-session identities durably', () => {
  engine = new AttendanceEngine(path, undefined, 'gate-01');
  const a = 'aaaaaaaaaaaaaaaa', b = 'bbbbbbbbbbbbbbbb';
  const startSession = (connectionId: string, at: number): ReceivedDeviceEvent => ({
    receivedAt: time(at), event: { schemaVersion: 1, id: 'gate-01:session-' + connectionId, deviceId: 'gate-01',
      type: 'gate.session.started', uptimeMs: at, payload: { connectionId } },
  });
  const tagged = (message: ReceivedDeviceEvent, connectionId: string): ReceivedDeviceEvent => {
    if (message.event.type !== 'rfid.scanned' && message.event.type !== 'passage.detected') throw new Error('Invalid test event');
    return { ...message, event: { ...message.event, connectionId } };
  };
  expect(engine.process(tagged(scan('unconfirmed', 0), a))).toEqual({ status: 'ignored' });
  expect(engine.recordGateSession(startSession(a, 1))).toBe(true);
  expect(engine.process(tagged(scan('unconfirmed', 2), a))).toEqual({ status: 'duplicate' });
  expect(engine.process(scan('legacy', 3))).toEqual({ status: 'ignored' });
  engine.process(tagged(scan('old', 4), a));
  expect(engine.process(tagged(passage('early-new', 5), b))).toMatchObject({ decision: { occupancyAfter: 1, attendanceCredited: false } });
  expect(engine.recordGateSession(startSession(b, 6))).toBe(true);
  expect(engine.recordGateSession(startSession(a, 7))).toBe(false);
  expect(engine.process(tagged(scan('retired', 8), a))).toEqual({ status: 'ignored' });
  expect(engine.process(tagged(passage('retired-entry', 9), a))).toMatchObject({ decision: { occupancyAfter: 2, attendanceCredited: false } });
  engine.process(tagged(scan('new', 10), b));
  expect(engine.recordGateSession(startSession(b, 11))).toBe(false);
  expect(engine.process(tagged(passage('fresh', 12), b))).toMatchObject({ decision: { occupancyAfter: 3, attendanceCredited: true } });
  expect(engine.process(tagged(passage('fresh', 13), b))).toEqual({ status: 'duplicate' });
  engine.invalidatePendingIdentity();
  expect(engine.recordGateSession(startSession(b, 14))).toBe(false);
  expect(engine.process(tagged(scan('after-reset', 15), b))).toEqual({ status: 'ignored' });
  engine = new AttendanceEngine(path, undefined, 'gate-01');
  expect(engine.recordGateSession(startSession(a, 16))).toBe(false);
  expect(engine.process(tagged(passage('after-restart', 17), b))).toMatchObject({ decision: { occupancyAfter: 4, attendanceCredited: false } });
  expect(count('attendance')).toBe(1);
  expect(count('presence_events')).toBe(4);
  expect(fixture(db => db.prepare("SELECT count(*) AS count FROM audit_log WHERE entity_type = 'gate_session_event'").get()?.count)).toBe(2);
});

test('legacy bench mode never turns tagged observations into unbound RFID credit', () => {
  const old = scan('old', 0);
  if (old.event.type !== 'rfid.scanned') throw new Error('Invalid test event');
  expect(engine.process({ ...old, event: { ...old.event, connectionId: 'aaaaaaaaaaaaaaaa' } })).toEqual({ status: 'ignored' });
  expect(engine.process(passage('legacy-entry', 1))).toMatchObject({ decision: { attendanceCredited: false, occupancyAfter: 1 } });
});

function receipt(id: string) {
  const result = fixture((db) => db.prepare('SELECT result_json FROM attendance_event_results WHERE device_event_id = ?').get(id));
  return result ? JSON.parse(String(result.result_json)) : null;
}

test('captures original unidentified entry policy facts without awarding credit or rewriting on replay', () => {
  fixture((db) => db.exec("UPDATE lectures SET attendance_policy = 'closed', capacity = 2"));
  expect(engine.process(passage('closed-entry', 1))).toMatchObject({ decision: {
    attendanceCredited: false, studentId: null, doorOutcome: { status: 'unidentified_entry' },
  } });
  const closed = receipt('closed-entry');
  expect(closed).toMatchObject({ kind: 'entry', lectureId: lecture, occupancyBefore: 0,
    manualIdentityEvidence: { version: 1, entryPolicy: 'allowed', attendancePolicy: 'closed', capacity: 2, inOrder: true },
  });
  fixture((db) => db.exec("UPDATE lectures SET attendance_policy = 'open'"));
  expect(engine.process(passage('closed-entry', 2))).toEqual({ status: 'duplicate' });
  expect(receipt('closed-entry')).toEqual(closed);
  engine.process(passage('open-entry', 3));
  expect(receipt('open-entry')).toMatchObject({ occupancyBefore: 1, occupancyAfter: 2,
    manualIdentityEvidence: { version: 1, entryPolicy: 'allowed', attendancePolicy: 'open', capacity: 2, inOrder: true } });
  fixture((db) => db.exec("UPDATE lectures SET entry_policy = 'blocked'"));
  engine.process(passage('blocked-full-entry', 4));
  expect(receipt('blocked-full-entry')).toMatchObject({ occupancyBefore: 2,
    policyViolations: ['entry_blocked', 'room_full'],
    manualIdentityEvidence: { version: 1, entryPolicy: 'blocked', attendancePolicy: 'open', capacity: 2, inOrder: true } });
  expect(count('attendance')).toBe(0);
  expect(count('presence_events')).toBe(3);
  expect(fixture((db) => db.prepare('SELECT count FROM room_occupancy').get()?.count)).toBe(3);
});

test('records ordering evidence and excludes scans, exits, identified entries and entries without a single lecture', () => {
  engine.process(scan('future-scan', 100));
  engine.process(passage('delayed-entry', 90));
  expect(receipt('delayed-entry')).toMatchObject({ manualIdentityEvidence: { inOrder: false } });
  engine.process(passage('identified-entry', 110));
  engine.process(passage('exit', 120, 'exit'));
  fixture((db) => db.exec("UPDATE lectures SET status = 'ended'"));
  engine.process(passage('no-lecture-entry', 130));
  for (const id of ['future-scan', 'identified-entry', 'exit', 'no-lecture-entry']) {
    expect(receipt(id)).not.toHaveProperty('manualIdentityEvidence');
  }
  expect(count('attendance')).toBe(1);
});

test('unidentified entry evidence rolls back with a failed receipt and never backfills historical rows', () => {
  engine.process(passage('legacy-entry', 1));
  fixture((db) => db.exec(`UPDATE attendance_event_results SET result_json = json_remove(result_json, '$.manualIdentityEvidence')
    WHERE device_event_id = 'legacy-entry'`));
  fixture((db) => db.exec(`CREATE TRIGGER reject_manual_evidence BEFORE INSERT ON attendance_event_results
    BEGIN SELECT raise(ABORT, 'forced receipt failure'); END`));
  expect(() => engine.process(passage('failed-entry', 2))).toThrow('forced receipt failure');
  expect(receipt('failed-entry')).toBeNull();
  expect(count('presence_events')).toBe(1);
  expect(fixture((db) => db.prepare('SELECT count FROM room_occupancy').get()?.count)).toBe(1);
  fixture((db) => db.exec('DROP TRIGGER reject_manual_evidence'));
  engine = new AttendanceEngine(path);
  expect(engine.process(passage('legacy-entry', 3))).toEqual({ status: 'duplicate' });
  expect(receipt('legacy-entry')).not.toHaveProperty('manualIdentityEvidence');
  expect(count('attendance')).toBe(0);
});

test('RFID-only credits one real session scan, records its source, and never changes occupancy', () => {
  engine.process(scan('pending-before-mode', 10));
  engine.setDemoMode('rfid_only');
  expect(count('pending_gate_identity')).toBe(0);
  expect(engine.process(scan('first-tap', 20))).toMatchObject({
    decision: { doorOutcome: { status: 'rfid_attendance_recorded' } },
  });
  expect(engine.process(scan('first-tap', 20))).toEqual({ status: 'duplicate' });
  expect(engine.process(scan('second-tap', 30))).toMatchObject({
    decision: { doorOutcome: { status: 'rfid_no_credit' } },
  });
  expect(engine.process(passage('motion', 40))).toEqual({ status: 'ignored' });
  expect(count('attendance')).toBe(1);
  expect(count('presence_events')).toBe(0);
  expect(fixture(db => db.prepare('SELECT count FROM room_occupancy').get()?.count)).toBe(0);
  expect(fixture(db => db.prepare('SELECT method FROM attendance').get()?.method)).toBe('rfid_only');
  const restarted = new AttendanceEngine(path);
  restarted.restoreDemoMode();
  expect(restarted.demoState(new AbortController().signal).mode).toBe('rfid_only');
});

test('registration consumes a fresh scan without credit and preserves existing card mappings', () => {
  const owner = new AbortController().signal;
  const another = new AbortController().signal;
  engine.setDemoMode('rfid_only');
  expect(engine.startRegistration(owner)).toBe(true);
  expect(engine.process(scan('registration-tap', 10, '00112233'))).toEqual({ status: 'ignored' });
  expect(engine.demoState(another).registration).toEqual({ status: 'idle', uid: null });
  expect(engine.demoState(owner).registration).toEqual({ status: 'captured', uid: '00112233' });
  expect(engine.saveRegistration(owner, 'Test Student', 'DEMO-0001')).toBe(false);
  expect(engine.saveRegistration(owner, 'Test Student', 'TEST-001')).toBe(true);
  expect(count('attendance')).toBe(0);
  engine.process(scan('attendance-after-registration', 20, '00112233'));
  expect(count('attendance')).toBe(1);
});

test('identify captures an enrolled student only for its lecturer without credit or door disclosure', () => {
  const owner = new AbortController().signal;
  const other = new AbortController().signal;
  engine.setDemoMode('rfid_only');
  expect(engine.startRegistration(owner, 'identify')).toBe(true);
  expect(engine.process(scan('identify-demo-card', 10))).toEqual({ status: 'ignored' });
  expect(count('attendance')).toBe(0);
  expect(engine.demoState(owner).registration).toMatchObject({
    status: 'captured', kind: 'identify', uid: null,
    student: { displayName: expect.any(String), universityId: 'DEMO-0001' },
  });
  expect(engine.demoState(other).registration).toEqual({ status: 'idle', uid: null });
  expect(engine.saveRegistration(owner, 'Another Student', 'TEST-002')).toBe(false);
});

test('private welcome supplies only the first name to feedback, never the receipt', () => {
  engine = new AttendanceEngine(path, undefined, undefined, true);
  engine.setDemoMode('rfid_only');
  const result = engine.process(scan('welcome-demo-card', 10));
  expect(result).toMatchObject({ decision: { doorOutcome: { welcome: 'Demo' } } });
  expect(JSON.stringify(result)).not.toContain(uid);
  expect(JSON.stringify(result)).not.toContain('DEMO-0001');
  expect(fixture(db => db.prepare('SELECT result_json FROM attendance_event_results WHERE device_event_id=?')
    .get('welcome-demo-card')?.result_json)).not.toContain('welcome');
});
