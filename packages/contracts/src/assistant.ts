import { z } from 'zod';
import { lecturerLectureChangeSchema, lecturerLectureIdSchema, lecturerHallResultSchema, lecturerRoomSchema,
  lecturerLectureConflictSchema } from './lecturer.js';

export const assistantIntentSchema = z.enum(['occupancy', 'attendance', 'start-lecture', 'end-lecture',
  'allow-entry', 'block-entry', 'open-attendance', 'close-attendance', 'light-on', 'light-off']);
const token = z.uuid();
const selection = { lectureId: lecturerLectureIdSchema.optional() };
const text = z.string().min(1).max(256).refine(s => ![...s].some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127));
export const assistantRequestSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('propose'), text, cloudConsent: z.literal(true).optional(), ...selection }),
  z.strictObject({ action: z.literal('confirm'), token, ...selection }),
  z.strictObject({ action: z.literal('cancel') }),
]);
const target = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('lecture'), change: lecturerLectureChangeSchema }),
  z.strictObject({ kind: z.literal('light'), state: z.enum(['on', 'off']) }),
]);
const stamp = z.iso.datetime({ precision: 3 });
export const assistantProposalSchema = z.union([
  z.strictObject({ status: z.enum(['unsupported', 'unavailable', 'closed', 'selection_required']) }),
  z.strictObject({ status: z.literal('answer'), metric: z.literal('occupancy'), count: z.int().nonnegative(), asOf: stamp }),
  z.strictObject({ status: z.literal('answer'), metric: z.literal('attendance'), count: z.int().nonnegative().nullable(), asOf: stamp }),
  z.strictObject({ status: z.literal('confirm'), token, intent: assistantIntentSchema, target,
    courseCode: z.string().max(512).optional(), title: z.string().max(2048).optional() }),
]);
export const assistantExecutionSchema = z.union([
  z.strictObject({ status: z.enum(['rejected', 'unavailable']) }),
  z.strictObject({ status: z.literal('lecture'), result: z.union([
    z.strictObject({ status: z.literal('ok'), room: lecturerRoomSchema }),
    z.strictObject({ status: z.literal('missing') }),
    lecturerLectureConflictSchema.extend({ status: z.literal('conflict') }),
  ]) }),
  z.strictObject({ status: z.literal('light'), result: lecturerHallResultSchema }),
]);
export type AssistantProposal = z.infer<typeof assistantProposalSchema>;
