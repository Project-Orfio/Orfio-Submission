import { z } from 'zod';

export const DEVICE_SCHEMA_VERSION = 1;

const identifierSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);

const versionedDeviceFields = {
  schemaVersion: z.literal(DEVICE_SCHEMA_VERSION),
  deviceId: identifierSchema,
};

const deviceMessageFields = {
  ...versionedDeviceFields,
  id: identifierSchema,
  uptimeMs: z.int().nonnegative(),
};

const gateConnectionIdSchema = z.string().regex(/^[0-9a-f]{16}$/);

export const gateSessionStartedEventSchema = z.strictObject({
  ...deviceMessageFields,
  type: z.literal('gate.session.started'),
  payload: z.strictObject({ connectionId: gateConnectionIdSchema }),
}).refine(event => event.id === `${event.deviceId}:session-${event.payload.connectionId}`);

export const rfidScannedEventSchema = z.strictObject({
  ...deviceMessageFields,
  type: z.literal('rfid.scanned'),
  connectionId: gateConnectionIdSchema.optional(),
  payload: z.strictObject({
    uid: z.string().regex(/^(?:[0-9A-F]{8}|[0-9A-F]{14}|[0-9A-F]{20})$/),
  }),
});

export const passageDetectedEventSchema = z.strictObject({
  ...deviceMessageFields,
  type: z.literal('passage.detected'),
  connectionId: gateConnectionIdSchema.optional(),
  payload: z.strictObject({
    direction: z.enum(['entry', 'exit']),
  }),
});

export const sensorHealthEventSchema = z.strictObject({
  ...deviceMessageFields,
  type: z.literal('sensor.health'),
  payload: z.strictObject({
    sensor: z.enum(['S1', 'S2', 'RFID']),
    status: z.enum(['ok', 'fault']),
  }),
});

export const deviceBootEventSchema = z.strictObject({
  ...deviceMessageFields,
  type: z.literal('device.boot'),
  payload: z.strictObject({
    firmwareVersion: z.string().regex(/^\S+$/),
  }),
});

const actuatorStatePayloadSchema = z.strictObject({
  actuatorId: identifierSchema,
  state: z.enum(['on', 'off']),
});

export const actuatorStateEventSchema = z.strictObject({
  ...deviceMessageFields,
  type: z.literal('actuator.state'),
  payload: actuatorStatePayloadSchema,
});

const gateOnlyEvents = [gateSessionStartedEventSchema, rfidScannedEventSchema, passageDetectedEventSchema, sensorHealthEventSchema] as const;

export const gateEventSchema = z.discriminatedUnion('type', [...gateOnlyEvents, deviceBootEventSchema]);
export const hallEventSchema = z.discriminatedUnion('type', [actuatorStateEventSchema, deviceBootEventSchema]);
export const deviceEventSchema = z.discriminatedUnion('type', [
  ...gateOnlyEvents,
  actuatorStateEventSchema,
  deviceBootEventSchema,
]);

export const hallCommandSchema = z.strictObject({
  ...versionedDeviceFields,
  commandId: identifierSchema,
  type: z.literal('light.set'),
  payload: actuatorStatePayloadSchema,
});

export const hallAcknowledgmentSchema = z.strictObject({
  ...deviceMessageFields,
  type: z.literal('command.ack'),
  payload: z.strictObject({
    commandId: identifierSchema,
    status: z.enum(['succeeded', 'failed']),
  }),
});

export type RfidScannedEvent = z.infer<typeof rfidScannedEventSchema>;
export type PassageDetectedEvent = z.infer<typeof passageDetectedEventSchema>;
export type SensorHealthEvent = z.infer<typeof sensorHealthEventSchema>;
export type DeviceBootEvent = z.infer<typeof deviceBootEventSchema>;
export type ActuatorStateEvent = z.infer<typeof actuatorStateEventSchema>;
export type GateEvent = z.infer<typeof gateEventSchema>;
export type HallEvent = z.infer<typeof hallEventSchema>;
export type DeviceEvent = z.infer<typeof deviceEventSchema>;
export type HallCommand = z.infer<typeof hallCommandSchema>;
export type HallAcknowledgment = z.infer<typeof hallAcknowledgmentSchema>;
