import { readTransaction, withDatabase } from './connection.js';

export const attendanceReportLimits = {
  rows: 5_000,
  bytes: 2 * 1024 * 1024,
  lectureIdBytes: 512,
} as const;

export class AttendanceReportLimitError extends Error {
  constructor(limit: 'row' | 'size') {
    super(`Attendance report exceeds ${limit} limit`);
    this.name = 'AttendanceReportLimitError';
  }
}

export interface AttendanceReportRow {
  universityId: string;
  displayName: string;
  method: string;
  credited: boolean;
  checkInAt: string;
}

export interface AttendanceReport {
  lecture: {
    id: string;
    courseCode: string;
    title: string;
    startsAt: string;
    endsAt: string;
    status: 'scheduled' | 'active' | 'ended';
  };
  rows: AttendanceReportRow[];
  creditedCount: number;
  noncreditedCount: number;
}

/** Internal private projection of persisted attendance, never an enrollment roster. */
export function readAttendanceReport(path: string, lectureId: string): AttendanceReport | null {
  if (!lectureId.trim() || Buffer.byteLength(lectureId) > attendanceReportLimits.lectureIdBytes ||
      lectureId.includes(String.fromCharCode(0))) {
    throw new Error('Invalid lecture selection');
  }

  return withDatabase(path, (db) => readTransaction(db, () => {
    // Check metadata size before materializing potentially oversized text.
    const metadata = db.prepare(`
      SELECT length(CAST(id AS BLOB)) + length(CAST(course_code AS BLOB)) +
        length(CAST(title AS BLOB)) + length(CAST(starts_at AS BLOB)) +
        length(CAST(ends_at AS BLOB)) + length(CAST(status AS BLOB)) AS bytes
      FROM lectures WHERE id = ?
    `).get(lectureId);
    if (!metadata) return null;
    if (typeof metadata.bytes !== 'number' || metadata.bytes > attendanceReportLimits.bytes) {
      throw new AttendanceReportLimitError('size');
    }

    // The LEFT JOIN also detects a broken reference rather than silently
    // excluding a persisted record. All reads share one SQLite snapshot.
    const bounds = db.prepare(`
      SELECT count(*) AS records, count(s.id) AS matched,
        coalesce(sum(length(CAST(s.university_id AS BLOB)) +
          length(CAST(s.display_name AS BLOB)) + length(CAST(a.method AS BLOB)) +
          length(CAST(a.check_in_at AS BLOB)) + 1), 0) AS bytes
      FROM attendance a LEFT JOIN students s ON s.id = a.student_id
      WHERE a.lecture_id = ?
    `).get(lectureId);
    if (!bounds || bounds.records !== bounds.matched) throw new Error('Attendance report has invalid references');
    if (typeof bounds.records !== 'number' || bounds.records > attendanceReportLimits.rows) {
      throw new AttendanceReportLimitError('row');
    }
    if (typeof bounds.bytes !== 'number' || bounds.bytes + metadata.bytes > attendanceReportLimits.bytes) {
      throw new AttendanceReportLimitError('size');
    }

    const lecture = db.prepare(`
      SELECT id, course_code AS courseCode, title, starts_at AS startsAt, ends_at AS endsAt, status
      FROM lectures WHERE id = ?
    `).get(lectureId) as unknown as AttendanceReport['lecture'];
    const stored = db.prepare(`
      SELECT s.university_id AS universityId, s.display_name AS displayName,
        a.method, a.credited, a.check_in_at AS checkInAt
      FROM attendance a JOIN students s ON s.id = a.student_id
      WHERE a.lecture_id = ? ORDER BY s.university_id COLLATE BINARY, s.id COLLATE BINARY
    `).all(lectureId) as unknown as (Omit<AttendanceReportRow, 'credited'> & { credited: 0 | 1 })[];
    const rows = stored.map((row) => ({ ...row, credited: row.credited === 1 }));
    const creditedCount = rows.filter((row) => row.credited).length;
    return { lecture, rows, creditedCount, noncreditedCount: rows.length - creditedCount };
  }), { readOnly: true });
}
