import assert from 'node:assert/strict';
import { log } from 'node:console';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { gateEventSchema, MQTT_TOPICS_V1 } from '../../../packages/contracts/dist/index.js';

const lines = readFileSync(process.argv[2], 'utf8').trimEnd().split('\n');
const events = lines.map((line) => {
  const [topic, json] = line.split('\t');
  assert.equal(topic, MQTT_TOPICS_V1.gate.events);
  return gateEventSchema.parse(JSON.parse(json));
});

assert.deepEqual(events.map(({ type }) => type), ['device.boot', 'rfid.scanned', 'rfid.scanned', 'rfid.scanned', 'passage.detected', 'passage.detected', 'gate.session.started', 'rfid.scanned', 'passage.detected', 'passage.detected']);
assert.deepEqual(events.slice(0, 6).map(({ uptimeMs }) => uptimeMs), [3, 5000000050, 10000000050, 15000000050, 15000000051, 15000000052]);
assert.deepEqual(events.slice(1, 4).map(({ payload }) => payload.uid), [
  '00019ABC', '00019ABC0DEF00', '00019ABC0DEF00FFABCD',
]);
assert.deepEqual(events.slice(4, 6).map(({ payload }) => payload.direction), ['entry', 'exit']);
assert.equal(events[6].payload.connectionId, '08090a0b0c0d0e0f');
assert.deepEqual(events.slice(7).map(e => e.connectionId), Array(3).fill(events[6].payload.connectionId));
assert.deepEqual(events.slice(8).map(e => e.payload.direction), ['entry', 'exit']);
assert.equal(new Set(events.map(({ id }) => id)).size, events.length);
log('10 firmware-generated frames passed the F-01 Gate schema and topic check');
