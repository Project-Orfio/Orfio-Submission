import type { DatabaseSync } from 'node:sqlite';
import { writeTransaction } from './connection.js';

const startsAt = '2030-01-15T09:00:00.000Z';
const endsAt = '2030-01-15T10:00:00.000Z';

export interface DemoSeedResult {
  studentsInserted: number;
  lecturesInserted: number;
}

export function insertDemoData(db: DatabaseSync): DemoSeedResult {
  return writeTransaction(db, () => {
    const insertStudent = db.prepare(`
      INSERT INTO students (id, university_id, display_name, rfid_uid, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING
    `);
    const firstStudent = insertStudent.run('demo-student-001', 'DEMO-0001', 'Demo Student One', '00DE0001', startsAt, startsAt);
    const secondStudent = insertStudent.run('demo-student-002', 'DEMO-0002', 'Demo Student Two', null, startsAt, startsAt);

    const lecture = db.prepare(`
      INSERT INTO lectures (id, course_code, title, starts_at, ends_at, status, capacity, entry_policy, attendance_policy)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING
    `).run('demo-lecture-001', 'UR112-DEMO', 'Demo Lecture', startsAt, endsAt, 'scheduled', 30, 'allowed', 'closed');

    return {
      studentsInserted: Number(firstStudent.changes) + Number(secondStudent.changes),
      lecturesInserted: Number(lecture.changes),
    };
  });
}
