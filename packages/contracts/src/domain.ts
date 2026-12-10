import { z } from 'zod';

export const entryPolicySchema = z.enum(['allowed', 'blocked']);
export const attendancePolicySchema = z.enum(['open', 'closed']);

export const doorStatusSchema = z.enum([
  'ready',
  'identity_pending',
  'accepted',
  'rfid_attendance_recorded',
  'rfid_no_credit',
  'allowed_no_credit',
  'entry_blocked',
  'room_full',
  'unknown_card',
  'scan_expired',
  'unidentified_entry',
  'device_offline',
  'system_error',
]);

export const doorOutcomeSchema = z.strictObject({ status: doorStatusSchema,
  welcome: z.string().min(1).max(32).regex(/^[\p{L}\p{M}'’-]+$/u).optional(),
});

export type EntryPolicy = z.infer<typeof entryPolicySchema>;
export type AttendancePolicy = z.infer<typeof attendancePolicySchema>;
export type DoorStatus = z.infer<typeof doorStatusSchema>;
export type DoorOutcome = z.infer<typeof doorOutcomeSchema>;
