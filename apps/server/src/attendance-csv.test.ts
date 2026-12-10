import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AttendanceReportLimitError, attendanceReportLimits, initializeDatabase, seedDemoDatabase,
  withAttendanceTransaction } from '@orfio/db';
import type { AttendanceReport, AttendanceReportRow } from '@orfio/db';
import { expect, test } from 'vitest';
import { exportAttendanceCsv, serializeAttendanceCsv } from './attendance-csv.js';

const header = '\uFEFFuniversity_id,student_name,method,credited,check_in_at_utc\r\n';
const timestamp = '2030-01-15T09:05:00.000Z';
const row: AttendanceReportRow = {
  universityId: '0001', displayName: 'طالب تجريبي', method: 'rfid', credited: true, checkInAt: timestamp,
};
function report(rows: AttendanceReportRow[]): AttendanceReport {
  return {
    lecture: {
      id: 'lecture', courseCode: 'UR112', title: 'Demo',
      startsAt: '2030-01-15T09:00:00.000Z', endsAt: '2030-01-15T10:00:00.000Z', status: 'ended',
    },
    rows,
    creditedCount: rows.filter((value) => value.credited).length,
    noncreditedCount: rows.filter((value) => !value.credited).length,
  };
}

test('exports stable UTF-8 header, CRLF, leading zero text and Unicode with escaped punctuation', () => {
  const csv = serializeAttendanceCsv(report([
    row, { ...row, universityId: '0002', displayName: 'Demo, "Name"\nSecond line', credited: false },
  ]));
  expect(csv).toBe(header +
    '"0001","طالب تجريبي","rfid","yes","' + timestamp + '"\r\n' +
    '"0002","Demo, ""Name""\nSecond line","rfid","no","' + timestamp + '"\r\n');
  expect(Buffer.from(csv, 'utf8').subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
  expect(Buffer.from(csv, 'utf8').toString('utf8')).toBe(csv);
  expect(serializeAttendanceCsv(report([]))).toBe(header);
});

test.each(['=1+1', '+1', '-1', '@SUM(A1)', '\t=1', '\r=1', '\n=1', '  =1',
  '\uFEFF=1', '\u200B=1', '＝1', '＋1', '－1', '＠1', '−1'])('guards formula-like text %j in every text field', (value) => {
  const csv = serializeAttendanceCsv(report([{
    ...row, universityId: value, displayName: value, method: value, checkInAt: value,
  }]));
  const guarded = '"' + "'" + value + '"';
  expect(csv).toBe(header + [guarded, guarded, guarded, '"yes"', guarded].join(',') + '\r\n');
});

test('quotes delimiter and quote injection; refuses unsupported controls', () => {
  const csv = serializeAttendanceCsv(report([{ ...row, displayName: 'text","=1' }]));
  expect(csv).toContain('"text"",""=1"');
  for (const code of [0, 1, 27, 127, 159]) {
    expect(() => serializeAttendanceCsv(report([{ ...row, displayName: 'bad' + String.fromCharCode(code) }]))).toThrow('unsupported control');
  }
});

test('refuses row and encoded byte overflow, including quote expansion', () => {
  expect(() => serializeAttendanceCsv(report(Array(attendanceReportLimits.rows + 1).fill(row))))
    .toThrow(AttendanceReportLimitError);
  const value = '"'.repeat(attendanceReportLimits.bytes / 2);
  expect(() => serializeAttendanceCsv(report([{ ...row, displayName: value }]))).toThrow('size limit');
  expect(() => serializeAttendanceCsv(report([{ ...row, displayName: 'ا'.repeat(attendanceReportLimits.bytes) }]))).toThrow('size limit');
});

test('end-to-end export uses persisted lecture records, not RFID or occupancy', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orfio-report-csv-'));
  const path = join(dir, 'report.sqlite');
  try {
    initializeDatabase(path);
    seedDemoDatabase(path);
    expect(exportAttendanceCsv(path, 'demo-lecture-001')?.csv).toBe(header);
    expect(exportAttendanceCsv(path, 'missing')).toBeNull();
    withAttendanceTransaction(path, (store) => {
      store.addAttendance('demo-lecture-001', 'demo-student-001', timestamp);
      store.setOccupancy(12);
    });
    const result = exportAttendanceCsv(path, 'demo-lecture-001');
    expect(result).toMatchObject({ creditedCount: 1, noncreditedCount: 0 });
    expect(result?.csv).toBe(header + '"DEMO-0001","Demo Student One","rfid","yes","' + timestamp + '"\r\n');
    expect(JSON.stringify(result)).not.toMatch(/00DE0001|demo-student|Demo Student Two/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
