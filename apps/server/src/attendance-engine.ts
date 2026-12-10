import { attendancePolicySchema, entryPolicySchema } from '@orfio/contracts';
import { DEFAULT_IDENTITY_WINDOW_MS, decidePassage, decideScan } from '@orfio/core';
import type { LectureContext, PassageDecision, PendingIdentity, ScanDecision } from '@orfio/core';
import { withAttendanceTransaction } from '@orfio/db';
import type { ReceivedDeviceEvent } from './device-gateway.js';

export type AttendanceEventResult =
  | { status: 'ignored' | 'duplicate' }
  | { status: 'processed'; decision: ScanDecision | PassageDecision };

export class AttendanceEngine {
  private activeConnection?: string;
  private mode: 'directional' | 'rfid_only' = 'directional';
  private registration?: { owner: AbortSignal; expires: number; kind: 'register' | 'identify'; uid?: string };

  private capture() {
    const pending = this.registration;
    if (pending && (pending.owner.aborted || pending.expires <= Date.now())) this.registration = undefined;
    return this.registration;
  }

  demoState(owner: AbortSignal) {
    const pending = this.capture();
    if (pending?.owner !== owner) {
      return { mode: this.mode, registration: { status: 'idle' as const, uid: null } };
    }
    const uid = pending.uid ?? null;
    const status = uid ? 'captured' as const : 'waiting' as const;
    if (pending.kind === 'identify') {
      const student = uid ? withAttendanceTransaction(this.databasePath, store => store.registeredStudent(uid)) : null;
      return { mode: this.mode, registration: { status, uid: null, kind: pending.kind, student } };
    }
    return { mode: this.mode, registration: { status, uid } };
  }

  restoreDemoMode(fallback: 'directional' | 'rfid_only' = 'directional') {
    this.mode = withAttendanceTransaction(this.databasePath, store => store.readDemoMode(fallback));
  }

  setDemoMode(mode: 'directional' | 'rfid_only') {
    if (mode === this.mode) return;
    withAttendanceTransaction(this.databasePath, store => {
      store.clearPendingIdentities();
      store.recordDemoMode(mode, new Date().toISOString());
    });
    this.mode = mode;
  }

  startRegistration(owner: AbortSignal, kind: 'register' | 'identify' = 'register') {
    if (this.capture() || owner.aborted) return false;
    withAttendanceTransaction(this.databasePath, store => store.clearPendingIdentities());
    this.registration = { owner, kind, expires: Date.now() + 60_000 };
    return true;
  }

  cancelRegistration(owner: AbortSignal) {
    if (this.registration?.owner === owner) this.registration = undefined;
  }

  saveRegistration(owner: AbortSignal, displayName: string, universityId: string) {
    const pending = this.capture();
    if (pending?.owner !== owner || pending.kind !== 'register' || !pending.uid) return false;
    const uid = pending.uid;
    const saved = withAttendanceTransaction(this.databasePath, (store) =>
      store.registerStudent(uid, displayName, universityId, new Date().toISOString()));
    if (saved) this.registration = undefined;
    return saved;
  }

  constructor(private readonly databasePath: string, private readonly windowMs = DEFAULT_IDENTITY_WINDOW_MS,
    private readonly strictGateId?: string, private readonly privateWelcome = false) {
    if (!Number.isSafeInteger(windowMs) || windowMs < 1) {
      throw new RangeError('The RFID identity window must be a positive number of milliseconds');
    }
  }

  invalidatePendingIdentity(): void {
    withAttendanceTransaction(this.databasePath, (store) => store.clearPendingIdentities());
    this.activeConnection = undefined;
  }

  invalidateGateIdentity(deviceId: string): void {
    withAttendanceTransaction(this.databasePath, (store) => store.clearPendingIdentity(deviceId));
  }

  recordGateSession({ event, receivedAt }: ReceivedDeviceEvent): boolean {
    if (event.type !== 'gate.session.started' || event.deviceId !== this.strictGateId ||
        event.id !== `${event.deviceId}:session-${event.payload.connectionId}`) return false;
    const committed = withAttendanceTransaction(this.databasePath, (store) => {
      if (store.hasProcessedEvent(event.id)) return false;
      store.recordGateSession({ id: event.id, deviceId: event.deviceId, receivedAt });
      store.clearPendingIdentity(event.deviceId);
      return true;
    });
    if (committed) this.activeConnection = event.payload.connectionId;
    return committed;
  }

  recordGateBoot({ event, receivedAt }: ReceivedDeviceEvent): boolean {
    const committed = withAttendanceTransaction(this.databasePath, (store) => {
      const { id, deviceId } = event;
      if (store.hasProcessedEvent(id)) return false;
      store.recordGateBoot({ id, deviceId, receivedAt });
      store.clearPendingIdentity(deviceId);
      return true;
    });
    if (committed && event.deviceId === this.strictGateId) this.activeConnection = undefined;
    return committed;
  }

  process({ event, receivedAt }: ReceivedDeviceEvent): AttendanceEventResult {
    if (event.type !== 'rfid.scanned' && event.type !== 'passage.detected') return { status: 'ignored' };

    const receivedAtMs = Date.parse(receivedAt);
    if (!Number.isFinite(receivedAtMs) || new Date(receivedAtMs).toISOString() !== receivedAt) {
      throw new Error('Gate event receipt time must be a UTC ISO timestamp');
    }

    const capture = this.capture();
    let capturedUid: string | undefined;
    const result = withAttendanceTransaction(this.databasePath, (store): AttendanceEventResult => {
      const { id, deviceId } = event;
      if (store.hasProcessedEvent(id)) return { status: 'duplicate' };

      const source = { id, deviceId, receivedAt };
      const bound = this.strictGateId === undefined ? event.connectionId === undefined :
        deviceId === this.strictGateId && this.activeConnection !== undefined && event.connectionId === this.activeConnection;
      const latest = store.latestIdentityChangeAt(deviceId);
      const timing = { receivedAtMs, latestIdentityChangeMs: latest === null ? null : Date.parse(latest) };

      if (event.type === 'rfid.scanned') {
        if (!bound) {
          store.clearPendingIdentity(deviceId);
          store.recordEvent(source, event.type, { status: 'ignored', reason: 'session_unconfirmed' });
          return { status: 'ignored' };
        }
        const rfidUid = event.payload.uid;
        const eligibleStudentId = store.activeStudentId(rfidUid);
        if ((capture || this.mode === 'rfid_only') &&
            timing.latestIdentityChangeMs !== null && receivedAtMs < timing.latestIdentityChangeMs) {
          store.recordEvent(source, event.type, { status: 'ignored', reason: 'out_of_order' });
          return { status: 'ignored' };
        }
        if (capture) {
          if (!capture.uid) capturedUid = rfidUid;
          store.clearPendingIdentity(deviceId);
          store.recordEvent(source, event.type, { status: 'ignored', reason: 'registration' });
          return { status: 'ignored' };
        }
        const firstName = this.privateWelcome && eligibleStudentId
          ? store.registeredStudent(rfidUid)?.displayName.trim().split(/\s+/)[0]?.slice(0, 32) : undefined;
        const welcome = firstName && /^[\p{L}\p{M}'’-]+$/u.test(firstName) ? { welcome: firstName } : {};
        if (this.mode === 'rfid_only') {
          const [lecture, overlap] = store.activeLectures(receivedAt);
          const blocked = !lecture || overlap || lecture.attendancePolicy !== 'open' || lecture.entryPolicy !== 'allowed';
          const credit = !blocked && eligibleStudentId !== null && !store.hasAttendance(lecture.id, eligibleStudentId);
          if (credit) store.addAttendance(lecture.id, eligibleStudentId, receivedAt, 'rfid_only');
          const decision: ScanDecision = { kind: 'scan', expiresAtMs: null,
            doorOutcome: { status: eligibleStudentId === null ? 'unknown_card' :
              credit ? 'rfid_attendance_recorded' : 'rfid_no_credit' } };
          store.recordEvent(source, event.type, { ...decision, attendanceCredited: credit, method: 'rfid_only' });
          return { status: 'processed', decision: {
            ...decision, doorOutcome: { ...decision.doorOutcome!, ...welcome },
          } };
        }
        const decision = decideScan({ ...timing, eligibleStudentId, windowMs: this.windowMs });
        if (decision.expiresAtMs !== null) {
          store.setPendingIdentity(deviceId, {
            rfidUid,
            studentId: eligibleStudentId,
            scannedAt: receivedAt,
            expiresAt: new Date(decision.expiresAtMs).toISOString(),
          });
        }
        store.recordEvent(source, event.type, decision);
        return { status: 'processed', decision: decision.doorOutcome ?
          { ...decision, doorOutcome: { ...decision.doorOutcome, ...welcome } } : decision };
      }

      if (this.mode === 'rfid_only') {
        store.recordEvent(source, event.type, { status: 'ignored', reason: 'rfid_only' });
        return { status: 'ignored' };
      }
      const direction = event.payload.direction;
      const stored = direction === 'entry' && bound ? store.pendingIdentity(deviceId) : null;
      const eligibleStudentId = stored?.studentId && store.activeStudentId(stored.rfidUid) === stored.studentId
        ? stored.studentId
        : null;
      const pending: PendingIdentity | null = stored && {
        eligibleStudentId,
        scannedAtMs: Date.parse(stored.scannedAt),
        expiresAtMs: Date.parse(stored.expiresAt),
      };
      const [first, second] = store.activeLectures(receivedAt);
      let lecture: LectureContext = { kind: second ? 'ambiguous' : 'none' };
      if (first && !second) {
        lecture = {
          kind: 'single',
          id: first.id,
          capacity: first.capacity,
          entryPolicy: entryPolicySchema.parse(first.entryPolicy),
          attendancePolicy: attendancePolicySchema.parse(first.attendancePolicy),
        };
      }

      const decision = decidePassage({
        ...timing,
        direction,
        occupancy: store.occupancy(),
        pending,
        lecture,
        hasAttendance: lecture.kind === 'single' && eligibleStudentId !== null && store.hasAttendance(lecture.id, eligibleStudentId),
      });

      if (decision.consumePending || (direction === 'entry' && !bound)) store.clearPendingIdentity(deviceId);
      store.setOccupancy(decision.occupancyAfter);
      store.addPresence({
        ...source,
        lectureId: decision.lectureId,
        studentId: decision.studentId,
        direction,
        uptimeMs: event.uptimeMs,
        diagnostics: {
          policyViolations: decision.policyViolations,
          exitAtZero: decision.exitAtZero,
        },
      });
      if (decision.attendanceCredited && decision.lectureId !== null && decision.studentId !== null) {
        store.addAttendance(decision.lectureId, decision.studentId, receivedAt);
      }
      // Capture the contemporaneous policy facts for an unidentified entry.
      // This is evidence only: no student association or attendance correction
      // is authorized here, and the ordinary F-04 decision remains unchanged.
      const receipt = direction === 'entry' && decision.studentId === null && lecture.kind === 'single'
        ? { ...decision, manualIdentityEvidence: {
          version: 1,
          entryPolicy: lecture.entryPolicy,
          attendancePolicy: lecture.attendancePolicy,
          capacity: lecture.capacity,
          inOrder: timing.latestIdentityChangeMs === null || receivedAtMs >= timing.latestIdentityChangeMs,
        } }
        : decision;
      store.recordEvent(source, event.type, receipt);
      return { status: 'processed', decision };
    });
    if (capture && capturedUid) capture.uid = capturedUid;
    return result;
  }
}
