import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { env } from 'node:process';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { deviceStatusSchema, MQTT_TOPICS_V1 } from '../../../packages/contracts/dist/index.js';

test('firmware status frames match F-23 contract and never replay a connection sequence', () => {
  const dir = fileURLToPath(new URL('../', import.meta.url));
  const work = mkdtempSync(join(tmpdir(), 'orfio-status-host-'));
  try {
    const exe = join(work, 'status-host');
    execFileSync(env.CXX || 'c++', ['-std=c++11', '-Wall', '-Wextra', '-Werror', '-pedantic',
      join(dir, 'test/status-host.cpp'), '-o', exe], { timeout: 30000 });
    const frames = execFileSync(exe, { encoding: 'utf8', timeout: 5000 }).trimEnd().split('\n').map(line => {
      const [topic, json] = line.split('\t');
      return { topic, ...deviceStatusSchema.parse(JSON.parse(json)) };
    });
    expect(frames).toEqual([
      { topic: MQTT_TOPICS_V1.gate.status, schemaVersion: 1, deviceId: 'gate-01', connectionId: '0001020304050607', kind: 'offline' },
      { topic: MQTT_TOPICS_V1.gate.status, schemaVersion: 1, deviceId: 'gate-01', connectionId: '0001020304050607', kind: 'heartbeat', sequence: 1, uptimeMs: 100 },
      { topic: MQTT_TOPICS_V1.gate.status, schemaVersion: 1, deviceId: 'gate-01', connectionId: '0001020304050607', kind: 'heartbeat', sequence: 2, uptimeMs: 5100 },
      { topic: MQTT_TOPICS_V1.hall.status, schemaVersion: 1, deviceId: 'hall-01', connectionId: '08090a0b0c0d0e0f', kind: 'offline' },
      { topic: MQTT_TOPICS_V1.hall.status, schemaVersion: 1, deviceId: 'hall-01', connectionId: '08090a0b0c0d0e0f', kind: 'heartbeat', sequence: 1, uptimeMs: 1 },
      { topic: MQTT_TOPICS_V1.hall.status, schemaVersion: 1, deviceId: 'hall-01', connectionId: '08090a0b0c0d0e0f', kind: 'heartbeat', sequence: 2, uptimeMs: 16384 },
    ]);
  } finally { rmSync(work, { recursive: true, force: true }); }
}, 40000);
