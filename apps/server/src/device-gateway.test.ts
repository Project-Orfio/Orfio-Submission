import { MQTT_TOPICS_V1, hallCommandSchema } from '@orfio/contracts';
import { DeviceSimulator, SIMULATED_HALL_ID, SIMULATED_LIGHT_ID, runGateScenario } from '@orfio/device-simulator';
import type { WireMessage } from '@orfio/device-simulator';
import { afterEach, expect, test, vi } from 'vitest';
import { DeviceGateway } from './device-gateway.js';
import type { ReceivedDeviceEvent } from './device-gateway.js';

const gateTopic = MQTT_TOPICS_V1.gate.events;
const hallAckTopic = MQTT_TOPICS_V1.hall.acks;
const receiptMs = Date.parse('2030-01-15T09:00:00.000Z');
const lightOn = { actuatorId: SIMULATED_LIGHT_ID, state: 'on' } as const;
const gateways: DeviceGateway[] = [];

function setup(onEvent?: (message: ReceivedDeviceEvent) => void | Promise<void>) {
  const simulator = new DeviceSimulator('test');
  const receipts: ReceivedDeviceEvent[] = [];
  const gateway = new DeviceGateway(simulator, {
    now: () => receiptMs,
    commandIdPrefix: 'test',
    maxAttempts: 2,
    ackTimeoutMs: 50,
    onEvent: onEvent ?? ((receipt) => { receipts.push(receipt); }),
  });
  gateways.push(gateway);
  return { simulator, gateway, receipts };
}

const scan = {
  schemaVersion: 1, id: 'gate-01:test:1', deviceId: 'gate-01', uptimeMs: 25,
  type: 'rfid.scanned', payload: { uid: '00DE0001' },
};

function frame(topic: string, message: unknown): WireMessage {
  return { topic, body: JSON.stringify(message) };
}

function ack(id: string, deviceId: string, commandId: string): WireMessage {
  return frame(hallAckTopic, {
    schemaVersion: 1, id, deviceId, uptimeMs: 123,
    type: 'command.ack', payload: { commandId, status: 'succeeded' },
  });
}

afterEach(() => {
  for (const gateway of gateways.splice(0)) gateway.close();
  vi.useRealTimers();
});

test('the Gate scenario is repeatable and dispatches physical events once with separate server receipt time', async () => {
  const first = setup();
  const second = setup();
  await runGateScenario(first.simulator);
  await runGateScenario(second.simulator);

  expect(second.receipts).toEqual(first.receipts);
  expect(first.receipts.map(({ event }) => [event.type, event.payload, event.uptimeMs])).toEqual([
    ['device.boot', { firmwareVersion: 'sim-1' }, 0],
    ['sensor.health', { sensor: 'S1', status: 'ok' }, 0],
    ['rfid.scanned', { uid: '00DE0001' }, 100],
    ['passage.detected', { direction: 'entry' }, 200],
    ['passage.detected', { direction: 'exit' }, 500],
  ]);
  expect(first.receipts.every(({ receivedAt, event }) => receivedAt === '2030-01-15T09:00:00.000Z' && !('receivedAt' in event))).toBe(true);
  await first.simulator.boot('gate');
  expect(first.receipts.at(-1)?.event).toMatchObject({ type: 'device.boot', uptimeMs: 0 });
  const ids = first.receipts.map(({ event }) => event.id);
  expect(new Set(ids).size).toBe(ids.length);
});

test('rejects malformed JSON, unsupported topics, wrong topic shapes, and invalid payloads before dispatch', async () => {
  const { simulator, receipts } = setup();

  expect(await simulator.replay({ topic: gateTopic, body: '{' })).toBe('invalid_json');
  expect(await simulator.replay(frame(MQTT_TOPICS_V1.gate.status, scan))).toBe('unsupported_topic');
  expect(await simulator.replay(frame(MQTT_TOPICS_V1.hall.events, scan))).toBe('invalid_message');
  expect(await simulator.replay(frame(hallAckTopic, scan))).toBe('invalid_message');
  expect(await simulator.replay(frame(gateTopic, { ...scan, schemaVersion: 2 }))).toBe('invalid_message');
  expect(await simulator.replay(frame(gateTopic, { ...scan, payload: { uid: 'invalid' } }))).toBe('invalid_message');
  expect(await simulator.replay(frame(gateTopic, { ...scan, receivedAt: '2030-01-01' }))).toBe('invalid_message');
  expect(receipts).toEqual([]);
  expect(await simulator.replay(frame(gateTopic, scan))).toBe('accepted');
  expect(receipts).toHaveLength(1);
});

test('claims the global ID before awaiting dispatch and releases it when the consumer fails', async () => {
  let finishDispatch!: () => void;
  const dispatch = vi.fn<NonNullable<Parameters<typeof setup>[0]>>()
    .mockImplementationOnce(() => new Promise<void>((resolve) => { finishDispatch = resolve; }))
    .mockRejectedValueOnce(new Error('consumer failed'));
  const { simulator } = setup(dispatch);
  const active = simulator.replay(frame(gateTopic, scan));

  expect(await simulator.replay(frame(gateTopic, { ...scan, deviceId: 'another-gate' }))).toBe('duplicate');
  finishDispatch();
  expect(await active).toBe('accepted');
  expect(await simulator.replay(frame(gateTopic, scan))).toBe('duplicate');
  expect(dispatch).toHaveBeenCalledTimes(1);

  const next = frame(gateTopic, { ...scan, id: 'gate-01:test:2' });
  await expect(simulator.replay(next)).rejects.toThrow('consumer failed');
  expect(await simulator.replay(next)).toBe('accepted');
  expect(await simulator.replay(next)).toBe('duplicate');
  expect(dispatch).toHaveBeenCalledTimes(3);
});

test('the Hall simulator returns a correlated acknowledgment and reports actuator state separately', async () => {
  const { simulator, gateway, receipts } = setup();
  await simulator.boot('hall');
  simulator.advance(100);
  const succeeded = await gateway.sendHallCommand(SIMULATED_HALL_ID, lightOn);

  expect(succeeded).toMatchObject({
    status: 'succeeded', commandId: 'test:1', attempts: 1, receivedAt: '2030-01-15T09:00:00.000Z',
    acknowledgment: { deviceId: SIMULATED_HALL_ID, uptimeMs: 100, payload: { commandId: 'test:1' } },
  });
  expect(await gateway.sendHallCommand(SIMULATED_HALL_ID, { ...lightOn, actuatorId: 'unknown-light' }))
    .toMatchObject({ status: 'failed', commandId: 'test:2', attempts: 1 });
  expect(receipts.map(({ event }) => [event.type, event.payload])).toEqual([
    ['device.boot', { firmwareVersion: 'sim-1' }],
    ['actuator.state', lightOn],
  ]);
});

test('acknowledgments match both device and command and a duplicate acknowledgment is ignored', async () => {
  const { simulator, gateway } = setup();
  vi.spyOn(simulator, 'publish').mockResolvedValue(undefined);
  const result = gateway.sendHallCommand(SIMULATED_HALL_ID, lightOn);

  expect(await simulator.replay(ack('wrong-device', 'another-hall', 'test:1'))).toBe('unmatched_ack');
  expect(await simulator.replay(ack('wrong-command', SIMULATED_HALL_ID, 'test:2'))).toBe('unmatched_ack');
  const match = ack('matching-ack', SIMULATED_HALL_ID, 'test:1');
  expect(await simulator.replay(match)).toBe('accepted');
  expect(await result).toMatchObject({ status: 'succeeded', acknowledgment: { id: 'matching-ack' } });
  expect(await simulator.replay(match)).toBe('duplicate');
  expect(await simulator.replay(ack('late-ack', SIMULATED_HALL_ID, 'test:1'))).toBe('unmatched_ack');
});

test('retries a missing acknowledgment with the identical command and dispatches the actuator state once', async () => {
  vi.useFakeTimers();
  const { simulator, gateway, receipts } = setup();
  const publish = vi.spyOn(simulator, 'publish');
  const replay = vi.spyOn(simulator, 'replay');
  simulator.dropNextAcknowledgment();
  const result = gateway.sendHallCommand(SIMULATED_HALL_ID, lightOn);

  await vi.advanceTimersByTimeAsync(50);
  expect(await result).toMatchObject({ status: 'succeeded', attempts: 2, commandId: 'test:1' });
  const bodies = publish.mock.calls.map(([, body]) => body);
  expect(bodies).toHaveLength(2);
  expect(bodies[1]).toBe(bodies[0]);
  expect(hallCommandSchema.parse(JSON.parse(bodies[0] ?? '')).commandId).toBe('test:1');
  const stateFrames = replay.mock.calls.map(([message]) => message).filter(({ topic }) => topic === MQTT_TOPICS_V1.hall.events);
  expect(stateFrames).toHaveLength(2);
  expect(stateFrames[1]).toEqual(stateFrames[0]);
  expect(receipts).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
});

test('accepts a matching late acknowledgment while the retry is still active', async () => {
  vi.useFakeTimers();
  const { simulator, gateway } = setup();
  const publish = vi.spyOn(simulator, 'publish').mockResolvedValue(undefined);
  const result = gateway.sendHallCommand(SIMULATED_HALL_ID, lightOn);

  await vi.advanceTimersByTimeAsync(75);
  expect(publish).toHaveBeenCalledTimes(2);
  expect(await simulator.replay(ack('delayed-ack', SIMULATED_HALL_ID, 'test:1'))).toBe('accepted');
  expect(await result).toMatchObject({ status: 'succeeded', attempts: 2, acknowledgment: { id: 'delayed-ack' } });
  expect(vi.getTimerCount()).toBe(0);
});

test('the simulator validates commands before emitting any device response', async () => {
  const { simulator, receipts } = setup();
  const { signal } = new AbortController();
  const body = JSON.stringify({
    schemaVersion: 1, commandId: 'example:1', deviceId: SIMULATED_HALL_ID,
    type: 'light.set', payload: { ...lightOn, state: 'toggle' },
  });

  await expect(simulator.publish(gateTopic, body, signal)).rejects.toThrow('Unsupported simulator command topic');
  await expect(simulator.publish(MQTT_TOPICS_V1.hall.commands, body, signal)).rejects.toThrow();
  expect(receipts).toEqual([]);
});

test('times out an offline Hall and cancels a stalled publish when the gateway closes', async () => {
  vi.useFakeTimers();
  const { simulator, gateway } = setup();
  simulator.setOnline('hall', false);
  const publish = vi.spyOn(simulator, 'publish');
  const result = gateway.sendHallCommand(SIMULATED_HALL_ID, lightOn);

  await vi.advanceTimersByTimeAsync(100);
  expect(await result).toEqual({ status: 'timeout', attempts: 2, commandId: 'test:1' });
  expect(publish).toHaveBeenCalledTimes(2);
  expect(await simulator.replay(ack('late-ack', SIMULATED_HALL_ID, 'test:1'))).toBe('unmatched_ack');

  publish.mockImplementationOnce(async (_topic, _body, signal) => {
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
  });
  const pending = gateway.sendHallCommand(SIMULATED_HALL_ID, lightOn);
  await vi.advanceTimersByTimeAsync(0);
  gateway.close();
  expect(await pending).toEqual({ status: 'closed', attempts: 1, commandId: 'test:2' });
  expect(publish.mock.calls.at(-1)?.[2].aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

test('retries rejected publishes and reports transport errors when attempts are exhausted', async () => {
  const { simulator, gateway } = setup();
  const publish = vi.spyOn(simulator, 'publish').mockRejectedValueOnce(new Error('publish failed'));

  expect(await gateway.sendHallCommand(SIMULATED_HALL_ID, lightOn)).toMatchObject({ status: 'succeeded', attempts: 2 });
  expect(publish.mock.calls[1]?.[1]).toBe(publish.mock.calls[0]?.[1]);
  publish.mockRejectedValue(new Error('offline transport'));
  expect(await gateway.sendHallCommand(SIMULATED_HALL_ID, lightOn))
    .toEqual({ status: 'transport_error', attempts: 2, commandId: 'test:2' });
});

test('bounds completed IDs without evicting an in-flight claim', async () => {
  const simulator = new DeviceSimulator('bounded');
  let completeSlow!: () => void;
  const slow = new Promise<void>((resolve) => { completeSlow = resolve; });
  const onEvent = vi.fn(({ event }: ReceivedDeviceEvent) => event.id === 'slow' ? slow : undefined);
  const gateway = new DeviceGateway(simulator, { onEvent, recentIdLimit: 2 });
  gateways.push(gateway);
  const message = (id: string) => simulator.replay(frame(gateTopic, { ...scan, id }));
  const pending = message('slow');
  for (const id of ['first', 'second', 'third']) expect(await message(id)).toBe('accepted');
  expect(await message('slow')).toBe('duplicate');
  expect(await message('third')).toBe('duplicate');
  expect(await message('first')).toBe('accepted');
  completeSlow();
  expect(await pending).toBe('accepted');
  expect(await message('slow')).toBe('duplicate');
});
