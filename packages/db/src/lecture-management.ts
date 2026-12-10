import type { DatabaseSync } from 'node:sqlite';
import { readTransaction, withDatabase, writeTransaction } from './connection.js';
import { projectDashboardSnapshot } from './dashboard-read.js';
import type { LectureListRow } from './lecture-list.js';
import { activeLectures } from './room-read.js';

interface LectureState {
  status: LectureListRow['status'];
  entryPolicy: 'allowed' | 'blocked';
  attendancePolicy: 'open' | 'closed';
}

type Selected = LectureListRow & LectureState & { revision: number };
type Change = { lectureId: string; expectedRevision: number } & (
  { action: 'start' | 'end' } | { action: 'entry'; value: LectureState['entryPolicy'] } |
  { action: 'attendance'; value: LectureState['attendancePolicy'] }
);
type Conflict = 'stale' | 'invalid_transition' | 'outside_interval' | 'active_conflict';

function readSelected(db: DatabaseSync, id: string): Selected | undefined {
  return db.prepare(`
    SELECT id, course_code AS courseCode, title, starts_at AS startsAt, ends_at AS endsAt, status,
      entry_policy AS entryPolicy, attendance_policy AS attendancePolicy,
      coalesce((SELECT max(a.id) FROM audit_log a WHERE a.entity_type = 'lecture' AND a.entity_id = l.id), 0) AS revision
    FROM lectures l WHERE l.id = ?
  `).get(id) as Selected | undefined;
}

function projectRoom(db: DatabaseSync, now: string, selected: Selected | null) {
  const active = activeLectures(db, now);
  return { snapshot: projectDashboardSnapshot(db, now, active),
    activeLectureId: active.length === 1 ? active[0]!.id : null, selected };
}

export function readLecturerRoom(path: string, now: string, id?: string) {
  return withDatabase(path, (db) => readTransaction(db, () => {
    const selected = id ? readSelected(db, id) : null;
    return selected === undefined ? null : projectRoom(db, now, selected);
  }), { readOnly: true });
}

export function changeLecture(path: string, change: Change, clock: () => Date = () => new Date(),
  validate?: (room: ReturnType<typeof projectRoom>) => void):
  { status: 'ok'; room: ReturnType<typeof projectRoom> } | { status: 'missing' } |
  { status: 'conflict'; reason: Conflict } {
  return withDatabase(path, (db) => writeTransaction(db, () => {
    const now = clock().toISOString();
    const selected = readSelected(db, change.lectureId);
    if (!selected) return { status: 'missing' };
    const { revision, status, entryPolicy, attendancePolicy, startsAt, endsAt, id } = selected;
    if (revision !== change.expectedRevision) return { status: 'conflict', reason: 'stale' };

    const previous: LectureState = { status, entryPolicy, attendancePolicy };
    const next = { ...previous };
    const eligible = startsAt <= now && now < endsAt;
    if (change.action === 'start') {
      if (status !== 'scheduled') return { status: 'conflict', reason: 'invalid_transition' };
      if (!eligible) return { status: 'conflict', reason: 'outside_interval' };
      if (db.prepare(`SELECT 1 FROM lectures
        WHERE status = 'active' AND id <> ? AND starts_at < ? AND ends_at > ? LIMIT 1`).get(id, endsAt, now)) {
        return { status: 'conflict', reason: 'active_conflict' };
      }
      next.status = 'active';
    } else if (change.action === 'end') {
      if (status !== 'active') return { status: 'conflict', reason: 'invalid_transition' };
      next.status = 'ended';
    } else {
      if (status !== 'active') return { status: 'conflict', reason: 'invalid_transition' };
      if (!eligible) return { status: 'conflict', reason: 'outside_interval' };
      if (activeLectures(db, now).length !== 1) return { status: 'conflict', reason: 'active_conflict' };
      if (change.action === 'entry') next.entryPolicy = change.value;
      if (change.action === 'attendance') next.attendancePolicy = change.value;
    }

    if (next.status === status && next.entryPolicy === entryPolicy && next.attendancePolicy === attendancePolicy) {
      return { status: 'ok', room: projectRoom(db, now, selected) };
    }
    db.prepare(`UPDATE lectures SET status = ?, entry_policy = ?, attendance_policy = ? WHERE id = ?`)
      .run(next.status, next.entryPolicy, next.attendancePolicy, id);
    const audit = db.prepare(`INSERT INTO audit_log
      (actor, action, entity_type, entity_id, previous_metadata, new_metadata, created_at)
      VALUES ('lecturer', ?, 'lecture', ?, ?, ?, ?)`)
      .run('lecture.' + change.action, id, JSON.stringify(previous), JSON.stringify(next), now);
    const room = projectRoom(db, now, { ...selected, ...next, revision: Number(audit.lastInsertRowid) });
    validate?.(room);
    return { status: 'ok', room };
  }));
}
