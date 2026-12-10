import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { env } from 'node:process';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { hallAcknowledgmentSchema, hallEventSchema, MQTT_TOPICS_V1 } from '../../../packages/contracts/dist/index.js';

test('F-10/F-11 async coordinator, controller, session cancellation and terminal wire frames', () => {
  const dir = fileURLToPath(new URL('../', import.meta.url));
  const work = mkdtempSync(join(tmpdir(), 'orfio-hall-async-'));
  try {
    const exe = join(work, 'async-host');
    execFileSync(env.CXX || 'c++', [
      '-std=c++11', '-Wall', '-Wextra', '-Werror', '-pedantic', '-pthread',
      '-I', join(dir, 'lib/hall'), '-I', join(dir, 'lib/light-switch'),
      join(dir, 'lib/hall/hall.cpp'), join(dir, 'lib/light-switch/controller.cpp'),
      join(dir, 'test/async-host.cpp'), '-o', exe,
    ], { timeout: 30000 });
    const lines = execFileSync(exe, { encoding: 'utf8', timeout: 5000 }).trimEnd().split('\n');
    expect(lines).toHaveLength(5);
    const parsed = lines.map((line) => {
      const [topic, json] = line.split('\t');
      const data: unknown = JSON.parse(json);
      if (topic === MQTT_TOPICS_V1.hall.events) return hallEventSchema.parse(data);
      expect(topic).toBe(MQTT_TOPICS_V1.hall.acks);
      return hallAcknowledgmentSchema.parse(data);
    });
    expect(parsed[0].type).toBe('device.boot');
    const acks = parsed.filter((frame) => frame.type === 'command.ack');
    expect(acks.map((frame) => frame.payload.status)).toEqual(['failed', 'succeeded', 'succeeded', 'failed']);
    expect(acks.map((frame) => frame.payload.commandId)).toEqual(['busy', 'turn-on', 'turn-on', 'manual']);
    expect(acks[1]).toEqual(acks[2]);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}, 40000);
