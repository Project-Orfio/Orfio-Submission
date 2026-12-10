import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { openConnection } from './connection.js';
import { changeLecture, initializeDatabase, readLecturerRoom, seedDemoDatabase } from './index.js';

const id = 'demo-lecture-001';
const start = '2030-01-15T09:00:00.000Z';
const end = '2030-01-15T10:00:00.000Z';
const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()?.(); });

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'orfio-lecture-management-'));
  const path = join(directory, 'test.sqlite');
  cleanup.push(() => rmSync(directory, { recursive: true, force: true }));
  initializeDatabase(path);
  seedDemoDatabase(path);
  const db = openConnection(path);
  cleanup.push(() => db.close());
  return { path, db };
}

test('start uses the half-open interval, rejects later overlap, and can end an expired active lecture', () => {
  const { path, db } = fixture();
  const begin = { action: 'start', lectureId: id, expectedRevision: 0 } as const;
  expect(changeLecture(path, begin, () => new Date(Date.parse(start) - 1)))
    .toEqual({ status: 'conflict', reason: 'outside_interval' });
  expect(changeLecture(path, begin, () => new Date(end)))
    .toEqual({ status: 'conflict', reason: 'outside_interval' });
  db.prepare(`INSERT INTO lectures VALUES
    ('other', 'TEST', 'Overlapping lecture', '2030-01-15T09:30:00.000Z', ?, 'active', 30, 'allowed', 'closed')`).run(end);
  expect(changeLecture(path, begin, () => new Date(start)))
    .toEqual({ status: 'conflict', reason: 'active_conflict' });
  db.exec("UPDATE lectures SET status = 'ended' WHERE id = 'other'");
  expect(changeLecture(path, begin, () => new Date(start))).toMatchObject({ status: 'ok', room: {
    activeLectureId: id, selected: { id, startsAt: start, endsAt: end, revision: 1 },
  } });
  expect(changeLecture(path, { ...begin, action: 'end', expectedRevision: 1 }, () => new Date(end)))
    .toMatchObject({ status: 'ok', room: { activeLectureId: null, selected: { status: 'ended', startsAt: start, endsAt: end } } });
  expect(changeLecture(path, { ...begin, expectedRevision: 2 }, () => new Date(start)))
    .toEqual({ status: 'conflict', reason: 'invalid_transition' });
});

test('audit failure rolls back the lecture update and a same-value policy adds no row', () => {
  const { path, db } = fixture();
  const clock = () => new Date(start);
  const begin = { action: 'start', lectureId: id, expectedRevision: 0 } as const;
  db.exec(`CREATE TRIGGER reject_audit BEFORE INSERT ON audit_log
    BEGIN SELECT RAISE(ABORT, 'audit rejected'); END`);
  expect(() => changeLecture(path, begin, clock)).toThrow('audit rejected');
  expect(readLecturerRoom(path, start, id)?.selected).toMatchObject({ status: 'scheduled', revision: 0 });
  db.exec('DROP TRIGGER reject_audit');
  expect(changeLecture(path, begin, clock)).toMatchObject({ status: 'ok' });
  expect(changeLecture(path, { ...begin, action: 'entry', value: 'allowed', expectedRevision: 1 }, clock))
    .toMatchObject({ status: 'ok', room: { selected: { revision: 1 } } });
  expect(db.prepare('SELECT count(*) AS count FROM audit_log').get()?.count).toBe(1);
});
