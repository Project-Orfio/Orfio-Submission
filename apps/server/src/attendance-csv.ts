import { AttendanceReportLimitError, attendanceReportLimits, readAttendanceReport } from '@orfio/db';
import type { AttendanceReport } from '@orfio/db';

const header = 'university_id,student_name,method,credited,check_in_at_utc\r\n';
const bom = '\uFEFF';

// CSV quoting alone does not prevent spreadsheet formula evaluation. Prefix
// formula-like or leading whitespace/control/format text with an apostrophe.
// Refuse NUL and unsupported controls rather than emit ambiguous CSV.
function cell(value: string): string {
  for (const char of value) {
    const code = char.codePointAt(0)!;
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) ||
        (code >= 127 && code <= 159)) {
      throw new Error('Attendance report contains unsupported control characters');
    }
  }
  const guarded = /^[=+\-@＝＋－＠−\s\p{Cf}]/u.test(value) ? "'" + value : value;
  return '"' + guarded.replaceAll('"', '""') + '"';
}

/** UTF-8 text (including BOM for spreadsheet import); never silently truncate. */
export function serializeAttendanceCsv(report: AttendanceReport): string {
  if (report.rows.length > attendanceReportLimits.rows) {
    throw new AttendanceReportLimitError('row');
  }
  const lines = [bom + header];
  let bytes = Buffer.byteLength(lines[0]!);
  for (const row of report.rows) {
    const values = [row.universityId, row.displayName, row.method,
      row.credited ? 'yes' : 'no', row.checkInAt];
    // Bound individual materialization even for callers constructing a report.
    if (values.some((value) => Buffer.byteLength(value) > attendanceReportLimits.bytes)) {
      throw new AttendanceReportLimitError('size');
    }
    const line = values.map(cell).join(',') + '\r\n';
    bytes += Buffer.byteLength(line);
    if (bytes > attendanceReportLimits.bytes) throw new AttendanceReportLimitError('size');
    lines.push(line);
  }
  return lines.join('');
}

/** Server-only foundation; no HTTP route or production exposure. */
export function exportAttendanceCsv(path: string, lectureId: string) {
  const report = readAttendanceReport(path, lectureId);
  if (!report) return null;
  return {
    lecture: report.lecture,
    creditedCount: report.creditedCount,
    noncreditedCount: report.noncreditedCount,
    csv: serializeAttendanceCsv(report),
  };
}
