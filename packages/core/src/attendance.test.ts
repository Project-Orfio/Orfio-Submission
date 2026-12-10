import { expect, test } from 'vitest';
import { DEFAULT_IDENTITY_WINDOW_MS, decidePassage, decideScan } from './attendance.js';
import type { LectureContext } from './attendance.js';

const lecture = { kind: 'single', id: 'lecture-1', capacity: 1, entryPolicy: 'allowed', attendancePolicy: 'open' } satisfies LectureContext;
const identity = { scannedAtMs: 100, expiresAtMs: 6100, eligibleStudentId: 'student-1' };
const entry = {
  direction: 'entry', occupancy: 0, pending: identity, lecture,
  receivedAtMs: 101, latestIdentityChangeMs: 100, hasAttendance: false,
} as const;

test('the default window is six seconds and a scan older than the identity watermark has no outcome', () => {
  expect(decideScan({ ...entry, eligibleStudentId: 'student-1', windowMs: DEFAULT_IDENTITY_WINDOW_MS }))
    .toEqual({ kind: 'scan', expiresAtMs: 6101, doorOutcome: { status: 'identity_pending' } });
  expect(decideScan({ ...entry, receivedAtMs: 99, eligibleStudentId: 'student-1', windowMs: DEFAULT_IDENTITY_WINDOW_MS }))
    .toEqual({ kind: 'scan', expiresAtMs: null, doorOutcome: null });
});

test('entry can fill the final place but a full room records the physical crossing without credit', () => {
  expect(decidePassage(entry)).toMatchObject({ occupancyAfter: 1, attendanceCredited: true });
  expect(decidePassage({ ...entry, occupancy: 1 })).toMatchObject({
    occupancyAfter: 2, attendanceCredited: false, policyViolations: ['room_full'], doorOutcome: { status: 'room_full' },
  });
});

test('receipt time drives identity and exit is independent of an available scan', () => {
  expect(decidePassage({ ...entry, receivedAtMs: 6100 })).toMatchObject({
    consumePending: true, studentId: null, doorOutcome: { status: 'scan_expired' },
  });
  expect(decidePassage({ ...entry, receivedAtMs: 99 })).toMatchObject({
    consumePending: false, studentId: null, occupancyAfter: 1,
  });
  expect(decidePassage({ ...entry, direction: 'exit' })).toMatchObject({
    consumePending: false, studentId: null, occupancyAfter: 0, exitAtZero: true,
  });
});
