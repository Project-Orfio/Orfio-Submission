import type { DatabaseSync } from 'node:sqlite';
import { readTransaction, withDatabase, writeTransaction } from './connection.js';
import { activeLectures } from './room-read.js';

export interface ManualCorrection {
  lectureId: string;
  passageId: string;
  universityId: string;
  reason: string;
}
export type ManualResult = { status: 'ok'; replayed: boolean } |
  { status: 'conflict'; reason: 'lecture_unavailable' | 'passage_ineligible' | 'passage_used' | 'student_unavailable' | 'already_recorded' };

const eligible = `
  p.lecture_id = ? AND p.direction = 'entry' AND p.identified = 0 AND p.student_id IS NULL
  AND r.device_id = p.device_id AND r.received_at = p.received_at AND r.event_type = 'passage.detected'
  AND json_extract(r.result_json, '$.kind') = 'entry'
  AND json_extract(r.result_json, '$.lectureId') = p.lecture_id
  AND json_type(r.result_json, '$.studentId') = 'null'
  AND json_type(r.result_json, '$.attendanceCredited') = 'false'
  AND json_extract(r.result_json, '$.doorOutcome.status') IN ('unidentified_entry', 'unknown_card', 'scan_expired')
  AND json_type(r.result_json, '$.policyViolations') = 'array'
  AND json_array_length(r.result_json, '$.policyViolations') = 0
  AND json_type(p.diagnostics, '$.policyViolations') = 'array'
  AND json_array_length(p.diagnostics, '$.policyViolations') = 0
  AND json_type(r.result_json, '$.manualIdentityEvidence') = 'object'
  AND json_type(r.result_json, '$.manualIdentityEvidence.version') = 'integer'
  AND json_extract(r.result_json, '$.manualIdentityEvidence.version') = 1
  AND json_extract(r.result_json, '$.manualIdentityEvidence.entryPolicy') = 'allowed'
  AND json_extract(r.result_json, '$.manualIdentityEvidence.attendancePolicy') = 'open'
  AND json_type(r.result_json, '$.manualIdentityEvidence.inOrder') = 'true'
  AND (SELECT count(*) FROM json_each(r.result_json, '$.manualIdentityEvidence')) = 5
  AND json_type(r.result_json, '$.occupancyBefore') = 'integer'
  AND json_type(r.result_json, '$.occupancyAfter') = 'integer'
  AND json_type(r.result_json, '$.manualIdentityEvidence.capacity') = 'integer'
  AND json_extract(r.result_json, '$.occupancyBefore') >= 0
  AND json_extract(r.result_json, '$.occupancyBefore') < json_extract(r.result_json, '$.manualIdentityEvidence.capacity')
  AND json_extract(r.result_json, '$.occupancyAfter') = json_extract(r.result_json, '$.occupancyBefore') + 1
  AND p.received_at <= ?
  AND NOT EXISTS (
    SELECT 1 FROM presence_events other
    WHERE other.device_id IN (SELECT DISTINCT device_id FROM presence_events)
      AND other.received_at BETWEEN substr(p.received_at, 1, 19) || '.000Z' AND substr(p.received_at, 1, 19) || '.999Z'
      AND other.direction = 'entry' AND other.device_event_id <> p.device_event_id
  )
  AND NOT EXISTS (SELECT 1 FROM manual_attendance_corrections c WHERE c.presence_event_id = p.device_event_id)
`;
const from = 'FROM presence_events p JOIN attendance_event_results r ON r.device_event_id = p.device_event_id';

function openLecture(db: DatabaseSync, lectureId: string, now: string): boolean {
  const active = activeLectures(db, now);
  return active.length === 1 && active[0]?.id === lectureId && active[0].attendancePolicy === 'open';
}

export function listManualPassages(path: string, lectureId: string, now: string) {
  return withDatabase(path, db => readTransaction(db, () => {
    if (!openLecture(db, lectureId, now)) return { status: 'conflict' as const, reason: 'lecture_unavailable' as const };
    const passages = db.prepare(`SELECT p.device_event_id AS passageId, p.received_at AS receivedAt
      ${from} WHERE ${eligible} ORDER BY p.received_at DESC, p.device_event_id ASC LIMIT 101`)
      .all(lectureId, now) as { passageId: string; receivedAt: string }[];
    return { status: 'ok' as const, passages: passages.slice(0, 100), truncated: passages.length > 100 };
  }), { readOnly: true });
}

export function correctManualAttendance(path: string, input: ManualCorrection, clock = () => new Date()): ManualResult {
  return withDatabase(path, db => writeTransaction(db, () => {
    const now = clock().toISOString();
    const conflict = (reason: Extract<ManualResult, { status: 'conflict' }>['reason']): ManualResult =>
      ({ status: 'conflict', reason });
    const previous = db.prepare(`SELECT lecture_id AS lectureId, university_id AS universityId, reason
      FROM manual_attendance_corrections WHERE presence_event_id = ?`).get(input.passageId);
    if (previous) return previous.lectureId === input.lectureId && previous.universityId === input.universityId &&
      previous.reason === input.reason ? { status: 'ok', replayed: true } : conflict('passage_used');
    if (!openLecture(db, input.lectureId, now)) return conflict('lecture_unavailable');
    const passage = db.prepare(`SELECT p.received_at AS receivedAt ${from} WHERE ${eligible} AND p.device_event_id = ?`)
      .get(input.lectureId, now, input.passageId) as { receivedAt: string } | undefined;
    if (!passage) return conflict('passage_ineligible');
    const student = db.prepare('SELECT id FROM students WHERE university_id = ? AND active = 1')
      .get(input.universityId) as { id: string } | undefined;
    if (!student) return conflict('student_unavailable');
    if (db.prepare('SELECT 1 FROM attendance WHERE lecture_id = ? AND student_id = ?').get(input.lectureId, student.id))
      return conflict('already_recorded');
    db.prepare(`INSERT INTO attendance (lecture_id, student_id, method, credited, check_in_at)
      VALUES (?, ?, 'manual', 1, ?)`).run(input.lectureId, student.id, passage.receivedAt);
    const audit = db.prepare(`INSERT INTO audit_log (actor, action, entity_type, entity_id, new_metadata, created_at)
      VALUES ('lecturer', 'attendance.manual', 'presence_event', ?, ?, ?)`)
      .run(input.passageId, JSON.stringify({ lectureId: input.lectureId, studentId: student.id,
        reason: input.reason, checkInAt: passage.receivedAt }), now);
    db.prepare(`INSERT INTO manual_attendance_corrections
      (presence_event_id, lecture_id, student_id, university_id, reason, audit_id) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(input.passageId, input.lectureId, student.id, input.universityId, input.reason, audit.lastInsertRowid);
    return { status: 'ok', replayed: false };
  }));
}
