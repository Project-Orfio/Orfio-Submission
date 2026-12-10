import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { openConnection, readTransaction, writeTransaction } from './connection.js';
import { initializeDatabase } from './index.js';

test('the read transaction keeps one SQLite revision across concurrent commits', () => {
  const directory = mkdtempSync(join(tmpdir(), 'orfio-dashboard-read-'));
  const path = join(directory, 'dashboard.sqlite');
  initializeDatabase(path);
  const writer = openConnection(path);
  writer.exec('PRAGMA journal_mode = WAL');
  const reader = openConnection(path, true);
  const occupancy = () => reader.prepare('SELECT count FROM room_occupancy').get()?.count;

  try {
    readTransaction(reader, () => {
      expect(occupancy()).toBe(0);
      writeTransaction(writer, () => writer.exec('UPDATE room_occupancy SET count = 1'));
      expect(occupancy()).toBe(0);
    });
    expect(occupancy()).toBe(1);
    expect(() => reader.exec('UPDATE room_occupancy SET count = 2')).toThrow(/readonly/i);
  } finally {
    reader.close();
    writer.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
