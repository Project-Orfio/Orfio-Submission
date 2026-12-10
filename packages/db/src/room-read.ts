import type { DatabaseSync } from 'node:sqlite';

export interface LectureScheduleRow {
  courseCode: string;
  title: string;
  startsAt: string;
  endsAt: string;
}

interface ActiveLectureRow extends LectureScheduleRow {
  id: string;
  capacity: number;
  entryPolicy: string;
  attendancePolicy: string;
}

export function activeLectures(db: DatabaseSync, asOf: string): ActiveLectureRow[] {
  return db.prepare(`
    SELECT id, course_code AS courseCode, title, starts_at AS startsAt, ends_at AS endsAt,
      capacity, entry_policy AS entryPolicy, attendance_policy AS attendancePolicy
    FROM lectures WHERE status = 'active' AND starts_at <= ? AND ends_at > ? LIMIT 2
  `).all(asOf, asOf) as unknown as ActiveLectureRow[];
}

export function nextScheduledLecture(db: DatabaseSync, asOf: string): LectureScheduleRow | null {
  return (db.prepare(`
    SELECT course_code AS courseCode, title, starts_at AS startsAt, ends_at AS endsAt
    FROM lectures WHERE status = 'scheduled' AND starts_at >= ? ORDER BY starts_at, id LIMIT 1
  `).get(asOf) as LectureScheduleRow | undefined) ?? null;
}

export function roomOccupancy(db: DatabaseSync): number {
  const count = db.prepare('SELECT count FROM room_occupancy WHERE id = 1').get()?.count;
  if (typeof count !== 'number') throw new Error('Room occupancy has not been initialized');
  return count;
}
