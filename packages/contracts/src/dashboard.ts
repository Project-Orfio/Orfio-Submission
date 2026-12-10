import { z } from 'zod';
import { attendancePolicySchema, entryPolicySchema } from './domain.js';

const timestamp = z.iso.datetime({ precision: 3 });
const schedule = {
  courseCode: z.string(),
  title: z.string(),
  startsAt: timestamp,
  endsAt: timestamp,
};

export const linkHealthSchema = z.enum(['unknown', 'online', 'stale', 'offline']);
export const deviceTelemetrySchema = z.union([
  z.literal('unavailable'),
  z.strictObject({ gate: linkHealthSchema, hall: linkHealthSchema }),
]);
export type DeviceTelemetry = z.infer<typeof deviceTelemetrySchema>;

export const dashboardSnapshotSchema = z.strictObject({
  asOf: timestamp,
  lecture: z.discriminatedUnion('state', [
    z.strictObject({
      state: z.literal('active'),
      ...schedule,
      capacity: z.int().positive(),
      entryPolicy: entryPolicySchema,
      attendancePolicy: attendancePolicySchema,
      creditedCount: z.int().nonnegative(),
    }),
    z.strictObject({ state: z.literal('none'), next: z.strictObject(schedule).nullable() }),
    z.strictObject({ state: z.literal('ambiguous') }),
  ]),
  occupancy: z.int().nonnegative(),
  recentPassages: z.array(z.strictObject({
    direction: z.enum(['entry', 'exit']),
    receivedAt: timestamp,
  })).max(6),
  deviceTelemetry: deviceTelemetrySchema,
});

export type DashboardSnapshot = z.infer<typeof dashboardSnapshotSchema>;
