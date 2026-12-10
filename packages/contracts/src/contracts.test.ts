import { describe, expect, expectTypeOf, test } from 'vitest';
import {
  DEVICE_SCHEMA_VERSION,
  MQTT_TOPICS_V1,
  attendancePolicySchema,
  deviceEventSchema,
  doorOutcomeSchema,
  doorStatusSchema,
  entryPolicySchema,
  gateEventSchema,
  hallAcknowledgmentSchema,
  hallCommandSchema,
  hallEventSchema,
} from './index.js';
import type { DeviceEvent, GateEvent, HallAcknowledgment, HallCommand, HallEvent } from './index.js';

const gateEnvelope = { schemaVersion: 1, id: 'gate-msg-1', deviceId: 'gate-01', uptimeMs: 123456 } as const;
const hallEnvelope = { schemaVersion: 1, id: 'hall-msg-1', deviceId: 'hall-01', uptimeMs: 100 } as const;
const scan = { ...gateEnvelope, type: 'rfid.scanned', payload: { uid: '0001020304A5B6' } } satisfies GateEvent;
const actuator = { ...hallEnvelope, type: 'actuator.state', payload: { actuatorId: 'light-01', state: 'off' } } satisfies HallEvent;
const command = {
  schemaVersion: 1,
  commandId: 'cmd-1',
  deviceId: 'hall-01',
  type: 'light.set',
  payload: { actuatorId: 'light-01', state: 'on' },
} satisfies HallCommand;
const acknowledgment = {
  ...hallEnvelope,
  id: 'hall-msg-2',
  type: 'command.ack',
  payload: { commandId: 'cmd-1', status: 'succeeded' },
} satisfies HallAcknowledgment;

test('preserves the MQTT v1 namespace', () => {
  expect(DEVICE_SCHEMA_VERSION).toBe(1);
  expect(MQTT_TOPICS_V1).toEqual({
    gate: {
      events: 'orfio/v1/gate/events', status: 'orfio/v1/gate/status',
      commands: 'orfio/v1/gate/commands', acks: 'orfio/v1/gate/acks',
    },
    hall: {
      events: 'orfio/v1/hall/events', status: 'orfio/v1/hall/status',
      commands: 'orfio/v1/hall/commands', acks: 'orfio/v1/hall/acks',
    },
  });
});

describe('device events', () => {
  test.each([
    scan,
    { ...scan, payload: { uid: '0400FF0A' } },
    { ...scan, payload: { uid: '0102030405060708090A' } },
    { ...gateEnvelope, type: 'passage.detected', payload: { direction: 'entry' } },
    { ...gateEnvelope, type: 'passage.detected', payload: { direction: 'exit' } },
    { ...gateEnvelope, type: 'sensor.health', payload: { sensor: 'S2', status: 'ok' } },
    { ...gateEnvelope, type: 'sensor.health', payload: { sensor: 'RFID', status: 'fault' } },
    { ...gateEnvelope, type: 'device.boot', uptimeMs: 0, payload: { firmwareVersion: '1.0.0' } },
  ] satisfies GateEvent[])('accepts Gate $type with $payload', (message) => {
    expect(gateEventSchema.parse(message)).toEqual(message);
    expect(deviceEventSchema.parse(message)).toEqual(message);
  });

  test.each([
    actuator,
    { ...hallEnvelope, type: 'device.boot', uptimeMs: 0, payload: { firmwareVersion: 'sim-1' } },
  ] satisfies HallEvent[])('accepts Hall $type', (message) => {
    expect(hallEventSchema.parse(message)).toEqual(message);
    expect(deviceEventSchema.parse(message)).toEqual(message);
  });

  test.each([
    ['unsupported version', { ...scan, schemaVersion: 2 }],
    ['string version', { ...scan, schemaVersion: '1' }],
    ['unknown event type', { ...scan, type: 'rfid.unknown' }],
    ['missing UID', { ...scan, payload: {} }],
    ['invalid UID length', { ...scan, payload: { uid: '0400FF' } }],
    ['lowercase UID', { ...scan, payload: { uid: '0400ff0a' } }],
    ['UID with separators', { ...scan, payload: { uid: '04:00:FF:0A' } }],
    ['extra payload field', { ...scan, payload: { ...scan.payload, studentId: 'demo-1' } }],
    ['server receipt time', { ...scan, receivedAt: '2026-11-23T00:00:00Z' }],
    ['empty ID', { ...scan, id: '' }],
    ['invalid device ID', { ...scan, deviceId: 'gate 01' }],
    ['negative uptime', { ...scan, uptimeMs: -1 }],
    ['fractional uptime', { ...scan, uptimeMs: 1.5 }],
    ['unsafe uptime', { ...scan, uptimeMs: Number.MAX_SAFE_INTEGER + 1 }],
    ['string uptime', { ...scan, uptimeMs: '100' }],
    ['invalid direction', { ...gateEnvelope, type: 'passage.detected', payload: { direction: 'reverse' } }],
    ['invalid sensor', { ...gateEnvelope, type: 'sensor.health', payload: { sensor: 'S3', status: 'ok' } }],
    ['invalid sensor state', { ...gateEnvelope, type: 'sensor.health', payload: { sensor: 'S1', status: 'offline' } }],
    ['blank firmware version', { ...hallEnvelope, type: 'device.boot', payload: { firmwareVersion: ' ' } }],
    ['invalid actuator state', { ...actuator, payload: { ...actuator.payload, state: 'toggle' } }],
  ])('rejects %s', (_name, message) => {
    expect(deviceEventSchema.safeParse(message).success).toBe(false);
  });

  test('keeps Gate events, Hall events, and Hall acknowledgments on their respective topics', () => {
    expect(gateEventSchema.safeParse(actuator).success).toBe(false);
    expect(hallEventSchema.safeParse(scan).success).toBe(false);
    expect(hallEventSchema.safeParse(acknowledgment).success).toBe(false);
    expect(deviceEventSchema.safeParse(command).success).toBe(false);
  });

  test('infers the correct payload from the event type', () => {
    type Passage = Extract<DeviceEvent, { type: 'passage.detected' }>;
    expectTypeOf<Passage['payload']>().toEqualTypeOf<{ direction: 'entry' | 'exit' }>();
  });
});

describe('Hall commands and acknowledgments', () => {
  test.each(['succeeded', 'failed'] as const)('retains the command correlation fields for %s', (status) => {
    const parsedCommand = hallCommandSchema.parse(command);
    const parsedAck = hallAcknowledgmentSchema.parse({
      ...acknowledgment,
      payload: { ...acknowledgment.payload, status },
    });

    expect(parsedAck.deviceId).toBe(parsedCommand.deviceId);
    expect(parsedAck.payload.commandId).toBe(parsedCommand.commandId);
    expect(parsedAck.id).toBe('hall-msg-2');
    expect(parsedAck.payload.status).toBe(status);
  });

  test.each([
    ['version', { ...command, schemaVersion: 2 }],
    ['command ID', { ...command, commandId: '' }],
    ['command type', { ...command, type: 'light.toggle' }],
    ['state', { ...command, payload: { ...command.payload, state: true } }],
    ['actuator ID', { ...command, payload: { state: 'on' } }],
    ['device uptime on server command', { ...command, uptimeMs: 0 }],
  ])('rejects an invalid command %s', (_name, message) => {
    expect(hallCommandSchema.safeParse(message).success).toBe(false);
  });

  test.each([
    ['version', { ...acknowledgment, schemaVersion: 2 }],
    ['missing correlation ID', { ...acknowledgment, payload: { status: 'succeeded' } }],
    ['invalid correlation ID', { ...acknowledgment, payload: { commandId: '', status: 'succeeded' } }],
    ['unsupported status', { ...acknowledgment, payload: { commandId: 'cmd-1', status: 'timeout' } }],
    ['correlation ID outside the payload', { ...acknowledgment, commandId: 'cmd-1', payload: { status: 'failed' } }],
  ])('rejects an acknowledgment with %s', (_name, message) => {
    expect(hallAcknowledgmentSchema.safeParse(message).success).toBe(false);
  });
});

test('validates entry and attendance as separate policies', () => {
  expect(entryPolicySchema.options).toEqual(['allowed', 'blocked']);
  expect(attendancePolicySchema.options).toEqual(['open', 'closed']);
  expect(entryPolicySchema.safeParse('open').success).toBe(false);
  expect(attendancePolicySchema.safeParse('blocked').success).toBe(false);
});

test('preserves all door statuses and rejects unknown or extra fields', () => {
  const statuses = [
    'ready', 'identity_pending', 'accepted', 'rfid_attendance_recorded', 'rfid_no_credit', 'allowed_no_credit', 'entry_blocked', 'room_full',
    'unknown_card', 'scan_expired', 'unidentified_entry', 'device_offline', 'system_error',
  ];

  expect(doorStatusSchema.options).toEqual(statuses);
  for (const status of statuses) {
    expect(doorOutcomeSchema.parse({ status })).toEqual({ status });
  }
  expect(doorOutcomeSchema.safeParse({ status: 'unknown' }).success).toBe(false);
  expect(doorOutcomeSchema.safeParse({ status: 'ready', entryPolicy: 'allowed' }).success).toBe(false);
});

test('connection-bound Gate frames are strict and session markers cannot change their canonical identity', () => {
  const connectionId = '0123456789abcdef';
  const marker = { ...gateEnvelope, id: 'gate-01:session-' + connectionId,
    type: 'gate.session.started', payload: { connectionId } };
  expect(gateEventSchema.parse(marker)).toEqual(marker);
  expect(hallEventSchema.safeParse(marker).success).toBe(false);
  expect(gateEventSchema.safeParse({ ...marker, id: 'wrong' }).success).toBe(false);
  expect(gateEventSchema.safeParse({ ...marker, payload: { connectionId, extra: true } }).success).toBe(false);
  expect(gateEventSchema.safeParse({ ...scan, connectionId }).success).toBe(true);
  expect(gateEventSchema.safeParse({ ...scan, connectionId: 'ABCDEF0123456789' }).success).toBe(false);
});
