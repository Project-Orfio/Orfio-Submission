import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { writeTransaction } from './connection.js';

const migrationFiles = [
  { version: 1, name: '0001_initial_schema.sql' },
  { version: 2, name: '0002_attendance_occupancy.sql' },
  { version: 3, name: '0003_manual_attendance.sql' },
];

interface Migration {
  version: number;
  name: string;
  sql: string;
}

export function loadMigrations(): Migration[] {
  return migrationFiles.map(({ version, name }) => ({
    version,
    name,
    sql: readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8'),
  }));
}

export function applyMigrations(db: DatabaseSync, migrations: readonly Migration[]): number[] {
  const revisions = migrations.map((migration, index) => {
    if (migration.version !== index + 1) {
      throw new Error(`Expected SQLite migration ${index + 1}, received ${migration.version}`);
    }
    const checksum = createHash('sha256').update(migration.sql.replaceAll('\r\n', '\n')).digest('hex');
    return { ...migration, checksum };
  });

  return writeTransaction(db, () => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY CHECK (version > 0),
        name TEXT NOT NULL UNIQUE,
        checksum TEXT NOT NULL,
        applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      ) STRICT;
    `);

    const applied = db.prepare('SELECT version, name, checksum FROM schema_migrations ORDER BY version').all();
    for (const [index, row] of applied.entries()) {
      const expected = revisions[index];
      if (!expected || row.version !== expected.version || row.name !== expected.name || row.checksum !== expected.checksum) {
        throw new Error(`SQLite migration history mismatch at version ${row.version}`);
      }
    }

    const pending = revisions.slice(applied.length);
    const record = db.prepare('INSERT INTO schema_migrations (version, name, checksum) VALUES (?, ?, ?)');
    for (const { version, name, checksum, sql } of pending) {
      db.exec(sql);
      record.run(version, name, checksum);
    }

    return pending.map(({ version }) => version);
  });
}
