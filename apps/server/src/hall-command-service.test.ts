import { MQTT_TOPICS_V1, hallCommandSchema } from '@orfio/contracts';
import type { HallCommand } from '@orfio/contracts';
import { afterEach, expect, test, vi } from 'vitest';
import type { DeviceTransport } from './device-gateway.js';
import { HallCommandService } from './hall-command-service.js';

type Handler = Parameters<DeviceTransport['subscribe']>[0];

class FakeHall implements DeviceTransport {
  handler?: Handler;
  commands: HallCommand[] = [];
  signals: AbortSignal[] = [];
  fail = false;
  stall = false;

  subscribe(handler: Handler) {
    if (this.handler) throw new Error('Already subscribed');
    this.handler = handler;
    return () => { if (this.handler === handler) this.handler = undefined; };
  }

  async publish(topic: string, body: string, signal: AbortSignal): Promise<void> {
    expect(topic).toBe(MQTT_TOPICS_V1.hall.commands);
    this.commands.push(hallCommandSchema.parse(JSON.parse(body)));
    this.signals.push(signal);
    if (this.fail) throw new Error('fixture publish failure');
    if (this.stall) await new Promise<void>((resolve) => {
      if (signal.aborted) resolve();
      else signal.addEventListener('abort', () => resolve(), { once: true });
    });
  }

  ack(commandId: string, id: string, deviceId = 'hall-01', status: 'succeeded' | 'failed' = 'succeeded') {
    return this.handler?.(MQTT_TOPICS_V1.hall.acks, JSON.stringify({
      schemaVersion: 1, id, deviceId, uptimeMs: 1500, type: 'command.ack',
      payload: { commandId, status },
    }));
  }

  boot(deviceId = 'hall-01', topic: string = MQTT_TOPICS_V1.hall.events) {
    return this.handler?.(topic, JSON.stringify({
      schemaVersion: 1, id: 'boot-' + deviceId, deviceId, uptimeMs: 0,
      type: 'device.boot', payload: { firmwareVersion: 'fixture' },
    }));
  }

  last(): HallCommand {
    const command = this.commands.at(-1);
    if (!command) throw new Error('No command published');
    return command;
  }
}

const services: HallCommandService[] = [];
function setup() {
  vi.useFakeTimers();
  const service = new HallCommandService('hall-01', 'light-01');
  services.push(service);
  const transport = new FakeHall();
  service.attach(transport);
  return { service, transport };
}

afterEach(() => {
  for (const service of services.splice(0)) service.detach();
  vi.useRealTimers();
});

test('validates firmware identifiers and requires a ready transport', async () => {
  expect(() => new HallCommandService('a'.repeat(65), 'light-01')).toThrow();
  expect(() => new HallCommandService('hall-01', 'light\n')).toThrow();
  expect(() => new HallCommandService('', 'light-01')).toThrow();
  const service = new HallCommandService('hall-01', 'light-01');
  expect(await service.setLight('on')).toEqual({ status: 'unavailable' });
  expect(await service.setLight('off')).toEqual({ status: 'unavailable' });
  expect(service.clearUncertaintyAfterLocalReconciliation()).toBe(false);
});

test('one outstanding request; terminal ACK after one second, exact correlation and no retry', async () => {
  const { service, transport } = setup();
  const result = service.setLight('on');
  expect(await service.setLight('off')).toEqual({ status: 'busy' });
  await vi.advanceTimersByTimeAsync(1500);
  const command = transport.last();
  expect(command).toMatchObject({ deviceId: 'hall-01', type: 'light.set', payload: { actuatorId: 'light-01', state: 'on' } });
  expect(command.commandId.length).toBeLessThanOrEqual(64);
  await transport.ack(command.commandId, 'wrong-device', 'other-hall');
  await transport.ack('different-command', 'wrong-command');
  await transport.boot('other-hall');
  await transport.boot('hall-01', MQTT_TOPICS_V1.gate.events);
  expect(await service.setLight('off')).toEqual({ status: 'busy' });
  await transport.ack(command.commandId, 'matching-ack');
  expect(await result).toEqual({ status: 'succeeded', commandId: command.commandId });
  expect(transport.commands).toHaveLength(1);
  const failed = service.setLight('off');
  await vi.advanceTimersByTimeAsync(0);
  const next = transport.last();
  expect(next.commandId).not.toBe(command.commandId);
  await transport.ack(next.commandId, 'failed-ack', 'hall-01', 'failed');
  expect(await failed).toEqual({ status: 'failed', commandId: next.commandId });
  expect(transport.commands).toHaveLength(2);
  expect(vi.getTimerCount()).toBe(0);
});

test('timeout never retries or promotes a late ACK; uncertainty survives reconnect', async () => {
  const { service, transport } = setup();
  const result = service.setLight('on');
  await vi.advanceTimersByTimeAsync(10_000);
  const command = transport.last();
  expect(await result).toEqual({ status: 'unknown', reason: 'timeout', commandId: command.commandId });
  expect(transport.commands).toHaveLength(1);
  await transport.ack(command.commandId, 'late-ack');
  expect(await service.setLight('off')).toEqual({ status: 'reconciliation_required' });
  service.detach();
  expect(service.clearUncertaintyAfterLocalReconciliation()).toBe(false);
  const fresh = new FakeHall();
  service.attach(fresh);
  expect(await service.setLight('off')).toEqual({ status: 'reconciliation_required' });
  expect(fresh.commands).toHaveLength(0);
  expect(service.clearUncertaintyAfterLocalReconciliation()).toBe(true);
  const next = service.setLight('off');
  await vi.advanceTimersByTimeAsync(0);
  const newCommand = fresh.last();
  expect(newCommand.commandId).not.toBe(command.commandId);
  await fresh.ack(command.commandId, 'old-session-ack');
  expect(await service.setLight('on')).toEqual({ status: 'busy' });
  await fresh.ack(newCommand.commandId, 'new-session-ack');
  expect(await next).toEqual({ status: 'succeeded', commandId: newCommand.commandId });
  expect(fresh.commands).toHaveLength(1);
});

test('disconnect or matching boot cancels an in-flight publish, with no resume', async () => {
  for (const boot of [false, true]) {
    const { service, transport } = setup();
    transport.stall = true;
    const pending = service.setLight('on');
    await vi.advanceTimersByTimeAsync(0);
    expect(service.clearUncertaintyAfterLocalReconciliation()).toBe(false);
    if (boot) await transport.boot();
    else service.detach();
    expect(await pending).toMatchObject({ status: 'unknown', reason: 'session_changed' });
    expect(transport.signals[0]?.aborted).toBe(true);
    expect(transport.handler).toBeUndefined();
    expect(await service.setLight('off')).toEqual({ status: 'unavailable' });
    expect(transport.commands).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
    const fresh = new FakeHall();
    service.attach(fresh);
    expect(await service.setLight('on')).toEqual({ status: 'reconciliation_required' });
    expect(fresh.commands).toHaveLength(0);
    service.detach();
  }
});

test('publish failure is an uncertain outcome, not a retry or inferred physical state', async () => {
  const { service, transport } = setup();
  transport.fail = true;
  const pending = service.setLight('off');
  await vi.advanceTimersByTimeAsync(0);
  expect(await pending).toMatchObject({ status: 'unknown', reason: 'transport_error' });
  expect(transport.commands).toHaveLength(1);
  expect(await service.setLight('on')).toEqual({ status: 'reconciliation_required' });
  expect(vi.getTimerCount()).toBe(0);
});
