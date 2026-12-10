import { z } from 'zod';
import { DEVICE_SCHEMA_VERSION } from './device.js';

const fields = {
  schemaVersion: z.literal(DEVICE_SCHEMA_VERSION),
  deviceId: z.string().min(1).max(64).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
  connectionId: z.string().regex(/^[0-9a-f]{16}$/),
};

// A Will is prepared before CONNECT; it cannot truthfully contain a current
// uptime or sequence. Status frames are not attendance/device event envelopes.
export const deviceStatusSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...fields, kind: z.literal('heartbeat'),
    sequence: z.int().min(1).max(0xffffffff), uptimeMs: z.int().min(0).max(0xffffffff) }),
  z.strictObject({ ...fields, kind: z.literal('offline') }),
]);
export type DeviceStatus = z.infer<typeof deviceStatusSchema>;
export const DEVICE_HEARTBEAT_MS = 5000;
export const DEVICE_STATUS_FRESH_MS = 15000;
