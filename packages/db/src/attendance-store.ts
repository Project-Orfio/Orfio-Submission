import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { withDatabase, writeTransaction } from './connection.js';
import { activeLectures, roomOccupancy } from './room-read.js';

interface EventSource {
  id: string;
  deviceId: string;
  receivedAt: string;
}

export interface StoredPendingIdentity {
  rfidUid: string;
  studentId: string | null;
  scannedAt: string;
  expiresAt: string;
}

interface ActiveLectureRow {
  id: string;
  capacity: number;
  entryPolicy: string;
  attendancePolicy: string;
}

interface PresenceInsert extends EventSource {
  lectureId: string | null;
  studentId: string | null;
  direction: 'entry' | 'exit';
  uptimeMs: number;
  diagnostics: object;
}

interface AttendanceStore {
  hasProcessedEvent(id: string): boolean;
  recordGateBoot(event: EventSource): void;
  recordGateSession(event: EventSource): void;
  latestIdentityChangeAt(deviceId: string): string | null;
  registeredStudent(uid: string): { displayName: string; universityId: string } | null;
  activeStudentId(uid: string): string | null;
  pendingIdentity(deviceId: string): StoredPendingIdentity | null;
  setPendingIdentity(deviceId: string, pending: StoredPendingIdentity): void;
  clearPendingIdentity(deviceId: string): void;
  clearPendingIdentities(): void;
  activeLectures(receivedAt: string): ActiveLectureRow[];
  occupancy(): number;
  setOccupancy(count: number): void;
  hasAttendance(lectureId: string, studentId: string): boolean;
  addAttendance(lectureId: string, studentId: string, receivedAt: string, method?: 'rfid' | 'rfid_only'): void;
  readDemoMode(fallback?: 'rfid_only' | 'directional'): 'directional' | 'rfid_only';
  recordDemoMode(mode: 'directional' | 'rfid_only', at: string): void;
  registerStudent(uid: string, displayName: string, universityId: string, at: string): boolean;
  addPresence(event: PresenceInsert): void;
  recordEvent(event: EventSource, type: 'rfid.scanned' | 'passage.detected', result: object): void;
}

function attendanceStore(db: DatabaseSync): AttendanceStore {
  return {
    hasProcessedEvent(id) {
      return db.prepare(`
        SELECT 1 FROM attendance_event_results WHERE device_event_id = ?
        UNION ALL SELECT 1 FROM presence_events WHERE device_event_id = ?
        UNION ALL SELECT 1 FROM audit_log
          WHERE entity_type IN ('gate_boot_event', 'gate_session_event') AND entity_id = ?
        LIMIT 1
      `).get(id, id, id) !== undefined;
    },
    recordGateBoot(event) {
      db.prepare(`
        INSERT INTO audit_log (actor, action, entity_type, entity_id, created_at)
        VALUES (?, 'device.boot', 'gate_boot_event', ?, ?)
      `).run(event.deviceId, event.id, event.receivedAt);
    },
    recordGateSession(event) {
      db.prepare(`INSERT INTO audit_log (actor, action, entity_type, entity_id, created_at)
        VALUES (?, 'gate.session.started', 'gate_session_event', ?, ?)`)
        .run(event.deviceId, event.id, event.receivedAt);
    },
    latestIdentityChangeAt(deviceId) {
      const row = db.prepare(`
        SELECT max(received_at) AS receivedAt FROM (
          SELECT max(received_at) AS received_at FROM attendance_event_results
          WHERE device_id = ? AND event_type = 'rfid.scanned'
          UNION ALL
          SELECT max(received_at) FROM presence_events WHERE device_id = ? AND direction = 'entry'
        )
      `).get(deviceId, deviceId) as { receivedAt: string | null };
      return row.receivedAt;
    },
    registeredStudent(uid) {
      const row = db.prepare(`SELECT display_name AS displayName, university_id AS universityId
        FROM students WHERE rfid_uid = ? AND active = 1`).get(uid);
      return (row as { displayName: string; universityId: string } | undefined) ?? null;
    },
    activeStudentId(uid) {
      const row = db.prepare('SELECT id FROM students WHERE rfid_uid = ? AND active = 1').get(uid) as { id: string } | undefined;
      return row?.id ?? null;
    },
    pendingIdentity(deviceId) {
      const row = db.prepare(`
        SELECT rfid_uid AS rfidUid, student_id AS studentId, scanned_at AS scannedAt, expires_at AS expiresAt
        FROM pending_gate_identity WHERE device_id = ?
      `).get(deviceId) as unknown as StoredPendingIdentity | undefined;
      return row ?? null;
    },
    setPendingIdentity(deviceId, pending) {
      db.prepare(`
        INSERT INTO pending_gate_identity (device_id, rfid_uid, student_id, scanned_at, expires_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (device_id) DO UPDATE SET rfid_uid = excluded.rfid_uid, student_id = excluded.student_id,
          scanned_at = excluded.scanned_at, expires_at = excluded.expires_at
      `).run(deviceId, pending.rfidUid, pending.studentId, pending.scannedAt, pending.expiresAt);
    },
    clearPendingIdentity(deviceId) {
      db.prepare('DELETE FROM pending_gate_identity WHERE device_id = ?').run(deviceId);
    },
    clearPendingIdentities() {
      db.exec('DELETE FROM pending_gate_identity');
    },
    activeLectures(receivedAt) {
      return activeLectures(db, receivedAt);
    },
    occupancy() {
      return roomOccupancy(db);
    },
    setOccupancy(count) {
      db.prepare('UPDATE room_occupancy SET count = ? WHERE id = 1').run(count);
    },
    hasAttendance(lectureId, studentId) {
      return db.prepare('SELECT 1 FROM attendance WHERE lecture_id = ? AND student_id = ?').get(lectureId, studentId) !== undefined;
    },
    addAttendance(lectureId, studentId, receivedAt, method = 'rfid') {
      db.prepare(`
        INSERT INTO attendance (lecture_id, student_id, method, credited, check_in_at) VALUES (?, ?, ?, 1, ?)
      `).run(lectureId, studentId, method, receivedAt);
    },
    readDemoMode(fallback = 'directional') {
      const row = db.prepare(`SELECT json_extract(new_metadata, '$.mode') AS mode FROM audit_log
        WHERE entity_type = 'prototype_attendance' AND action = 'attendance.mode'
        ORDER BY id DESC LIMIT 1`).get();
      return row?.mode === 'rfid_only' || row?.mode === 'directional' ? row.mode : fallback;
    },
    recordDemoMode(mode, at) {
      db.prepare(`INSERT INTO audit_log (actor, action, entity_type, entity_id, new_metadata, created_at)
        VALUES ('lecturer', 'attendance.mode', 'prototype_attendance', 'mode', ?, ?)`)
        .run(JSON.stringify({ mode }), at);
    },
    registerStudent(uid, displayName, universityId, at) {
      const studentId = randomUUID();
      const result = db.prepare(`INSERT INTO students
        (id, university_id, display_name, rfid_uid, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)
        ON CONFLICT DO NOTHING`).run(studentId, universityId, displayName, uid, at, at);
      if (!result.changes) return false;
      db.prepare(`INSERT INTO audit_log (actor, action, entity_type, entity_id, created_at)
        VALUES ('lecturer', 'student.registered', 'student', ?, ?)`).run(studentId, at);
      return true;
    },
    addPresence(event) {
      db.prepare(`
        INSERT INTO presence_events (device_event_id, device_id, lecture_id, student_id, direction, identified,
          received_at, device_uptime_ms, diagnostics) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(event.id, event.deviceId, event.lectureId, event.studentId, event.direction,
        Number(event.studentId !== null), event.receivedAt, event.uptimeMs, JSON.stringify(event.diagnostics));
    },
    recordEvent(event, type, result) {
      db.prepare(`
        INSERT INTO attendance_event_results (device_event_id, device_id, event_type, received_at, result_json)
        VALUES (?, ?, ?, ?, ?)
      `).run(event.id, event.deviceId, type, event.receivedAt, JSON.stringify(result));
    },
  };
}

export function withAttendanceTransaction<Result>(path: string, operation: (store: AttendanceStore) => Result): Result {
  return withDatabase(path, (db) => writeTransaction(db, () => operation(attendanceStore(db))));
}
