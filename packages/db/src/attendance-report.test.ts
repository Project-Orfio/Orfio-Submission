import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { openConnection } from './connection.js';
import { AttendanceReportLimitError, attendanceReportLimits, initializeDatabase, readAttendanceReport } from './index.js';

const start = '2030-01-15T09:00:00.000Z';
const end = '2030-01-15T10:00:00.000Z';
const checkIn = '2030-01-15T09:05:00.000Z';
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'orfio-attendance-report-'));
  dirs.push(dir);
  const path = join(dir, 'report.sqlite');
  initializeDatabase(path);
  const db = openConnection(path);
  try {
    const lecture = db.prepare(`INSERT INTO lectures
      (id, course_code, title, starts_at, ends_at, status, capacity, entry_policy, attendance_policy)
      VALUES (?, 'UR112-DEMO', 'محاضرة تجريبية', ?, ?, 'ended', 30, 'allowed', 'closed')`);
    for (const id of ['one', 'two', 'empty']) lecture.run(id, start, end);
    const student = db.prepare(`INSERT INTO students
      (id, university_id, display_name, rfid_uid, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`);
    student.run('first', '0002', 'طالب تجريبي', '00DE0001', 0, start, start);
    student.run('second', '0001', 'Demo, "Student"', '00DE0002', 1, start, start);
    student.run('third', '0003', 'Passage only', '00DE0003', 1, start, start);
    student.run('fourth', '0004', 'Other lecture', null, 1, start, start);
    const attendance = db.prepare('INSERT INTO attendance VALUES (?, ?, ?, ?, ?)');
    attendance.run('one', 'first', 'rfid', 1, checkIn);
    attendance.run('one', 'second', 'manual', 0, checkIn);
    attendance.run('two', 'fourth', 'rfid', 1, checkIn);
    db.prepare(`INSERT INTO presence_events
      (device_event_id, device_id, lecture_id, direction, student_id, identified, received_at, device_uptime_ms)
      VALUES ('p1', 'gate-01', 'one', 'entry', 'third', 1, ?, 100),
      ('p2', 'gate-01', 'one', 'entry', NULL, 0, ?, 101)`).run(checkIn, checkIn);
    db.exec('UPDATE room_occupancy SET count = 2 WHERE id = 1');
  } finally { db.close(); }
  return { path, dir };
}

test('reads only selected persisted attendance, including inactive students and noncredit rows', () => {
  const { path } = fixture();
  const before = readFileSync(path);
  const report = readAttendanceReport(path, 'one');
  expect(report).toEqual({
    lecture: { id: 'one', courseCode: 'UR112-DEMO', title: 'محاضرة تجريبية', startsAt: start, endsAt: end, status: 'ended' },
    rows: [
      { universityId: '0001', displayName: 'Demo, "Student"', method: 'manual', credited: false, checkInAt: checkIn },
      { universityId: '0002', displayName: 'طالب تجريبي', method: 'rfid', credited: true, checkInAt: checkIn },
    ],
    creditedCount: 1, noncreditedCount: 1,
  });
  expect(readAttendanceReport(path, 'two')?.rows.map((row) => row.universityId)).toEqual(['0004']);
  expect(JSON.stringify(report)).not.toMatch(/00DE000|gate-01|Passage only|Other lecture/);
  expect(readFileSync(path).equals(before)).toBe(true);
});

test('distinguishes an empty lecture from missing or injection-like selection', () => {
  const { path } = fixture();
  expect(readAttendanceReport(path, 'empty')).toMatchObject({ rows: [], creditedCount: 0, noncreditedCount: 0 });
  expect(readAttendanceReport(path, "one' OR 1=1 --")).toBeNull();
  expect(readAttendanceReport(path, 'missing')).toBeNull();
  expect(() => readAttendanceReport(path, ' ')).toThrow('Invalid lecture selection');
  expect(() => readAttendanceReport(path, 'ا'.repeat(257))).toThrow('Invalid lecture selection');
});

test('does not create a missing database', () => {
  const { dir } = fixture();
  const path = join(dir, 'missing.sqlite');
  expect(() => readAttendanceReport(path, 'one')).toThrow(/does not exist/);
  expect(existsSync(path)).toBe(false);
});

test('refuses excessive record count instead of returning a partial report', () => {
  const { path } = fixture();
  const db = openConnection(path);
  try {
    db.prepare(`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n < ?)
      INSERT INTO students(id, university_id, display_name, created_at, updated_at)
      SELECT 'bulk-' || n, 'BULK-' || n, 'Synthetic', ?, ? FROM seq`)
      .run(attendanceReportLimits.rows + 1, start, start);
    db.prepare(`INSERT INTO attendance
      SELECT 'empty', id, 'rfid', 1, ? FROM students WHERE id LIKE 'bulk-%'`).run(checkIn);
  } finally { db.close(); }
  expect(() => readAttendanceReport(path, 'empty')).toThrow(AttendanceReportLimitError);
});

test('refuses oversized metadata or selected attendance text before materialization', () => {
  const { path } = fixture();
  const db = openConnection(path);
  try {
    const oversized = 'ا'.repeat(attendanceReportLimits.bytes / 2 + 1);
    db.prepare('UPDATE lectures SET title = ? WHERE id = ?').run(oversized, 'empty');
    db.prepare('UPDATE students SET display_name = ? WHERE id = ?').run(oversized, 'first');
  } finally { db.close(); }
  expect(() => readAttendanceReport(path, 'empty')).toThrow('size limit');
  expect(() => readAttendanceReport(path, 'one')).toThrow('size limit');
  expect(readAttendanceReport(path, 'two')?.rows).toHaveLength(1);
});
