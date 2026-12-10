import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { openConnection, withDatabase } from './connection.js';
import { initializeDatabase, migrateDatabase, seedDemoDatabase, withAttendanceTransaction } from './index.js';
import { applyMigrations, loadMigrations } from './migrations.js';

const timestamp = '2030-01-15T09:15:00.000Z';
const demoStudent = 'demo-student-001';
const demoLecture = 'demo-lecture-001';
const insertStudent = `
  INSERT INTO students (id, university_id, display_name, rfid_uid, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?)
`;
const insertAttendance = `
  INSERT INTO attendance (lecture_id, student_id, method, credited, check_in_at) VALUES (?, ?, ?, ?, ?)
`;
const insertPresence = `
  INSERT INTO presence_events (device_event_id, device_id, lecture_id, direction, student_id, identified, received_at, device_uptime_ms)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`;

let directory: string;
let path: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'orfio-db-test-'));
  path = join(directory, 'nested', 'orfio.sqlite');
});

afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

describe('migrations', () => {
  test('initializes an on-disk database and records the migration once', () => {
    expect(() => migrateDatabase(path)).toThrow(/Run db:init first/);
    expect(existsSync(path)).toBe(false);
    expect(initializeDatabase(path)).toEqual([1, 2, 3]);
    expect(initializeDatabase(path)).toEqual([]);
    expect(migrateDatabase(path)).toEqual([]);

    withDatabase(path, (db) => {
      expect(db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all())
        .toEqual(['attendance', 'attendance_event_results', 'audit_log', 'device_state', 'lectures', 'manual_attendance_corrections',
          'pending_gate_identity', 'presence_events', 'room_occupancy', 'schema_migrations', 'students']
          .map((name) => ({ name })));
      expect(db.prepare('SELECT version, name, checksum FROM schema_migrations').all()).toEqual([
        { version: 1, name: '0001_initial_schema.sql', checksum: expect.stringMatching(/^[0-9a-f]{64}$/) },
        { version: 2, name: '0002_attendance_occupancy.sql', checksum: expect.stringMatching(/^[0-9a-f]{64}$/) },
        { version: 3, name: '0003_manual_attendance.sql', checksum: expect.stringMatching(/^[0-9a-f]{64}$/) },
      ]);
    });
  });

  test('rolls back schema and history when a pending migration fails', () => {
    const next = {
      version: 4,
      name: '0004_test.sql',
      sql: 'CREATE TABLE migration_test (id INTEGER PRIMARY KEY); INSERT INTO missing_table VALUES (1);',
    };

    expect(initializeDatabase(path)).toEqual([1, 2, 3]);
    withDatabase(path, (db) => {
      const migrations = loadMigrations();
      expect(() => applyMigrations(db, [...migrations, next])).toThrow(/missing_table/);
      expect(db.prepare('SELECT name FROM sqlite_schema WHERE name = ?').get('migration_test')).toBeUndefined();
      expect(db.prepare('SELECT version FROM schema_migrations ORDER BY version').all()).toEqual([{ version: 1 }, { version: 2 }, { version: 3 }]);

      const repaired = { ...next, sql: 'CREATE TABLE migration_test (id INTEGER PRIMARY KEY);' };
      expect(applyMigrations(db, [...migrations, repaired])).toEqual([4]);
      expect(applyMigrations(db, [...migrations, repaired])).toEqual([]);
      expect(() => applyMigrations(db, migrations)).toThrow(/history mismatch at version 4/);
    });
  });

  test('backfills occupancy once from historical passages in insertion order with a zero floor', () => {
    mkdirSync(dirname(path), { recursive: true });
    const db = openConnection(path);
    const migrations = loadMigrations();
    try {
      expect(applyMigrations(db, migrations.slice(0, 1))).toEqual([1]);
      const insert = db.prepare(insertPresence);
      const directions = ['exit', 'entry', 'exit', 'exit', 'entry', 'entry'];
      for (const [index, direction] of directions.entries()) {
        const receivedAt = new Date(Date.parse(timestamp) - index * 1000).toISOString();
        insert.run(`legacy-${index}`, 'gate-01', null, direction, null, 0, receivedAt, index);
      }
      expect(applyMigrations(db, migrations)).toEqual([2, 3]);
      expect(applyMigrations(db, migrations)).toEqual([]);
      expect(db.prepare('SELECT count FROM room_occupancy WHERE id = 1').get()?.count).toBe(2);
      expect(db.prepare('SELECT count(*) AS count FROM presence_events').get()?.count).toBe(6);
      expect(db.prepare('SELECT count(*) AS count FROM attendance_event_results').get()?.count).toBe(0);
    } finally {
      db.close();
    }
    expect(withAttendanceTransaction(path, (store) => store.hasProcessedEvent('legacy-5'))).toBe(true);
  });

  test('rejects edits to an applied migration while accepting checkout line endings', () => {
    const db = openConnection(':memory:');
    const first = { version: 1, name: '0001_test.sql', sql: 'CREATE TABLE migration_test (id INTEGER PRIMARY KEY);\n' };

    try {
      expect(applyMigrations(db, [first])).toEqual([1]);
      expect(applyMigrations(db, [{ ...first, sql: first.sql.replaceAll('\n', '\r\n') }])).toEqual([]);
      expect(() => applyMigrations(db, [{ ...first, sql: `${first.sql}SELECT 1;` }]))
        .toThrow(/history mismatch at version 1/);
    } finally {
      db.close();
    }
  });
});

describe('constraints', () => {
  beforeEach(() => {
    initializeDatabase(path);
    seedDemoDatabase(path);
  });

  test('rejects duplicate university IDs and assigned RFID UIDs and allows multiple unassigned cards', () => {
    withDatabase(path, (db) => {
      const insert = db.prepare(insertStudent);
      expect(() => insert.run('test-student', 'DEMO-0001', 'Test Student', null, timestamp, timestamp))
        .toThrow(/UNIQUE constraint failed: students.university_id/);
      expect(() => insert.run('test-student', 'TEST-0001', 'Test Student', '00DE0001', timestamp, timestamp))
        .toThrow(/UNIQUE constraint failed: students.rfid_uid/);
      for (const uid of ['00de0002', '00DE0002\0', '00DE']) {
        expect(() => insert.run('test-student', 'TEST-0001', 'Test Student', uid, timestamp, timestamp))
          .toThrow(/CHECK constraint failed/);
      }
      expect(insert.run('test-student', 'TEST-0001', 'Test Student', null, timestamp, timestamp).changes).toBe(1);
      expect(db.prepare('SELECT count(*) AS count FROM students WHERE rfid_uid IS NULL').get()?.count).toBe(2);
    });
  });

  test('enforces foreign keys and restricts deleting referenced students and lectures', () => {
    withDatabase(path, (db) => {
      expect(db.prepare('PRAGMA foreign_keys').get()?.foreign_keys).toBe(1);
      const attendance = db.prepare(insertAttendance);
      expect(() => attendance.run(demoLecture, 'missing-student', 'rfid', 1, timestamp)).toThrow(/FOREIGN KEY/);
      expect(() => attendance.run('missing-lecture', demoStudent, 'rfid', 1, timestamp)).toThrow(/FOREIGN KEY/);

      const presence = db.prepare(insertPresence);
      expect(() => presence.run('gate-event-001', 'gate-01', 'missing-lecture', 'exit', null, 0, timestamp, 5))
        .toThrow(/FOREIGN KEY/);
      expect(() => presence.run('gate-event-001', 'gate-01', null, 'entry', 'missing-student', 1, timestamp, 5))
        .toThrow(/FOREIGN KEY/);

      attendance.run(demoLecture, demoStudent, 'rfid', 1, timestamp);
      expect(() => db.prepare('DELETE FROM students WHERE id = ?').run(demoStudent)).toThrow(/FOREIGN KEY/);
      expect(() => db.prepare('DELETE FROM lectures WHERE id = ?').run(demoLecture)).toThrow(/FOREIGN KEY/);
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    });
  });

  test('deduplicates presence across devices and keeps attendance separate', () => {
    withDatabase(path, (db) => {
      const presence = db.prepare(insertPresence);
      presence.run('gate-event-001', 'gate-01', null, 'exit', null, 0, timestamp, 0);
      expect(() => presence.run('gate-event-001', 'gate-02', demoLecture, 'entry', demoStudent, 1, timestamp, 10))
        .toThrow(/UNIQUE constraint failed: presence_events.device_event_id/);
      expect(db.prepare('SELECT direction, lecture_id, student_id FROM presence_events').all())
        .toEqual([{ direction: 'exit', lecture_id: null, student_id: null }]);
      expect(db.prepare('SELECT * FROM attendance').all()).toEqual([]);

      const attendance = db.prepare(insertAttendance);
      attendance.run(demoLecture, demoStudent, 'rfid', 1, timestamp);
      expect(() => attendance.run(demoLecture, demoStudent, 'manual', 0, timestamp)).toThrow(/UNIQUE constraint failed/);
    });
  });

  test('checks policy values, lecture intervals, presence fields, and JSON metadata', () => {
    withDatabase(path, (db) => {
      expect(() => db.prepare('UPDATE lectures SET entry_policy = ? WHERE id = ?').run('open', demoLecture))
        .toThrow(/CHECK constraint failed/);
      expect(() => db.prepare('UPDATE lectures SET attendance_policy = ? WHERE id = ?').run('allowed', demoLecture))
        .toThrow(/CHECK constraint failed/);
      expect(() => db.prepare('UPDATE lectures SET ends_at = ? WHERE id = ?').run('2030-01-15T08:00:00.000Z', demoLecture))
        .toThrow(/CHECK constraint failed/);
      expect(() => db.prepare('UPDATE lectures SET capacity = ? WHERE id = ?').run(0, demoLecture))
        .toThrow(/CHECK constraint failed/);

      const presence = db.prepare(insertPresence);
      expect(() => presence.run('gate-event-001', 'gate-01', null, 'inside', null, 0, timestamp, 5))
        .toThrow(/CHECK constraint failed/);
      expect(() => presence.run('gate-event-001', 'gate-01', null, 'entry', null, 1, timestamp, 5))
        .toThrow(/CHECK constraint failed/);
      expect(() => presence.run('gate-event-001', 'gate-01', null, 'entry', null, 0, timestamp, -1))
        .toThrow(/CHECK constraint failed/);
      expect(() => presence.run('gate-event-001', 'gate-01', null, 'entry', null, 0, '2030-02-30T09:15:00.000Z', 5))
        .toThrow(/CHECK constraint failed/);

      const device = db.prepare('INSERT INTO device_state (device_id, device_type, online, diagnostics) VALUES (?, ?, ?, ?)');
      expect(() => device.run('gate-01', 'gate', 1, '[]')).toThrow(/CHECK constraint failed/);
      expect(() => device.run('gate-01', 'gate', 1, '{')).toThrow(/CHECK constraint failed/);
    });
  });
});

test('preserves stored rows after closing and reopening the file', () => {
  initializeDatabase(path);
  seedDemoDatabase(path);

  withDatabase(path, (db) => {
    db.prepare(insertAttendance).run(demoLecture, demoStudent, 'rfid', 1, timestamp);
    db.prepare(insertPresence).run('gate-event-001', 'gate-01', demoLecture, 'entry', demoStudent, 1, timestamp, 250);
    db.prepare('INSERT INTO device_state (device_id, device_type, online, last_seen) VALUES (?, ?, ?, ?)')
      .run('gate-01', 'gate', 1, timestamp);
    db.prepare('INSERT INTO audit_log (actor, action, entity_type, entity_id, new_metadata, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run('demo-operator', 'created', 'lecture', demoLecture, '{"status":"scheduled"}', timestamp);
  });

  withDatabase(path, (db) => {
    expect(db.prepare('SELECT credited FROM attendance').get()?.credited).toBe(1);
    expect(db.prepare('SELECT received_at, device_uptime_ms FROM presence_events').get())
      .toEqual({ received_at: timestamp, device_uptime_ms: 250 });
    expect(db.prepare('SELECT last_seen FROM device_state').get()?.last_seen).toBe(timestamp);
    expect(db.prepare('SELECT new_metadata FROM audit_log').get()?.new_metadata).toBe('{"status":"scheduled"}');
  });
});

describe('demo seeds', () => {
  test('is explicit, rerunnable, and preserves existing edits', () => {
    expect(() => seedDemoDatabase(path)).toThrow(/Run db:init first/);
    initializeDatabase(path);
    withDatabase(path, (db) => expect(db.prepare('SELECT * FROM students').all()).toEqual([]));
    expect(seedDemoDatabase(path)).toEqual({ studentsInserted: 2, lecturesInserted: 1 });

    const editedName = "Demo Student's Edited Name";
    withDatabase(path, (db) => {
      db.prepare('UPDATE students SET display_name = ? WHERE id = ?').run(editedName, demoStudent);
    });
    expect(seedDemoDatabase(path)).toEqual({ studentsInserted: 0, lecturesInserted: 0 });

    withDatabase(path, (db) => {
      expect(db.prepare('SELECT display_name FROM students WHERE id = ?').get(demoStudent)?.display_name).toBe(editedName);
      expect(db.prepare('SELECT count(*) AS count FROM students').get()?.count).toBe(2);
      expect(db.prepare('SELECT count(*) AS count FROM lectures').get()?.count).toBe(1);
      expect(db.prepare('SELECT * FROM attendance').all()).toEqual([]);
      expect(db.prepare('SELECT * FROM presence_events').all()).toEqual([]);
    });
  });

  test('rolls back the full seed if a synthetic identifier conflicts with a different row', () => {
    initializeDatabase(path);
    withDatabase(path, (db) => {
      db.prepare(insertStudent).run('unrelated-student', 'DEMO-0002', 'Existing Synthetic Student', null, timestamp, timestamp);
    });

    expect(() => seedDemoDatabase(path)).toThrow(/UNIQUE constraint failed: students.university_id/);
    withDatabase(path, (db) => {
      expect(db.prepare('SELECT id FROM students').all()).toEqual([{ id: 'unrelated-student' }]);
      expect(db.prepare('SELECT * FROM lectures').all()).toEqual([]);
    });
  });
});
