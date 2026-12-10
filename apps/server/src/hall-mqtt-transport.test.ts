import { once } from 'node:events';
import { createServer } from 'node:net';
import { MQTT_TOPICS_V1, hallCommandSchema } from '@orfio/contracts';
import type { HallCommand } from '@orfio/contracts';
import { Aedes } from 'aedes';
import { connectAsync } from 'mqtt';
import { afterEach, expect, test, vi } from 'vitest';
import { HallCommandService } from './hall-command-service.js';
import { HallMqttTransport } from './hall-mqtt-transport.js';
import { HallSession } from './hall-session.js';

const topics = MQTT_TOPICS_V1.hall;
const password = 'synthetic-hall-secret';
const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()?.();
});

async function broker(deny = false) {
  const aedes = await Aedes.createBroker({
    authenticate(client, username, supplied, done) {
      done(null, supplied?.toString() === password &&
        (client.id === 'fixture-hall' ? username === 'hall' : username === 'server'));
    },
    authorizeSubscribe(client, subscription, done) {
      const allowed = client.id === 'fixture-hall' ? subscription.topic === topics.commands :
        !deny && (subscription.topic === topics.events || subscription.topic === topics.acks);
      done(null, allowed ? subscription : null);
    },
    authorizePublish(client, packet, done) {
      const allowed = client?.id === 'fixture-hall' ?
        packet.topic === topics.events || packet.topic === topics.acks :
        client !== null && packet.topic === topics.commands && packet.qos === 1 && !packet.retain;
      done(allowed ? null : new Error('fixture ACL denied'));
    },
  });
  const listener = createServer(aedes.handle);
  const listening = once(listener, 'listening');
  listener.listen(0, '127.0.0.1');
  await listening;
  let ending: Promise<void> | undefined;
  const stop = () => ending ??= (async () => {
    const closed = once(listener, 'close');
    listener.close();
    await new Promise<void>((resolve) => { aedes.close(resolve); });
    await closed;
  })();
  cleanup.push(stop);
  const port = (listener.address() as { port: number }).port;
  return { url: `mqtt://127.0.0.1:${port}`, stop };
}

async function fakeHall(url: string) {
  const client = await connectAsync(url, {
    clientId: 'fixture-hall', username: 'hall', password,
    protocolVersion: 4, clean: true, reconnectPeriod: 0, connectTimeout: 1000,
  });
  cleanup.push(() => client.endAsync(true));
  const commands: HallCommand[] = [];
  client.on('message', (topic, bytes, packet) => {
    expect(topic).toBe(topics.commands);
    expect(packet.qos).toBe(1);
    expect(packet.retain).toBe(false);
    commands.push(hallCommandSchema.parse(JSON.parse(bytes.toString())));
  });
  await client.subscribeAsync(topics.commands, { qos: 1 });
  let sequence = 0;
  async function ack(commandId: string, deviceId = 'hall-01', status = 'succeeded', qos: 0 | 1 = 1) {
    await client.publishAsync(topics.acks, JSON.stringify({
      schemaVersion: 1, id: `fixture:${++sequence}`, deviceId, type: 'command.ack',
      uptimeMs: 2000, payload: { commandId, status },
    }), { qos });
  }
  async function boot() {
    await client.publishAsync(topics.events, JSON.stringify({
      schemaVersion: 1, id: `boot:${++sequence}`, deviceId: 'hall-01', type: 'device.boot',
      uptimeMs: 0, payload: { firmwareVersion: 'fixture' },
    }), { qos: 1 });
  }
  return { client, commands, ack, boot };
}

function config(url: string) {
  return { url, username: 'server', password, deviceId: 'hall-01', actuatorId: 'light-01' };
}

async function attach(url: string, service: HallCommandService) {
  const closed = vi.fn(() => service.detach());
  const transport = new HallMqttTransport(config(url), closed);
  cleanup.push(() => transport.close());
  await transport.start();
  service.attach(transport);
  return { transport, closed };
}

test('rejects invalid configuration, refused credentials and subscription, with no offline publish', async () => {
  const { url } = await broker(true);
  expect(() => new HallMqttTransport(config('mqtt://203.0.113.1'), () => {})).toThrow();
  const invalid = new HallMqttTransport({ ...config(url), password: 'invalid-secret' }, () => {});
  cleanup.push(() => invalid.close());
  await expect(invalid.start()).rejects.toThrow('session failed or closed');
  const denied = new HallMqttTransport(config(url), () => {});
  cleanup.push(() => denied.close());
  await expect(denied.publish(topics.commands, '{}', new AbortController().signal)).rejects.toThrow('unavailable');
  await expect(denied.start()).rejects.toThrow('session failed or closed');
  await expect(denied.start()).rejects.toThrow('cannot be restarted');
});

test('authenticated broker transports a single command and only its delayed terminal ACK completes it', async () => {
  const { url } = await broker();
  const hall = await fakeHall(url);
  const service = new HallCommandService('hall-01', 'light-01');
  const { transport } = await attach(url, service);
  let completed = false;
  const result = service.setLight('on').then((value) => { completed = true; return value; });
  await vi.waitFor(() => expect(hall.commands).toHaveLength(1));
  const command = hall.commands[0]!;
  expect(command.payload).toEqual({ actuatorId: 'light-01', state: 'on' });
  await hall.ack(command.commandId, 'other-hall');
  await hall.ack('wrong-command');
  await hall.ack(command.commandId, 'hall-01', 'succeeded', 0);
  await hall.client.publishAsync(topics.acks, 'x'.repeat(513), { qos: 1 });
  await hall.client.publishAsync(topics.acks, Buffer.from([0xff]), { qos: 1 });
  await new Promise<void>((resolve) => setTimeout(resolve, 1200));
  expect(completed).toBe(false);
  expect(await service.setLight('off')).toEqual({ status: 'busy' });
  expect(hall.commands).toHaveLength(1);
  await hall.ack(command.commandId);
  expect(await result).toEqual({ status: 'succeeded', commandId: command.commandId });
  await expect(transport.publish(topics.events, '{}', new AbortController().signal)).rejects.toThrow('Invalid Hall command');
  const next = service.setLight('off');
  await vi.waitFor(() => expect(hall.commands).toHaveLength(2));
  await hall.ack(hall.commands[1]!.commandId, 'hall-01', 'failed');
  expect(await next).toMatchObject({ status: 'failed' });
});

test('an observed reboot cancels the session, and a fresh connection cannot replay its command', async () => {
  const { url } = await broker();
  const hall = await fakeHall(url);
  const service = new HallCommandService('hall-01', 'light-01');
  const { transport, closed } = await attach(url, service);
  const result = service.setLight('on');
  await vi.waitFor(() => expect(hall.commands).toHaveLength(1));
  const old = hall.commands[0]!;
  await hall.boot();
  expect(await result).toMatchObject({ status: 'unknown', reason: 'session_changed' });
  await transport.close();
  expect(closed).toHaveBeenCalledTimes(1);
  expect(await service.setLight('off')).toEqual({ status: 'unavailable' });
  await attach(url, service);
  expect(await service.setLight('off')).toEqual({ status: 'reconciliation_required' });
  expect(hall.commands).toHaveLength(1);
  expect(service.clearUncertaintyAfterLocalReconciliation()).toBe(true);
  const next = service.setLight('off');
  await vi.waitFor(() => expect(hall.commands).toHaveLength(2));
  const fresh = hall.commands[1]!;
  expect(fresh.commandId).not.toBe(old.commandId);
  await hall.ack(old.commandId);
  expect(await service.setLight('on')).toEqual({ status: 'busy' });
  await hall.ack(fresh.commandId);
  expect(await next).toEqual({ status: 'succeeded', commandId: fresh.commandId });
  expect(hall.commands).toHaveLength(2);
});

test('broker interruption retires the session and never reconnects or republishes', async () => {
  const { url, stop } = await broker();
  const hall = await fakeHall(url);
  const service = new HallCommandService('hall-01', 'light-01');
  const { transport, closed } = await attach(url, service);
  const result = service.setLight('on');
  await vi.waitFor(() => expect(hall.commands).toHaveLength(1));
  await stop();
  expect(await result).toMatchObject({ status: 'unknown', reason: 'session_changed' });
  expect(closed).toHaveBeenCalledTimes(1);
  expect(await service.setLight('off')).toEqual({ status: 'unavailable' });
  await expect(transport.start()).rejects.toThrow('cannot be restarted');
  expect(hall.commands).toHaveLength(1);
});

test('a real broker timeout stays uncertain and a late terminal ACK cannot authorize another publish', async () => {
  const { url } = await broker();
  const hall = await fakeHall(url);
  const service = new HallCommandService('hall-01', 'light-01');
  await attach(url, service);
  const pending = service.setLight('on');
  await vi.waitFor(() => expect(hall.commands).toHaveLength(1));
  const command = hall.commands[0]!;
  expect(await pending).toEqual({ status: 'unknown', reason: 'timeout', commandId: command.commandId });
  await hall.ack(command.commandId);
  expect(await service.setLight('off')).toEqual({ status: 'reconciliation_required' });
  expect(hall.commands).toHaveLength(1);
}, 15_000);

test('owned session requires local readiness at startup, after failed ACK and after reopening', async () => {
  const { url } = await broker();
  const hall = await fakeHall(url);
  const session = new HallSession(config(url));
  cleanup.push(() => session.close());
  expect(session.confirmLocalReadiness()).toBe(false);
  expect(await session.setLight('on')).toEqual({ status: 'unavailable' });
  await session.open();
  await expect(session.open()).rejects.toThrow('closed and drained');
  expect(await session.setLight('on')).toEqual({ status: 'reconciliation_required' });
  expect(hall.commands).toHaveLength(0);
  expect(session.confirmLocalReadiness()).toBe(true);
  const failed = session.setLight('on');
  expect(session.confirmLocalReadiness()).toBe(false);
  expect(await session.setLight('off')).toEqual({ status: 'busy' });
  await vi.waitFor(() => expect(hall.commands).toHaveLength(1));
  await hall.ack(hall.commands[0]!.commandId, 'hall-01', 'failed');
  expect(await failed).toMatchObject({ status: 'failed' });
  expect(await session.setLight('off')).toEqual({ status: 'reconciliation_required' });
  expect(session.confirmLocalReadiness()).toBe(true);
  const pending = session.setLight('off');
  await vi.waitFor(() => expect(hall.commands).toHaveLength(2));
  await hall.boot();
  expect(await pending).toMatchObject({ status: 'unknown', reason: 'session_changed' });
  expect(session.confirmLocalReadiness()).toBe(false);
  await expect(session.open()).rejects.toThrow('closed and drained');
  await session.close();
  await session.open();
  expect(await session.setLight('on')).toEqual({ status: 'reconciliation_required' });
  expect(hall.commands).toHaveLength(2);
  expect(session.confirmLocalReadiness()).toBe(true);
  const fresh = session.setLight('on');
  await vi.waitFor(() => expect(hall.commands).toHaveLength(3));
  await hall.ack(hall.commands[1]!.commandId);
  expect(await session.setLight('off')).toEqual({ status: 'busy' });
  await hall.ack(hall.commands[2]!.commandId);
  expect(await fresh).toMatchObject({ status: 'succeeded' });
  expect(hall.commands).toHaveLength(3);
  // A boot while idle must also invalidate the previously confirmed session.
  await hall.boot();
  await vi.waitFor(() => expect(session.confirmLocalReadiness()).toBe(false));
  expect(await session.setLight('off')).toEqual({ status: 'unavailable' });
  expect(hall.commands).toHaveLength(3);
  await session.close();
  await session.open();
  expect(await session.setLight('off')).toEqual({ status: 'reconciliation_required' });
});

test('closing during session startup cannot leave a usable session or authorize commands', async () => {
  const { url } = await broker();
  const session = new HallSession(config(url));
  cleanup.push(() => session.close());
  const opening = session.open();
  const rejected = expect(opening).rejects.toThrow();
  expect(session.confirmLocalReadiness()).toBe(false);
  await session.close();
  await rejected;
  expect(await session.setLight('on')).toEqual({ status: 'unavailable' });
  await session.open();
  expect(await session.setLight('on')).toEqual({ status: 'reconciliation_required' });
  expect(session.confirmLocalReadiness()).toBe(true);
});
