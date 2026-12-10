import type { AttendancePolicy, DoorOutcome, EntryPolicy, PassageDetectedEvent } from '@orfio/contracts';

export const DEFAULT_IDENTITY_WINDOW_MS = 6000;

interface IdentityTime {
  receivedAtMs: number;
  latestIdentityChangeMs: number | null;
}

export interface PendingIdentity {
  scannedAtMs: number;
  expiresAtMs: number;
  eligibleStudentId: string | null;
}

export type LectureContext = { kind: 'none' | 'ambiguous' } | {
  kind: 'single';
  id: string;
  capacity: number;
  entryPolicy: EntryPolicy;
  attendancePolicy: AttendancePolicy;
};

export interface ScanDecision {
  kind: 'scan';
  expiresAtMs: number | null;
  doorOutcome: DoorOutcome | null;
}

export interface PassageDecision {
  kind: 'entry' | 'exit';
  doorOutcome: DoorOutcome;
  occupancyBefore: number;
  occupancyAfter: number;
  lectureId: string | null;
  studentId: string | null;
  attendanceCredited: boolean;
  policyViolations: ('entry_blocked' | 'room_full')[];
  exitAtZero: boolean;
  consumePending: boolean;
}

function isDelayed({ receivedAtMs, latestIdentityChangeMs }: IdentityTime): boolean {
  return latestIdentityChangeMs !== null && receivedAtMs < latestIdentityChangeMs;
}

export function decideScan(input: IdentityTime & { eligibleStudentId: string | null; windowMs: number }): ScanDecision {
  if (isDelayed(input)) return { kind: 'scan', expiresAtMs: null, doorOutcome: null };

  return {
    kind: 'scan',
    expiresAtMs: input.receivedAtMs + input.windowMs,
    doorOutcome: { status: input.eligibleStudentId === null ? 'unknown_card' : 'identity_pending' },
  };
}

export function decidePassage(input: IdentityTime & {
  direction: PassageDetectedEvent['payload']['direction'];
  occupancy: number;
  pending: PendingIdentity | null;
  lecture: LectureContext;
  hasAttendance: boolean;
}): PassageDecision {
  const { direction, occupancy, lecture, receivedAtMs, pending } = input;
  const currentLecture = lecture.kind === 'single' ? lecture : null;
  const passage: PassageDecision = {
    kind: direction,
    doorOutcome: { status: 'ready' },
    occupancyBefore: occupancy,
    occupancyAfter: direction === 'entry' ? occupancy + 1 : Math.max(occupancy - 1, 0),
    lectureId: currentLecture?.id ?? null,
    studentId: null,
    attendanceCredited: false,
    policyViolations: [],
    exitAtZero: direction === 'exit' && occupancy === 0,
    consumePending: false,
  };

  if (direction === 'exit') return passage;

  const usable = pending !== null && !isDelayed(input) && pending.scannedAtMs <= receivedAtMs;
  const expired = usable && receivedAtMs >= pending.expiresAtMs;
  passage.consumePending = usable;
  passage.studentId = usable && !expired ? pending.eligibleStudentId : null;

  if (currentLecture?.entryPolicy === 'blocked') passage.policyViolations.push('entry_blocked');
  if (currentLecture && occupancy >= currentLecture.capacity) passage.policyViolations.push('room_full');

  const violation = passage.policyViolations[0];
  if (violation) {
    passage.doorOutcome.status = violation;
  } else if (lecture.kind === 'ambiguous') {
    passage.doorOutcome.status = 'system_error';
  } else if (expired) {
    passage.doorOutcome.status = 'scan_expired';
  } else if (!usable) {
    passage.doorOutcome.status = 'unidentified_entry';
  } else if (passage.studentId === null) {
    passage.doorOutcome.status = 'unknown_card';
  } else if (currentLecture?.attendancePolicy === 'open' && !input.hasAttendance) {
    passage.attendanceCredited = true;
    passage.doorOutcome.status = 'accepted';
  } else {
    passage.doorOutcome.status = 'allowed_no_credit';
  }

  return passage;
}
