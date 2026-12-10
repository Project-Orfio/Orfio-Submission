import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { withDatabase } from './connection.js';
import { insertDemoData } from './demo-seed.js';
import { applyMigrations, loadMigrations } from './migrations.js';
import type { DemoSeedResult } from './demo-seed.js';

export type { DemoSeedResult } from './demo-seed.js';
export { withAttendanceTransaction } from './attendance-store.js';
export { readDashboardSnapshot } from './dashboard-read.js';
export { readLectureList } from './lecture-list.js';
export { changeLecture, readLecturerRoom } from './lecture-management.js';
export { AttendanceReportLimitError, attendanceReportLimits, readAttendanceReport } from './attendance-report.js';
export type { AttendanceReport, AttendanceReportRow } from './attendance-report.js';

export function initializeDatabase(path: string): number[] {
  const migrations = loadMigrations();
  mkdirSync(dirname(path), { recursive: true });
  return withDatabase(path, (db) => applyMigrations(db, migrations), { create: true });
}

export function migrateDatabase(path: string): number[] {
  const migrations = loadMigrations();
  return withDatabase(path, (db) => applyMigrations(db, migrations));
}

export function seedDemoDatabase(path: string): DemoSeedResult {
  return withDatabase(path, insertDemoData);
}

export { listManualPassages, correctManualAttendance } from './manual-attendance.js';
