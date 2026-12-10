import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { openConnection } from './connection.js';
import { initializeDatabase, readLectureList } from './index.js';

test('lists only lecture metadata in a half-open date range and rejects overflow without partial results', () => {
  const directory = mkdtempSync(join(tmpdir(), 'orfio-lecture-list-'));
  const path = join(directory, 'lectures.sqlite');
  initializeDatabase(path);
  const db = openConnection(path);
  const insert = db.prepare(`INSERT INTO lectures
    (id, course_code, title, starts_at, ends_at, status, capacity, entry_policy, attendance_policy)
    VALUES (?, 'UR112', 'Digital logic', ?, '2030-02-01T00:00:00.000Z', ?, 20, 'blocked', 'closed')`);
  const from = '2030-01-15T00:00:00.000Z';
  const to = '2030-01-16T00:00:00.000Z';
  try {
    insert.run('b', from, 'active');
    insert.run('a', from, 'scheduled');
    insert.run('c', '2030-01-15T13:00:00.000Z', 'ended');
    insert.run('outside', to, 'scheduled');
    expect(readLectureList(path, { from, to })).toEqual({ status: 'ok', lectures: [
      { id: 'c', courseCode: 'UR112', title: 'Digital logic', startsAt: '2030-01-15T13:00:00.000Z',
        endsAt: '2030-02-01T00:00:00.000Z', status: 'ended' },
      { id: 'a', courseCode: 'UR112', title: 'Digital logic', startsAt: from,
        endsAt: '2030-02-01T00:00:00.000Z', status: 'scheduled' },
      { id: 'b', courseCode: 'UR112', title: 'Digital logic', startsAt: from,
        endsAt: '2030-02-01T00:00:00.000Z', status: 'active' },
    ] });
    db.prepare('UPDATE lectures SET title = ? WHERE id = ?').run('x'.repeat(8193), 'a');
    expect(() => readLectureList(path, { from, to })).toThrow('Lecture metadata');
    db.prepare("UPDATE lectures SET title = 'Digital logic' WHERE id = 'a'").run();
    for (let i = 0; i < 98; i++) insert.run(`extra-${i}`, from, 'ended');
    expect(readLectureList(path, { from, to })).toEqual({ status: 'limit' });
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
