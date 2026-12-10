import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openConnection(path: string, readOnly = false): DatabaseSync {
  const db = new DatabaseSync(path, { enableForeignKeyConstraints: true, timeout: 5000, readOnly });

  try {
    if (db.prepare('PRAGMA foreign_keys').get()?.foreign_keys !== 1) {
      throw new Error('SQLite foreign-key enforcement is required');
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function withDatabase<Result>(
  path: string,
  operation: (db: DatabaseSync) => Result,
  options: { create?: boolean; readOnly?: boolean } = {},
): Result {
  const file = resolve(path);
  if (!options.create && !statSync(file, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`Database file does not exist: ${path}. Run db:init first.`);
  }

  const db = openConnection(file, options.readOnly);

  try {
    return operation(db);
  } finally {
    db.close();
  }
}

export function writeTransaction<Result>(db: DatabaseSync, operation: () => Result): Result {
  return transaction(db, 'BEGIN IMMEDIATE', operation);
}

export function readTransaction<Result>(db: DatabaseSync, operation: () => Result): Result {
  return transaction(db, 'BEGIN', operation);
}

function transaction<Result>(db: DatabaseSync, begin: string, operation: () => Result): Result {
  db.exec(begin);

  try {
    const result = operation();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) {
      db.exec('ROLLBACK');
    }
    throw error;
  }
}
