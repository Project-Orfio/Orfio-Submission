import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { env } from 'node:process';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { hallAcknowledgmentSchema, hallCommandSchema, hallEventSchema, MQTT_TOPICS_V1 } from '../../../packages/contracts/dist/index.js';

test('F-10 native command executor, session safety and F-01 wire samples', () => {
  const dir = fileURLToPath(new URL('../', import.meta.url));
  const work = mkdtempSync(join(tmpdir(), 'orfio-hall-'));
  try {
    const exe = join(work, 'hall-host');
    execFileSync(env.CXX || 'c++', [
      '-std=c++11', '-Wall', '-Wextra', '-Werror', '-pedantic', '-pthread',
      '-I', join(dir, 'lib/hall'), join(dir, 'lib/hall/hall.cpp'),
      join(dir, 'test/host.cpp'), '-o', exe,
    ], { timeout: 30000 });
    const lines = execFileSync(exe, { encoding: 'utf8', timeout: 5000 }).trimEnd().split('\n');
    expect(lines).toHaveLength(8);
    const parsed = lines.map((line) => {
      const [topic, json] = line.split('\t');
      const data: unknown = JSON.parse(json);
      if (topic === MQTT_TOPICS_V1.hall.commands) return hallCommandSchema.parse(data);
      if (topic === MQTT_TOPICS_V1.hall.events) return hallEventSchema.parse(data);
      expect(topic).toBe(MQTT_TOPICS_V1.hall.acks);
      return hallAcknowledgmentSchema.parse(data);
    });
    const acks = parsed.filter((frame) => frame.type === 'command.ack');
    expect(acks.map((frame) => frame.payload.status)).toEqual(['succeeded', 'succeeded', 'failed', 'failed', 'failed']);
    expect(acks[0]).toEqual(acks[1]);
    expect(new Set(acks.map((frame) => frame.id)).size).toBe(4);
    expect(parsed.filter((frame) => frame.type === 'device.boot')).toHaveLength(2);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}, 40000);
