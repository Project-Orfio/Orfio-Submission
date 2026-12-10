import type { DatabaseSync } from 'node:sqlite';
import { readTransaction, withDatabase } from './connection.js';
import { activeLectures, nextScheduledLecture, roomOccupancy } from './room-read.js';

function readLecture(db: DatabaseSync, asOf: string, [first, second]: ReturnType<typeof activeLectures>) {
  if (second) return { state: 'ambiguous' } as const;
  if (!first) return { state: 'none', next: nextScheduledLecture(db, asOf) } as const;

  const { id, ...lecture } = first;
  const count = db.prepare(`
    SELECT count(*) AS count FROM attendance WHERE lecture_id = ? AND credited = 1
  `).get(id)?.count;
  if (typeof count !== 'number') throw new Error('Credited attendance count is unavailable');
  return { state: 'active', ...lecture, creditedCount: count } as const;
}

export function projectDashboardSnapshot(db: DatabaseSync, asOf: string,
  active: ReturnType<typeof activeLectures> = activeLectures(db, asOf)) {
  return {
    asOf,
    lecture: readLecture(db, asOf, active),
    occupancy: roomOccupancy(db),
    recentPassages: db.prepare(`
      SELECT direction, received_at AS receivedAt FROM presence_events
      ORDER BY rowid DESC LIMIT 6
    `).all(),
    deviceTelemetry: 'unavailable' as const,
  };
}

export function readDashboardSnapshot(path: string, asOf: string) {
  return withDatabase(path, (db) => readTransaction(db, () => projectDashboardSnapshot(db, asOf)), { readOnly: true });
}
