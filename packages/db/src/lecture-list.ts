import { withDatabase } from './connection.js';

export interface LectureListRow {
  id: string;
  courseCode: string;
  title: string;
  startsAt: string;
  endsAt: string;
  status: 'scheduled' | 'active' | 'ended';
}

export function readLectureList(path: string, range: { from: string; to: string }):
  { status: 'ok'; lectures: LectureListRow[] } | { status: 'limit' } {
  // The approved endpoint uses canonical UTC bounds. Fetch one extra row to
  // reject overly broad results without returning a partial selection list.
  return withDatabase(path, (db) => {
    const rows = db.prepare(`
      SELECT CASE WHEN length(CAST(id AS BLOB)) <= 512 THEN id END AS id,
        CASE WHEN length(CAST(course_code AS BLOB)) <= 2048 THEN course_code END AS courseCode,
        CASE WHEN length(CAST(title AS BLOB)) <= 8192 THEN title END AS title,
        starts_at AS startsAt, ends_at AS endsAt, status
      FROM lectures WHERE starts_at >= ? AND starts_at < ?
      ORDER BY starts_at DESC, id ASC LIMIT 101
    `).all(range.from, range.to);
    if (rows.length > 100) return { status: 'limit' };
    if (rows.some((row) => row.id === null || row.courseCode === null || row.title === null)) {
      throw new Error('Lecture metadata exceeds supported selection bounds');
    }
    return { status: 'ok', lectures: rows as unknown as LectureListRow[] };
  }, { readOnly: true });
}
