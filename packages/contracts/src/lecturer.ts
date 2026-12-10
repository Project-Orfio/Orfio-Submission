import { z } from 'zod';
import { dashboardSnapshotSchema } from './dashboard.js';
import { attendancePolicySchema, entryPolicySchema } from './domain.js';

const utc = z.iso.datetime({ precision: 3 });
export const lecturerPairSchema = z.strictObject({ code: z.string().regex(/^[A-Za-z0-9_-]{22}$/) });
export const lecturerLogoutSchema = z.strictObject({});
export const lecturerRangeSchema = z.strictObject({ from: utc, to: utc });
export const lecturerDemoActionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('mode'), mode: z.enum(['directional', 'rfid_only']) }),
  z.strictObject({ action: z.literal('register') }),
  z.strictObject({ action: z.literal('identify') }),
  z.strictObject({ action: z.literal('cancel') }),
  z.strictObject({ action: z.literal('save'), displayName: z.string().trim().min(1).max(120)
    .refine(value => !/[\p{Cc}]/u.test(value)),
    universityId: z.string().trim().regex(/^[A-Za-z0-9_-]{1,40}$/) }),
]);
export const lecturerDemoStateSchema = z.strictObject({
  mode: z.enum(['directional', 'rfid_only']),
  registration: z.strictObject({ status: z.enum(['idle', 'waiting', 'captured']),
    kind: z.enum(['register', 'identify']).optional(),
    student: z.strictObject({ displayName: z.string(), universityId: z.string() }).nullable().optional(),
    uid: z.string().regex(/^(?:[A-F0-9]{8}|[A-F0-9]{14}|[A-F0-9]{20})$/).nullable() }),
});
const hallPulse = z.number().int().min(1000).max(2000);
export const lecturerHallCalibrationSchema = z.object({ on: hallPulse, off: hallPulse, active: z.boolean() });
export const lecturerLightSchema = z.strictObject({ state: z.enum(['on', 'off']) });
export const lecturerLectureSchema = z.strictObject({
  id: z.string().min(1).max(512),
  courseCode: z.string().max(512),
  title: z.string().max(2048),
  startsAt: utc,
  endsAt: utc,
  status: z.enum(['scheduled', 'active', 'ended']),
});
export const lecturerLecturesSchema = z.strictObject({ lectures: z.array(lecturerLectureSchema).max(100) });
export const lecturerLectureIdSchema = z.string().min(1).max(512)
  .refine((value) => !!value.trim() && !value.includes('\0') && new TextEncoder().encode(value).length <= 512);
const revision = z.int().nonnegative();
const selection = { lectureId: lecturerLectureIdSchema, expectedRevision: revision };
export const lecturerLectureChangeSchema = z.discriminatedUnion('action', [
  z.strictObject({ ...selection, action: z.literal('start') }),
  z.strictObject({ ...selection, action: z.literal('end') }),
  z.strictObject({ ...selection, action: z.literal('entry'), value: entryPolicySchema }),
  z.strictObject({ ...selection, action: z.literal('attendance'), value: attendancePolicySchema }),
]);
export const lecturerRoomSchema = z.strictObject({
  snapshot: dashboardSnapshotSchema,
  activeLectureId: lecturerLectureIdSchema.nullable(),
  selected: lecturerLectureSchema.extend({
    entryPolicy: entryPolicySchema, attendancePolicy: attendancePolicySchema, revision,
  }).nullable(),
});
export const lecturerLectureConflictSchema = z.strictObject({
  reason: z.enum(['stale', 'invalid_transition', 'outside_interval', 'active_conflict']),
});
export type LecturerLectureChange = z.infer<typeof lecturerLectureChangeSchema>;
export type LecturerRoom = z.infer<typeof lecturerRoomSchema>;
const commandId = z.string().min(1).max(64).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/).optional();
export const lecturerHallResultSchema = z.union([
  z.strictObject({ status: z.enum(['succeeded', 'failed']), commandId }),
  z.strictObject({ status: z.literal('unknown'), commandId,
    reason: z.enum(['timeout', 'transport_error', 'closed', 'session_changed', 'gateway_error']).optional() }),
  z.strictObject({ status: z.enum(['busy', 'reconciliation_required', 'unavailable', 'commanded_unverified']) }),
]);
export type LecturerLecture = z.infer<typeof lecturerLectureSchema>;
export type LecturerRange = z.infer<typeof lecturerRangeSchema>;
export type LecturerLight = z.infer<typeof lecturerLightSchema>;
export type LecturerHallResult = z.infer<typeof lecturerHallResultSchema>;

const boundedText = (max: number) => z.string().min(1).max(max)
  .refine(value => value === value.trim() && ![...value].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) && new TextEncoder().encode(value).length <= max);
export const lecturerManualCorrectionSchema = z.strictObject({
  lectureId: lecturerLectureIdSchema, passageId: boundedText(512), universityId: boundedText(128), reason: boundedText(512),
});
export const lecturerManualPassagesSchema = z.strictObject({
  passages: z.array(z.strictObject({ passageId: boundedText(512), receivedAt: utc })).max(100), truncated: z.boolean(),
});
export const lecturerManualResultSchema = z.strictObject({ status: z.literal('ok'), replayed: z.boolean() });
export const lecturerManualConflictSchema = z.strictObject({
  reason: z.enum(['lecture_unavailable', 'passage_ineligible', 'passage_used', 'student_unavailable', 'already_recorded']),
});
export type LecturerManualCorrection = z.infer<typeof lecturerManualCorrectionSchema>;
