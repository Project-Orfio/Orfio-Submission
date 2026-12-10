import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { initializeDatabase, seedDemoDatabase } from '@orfio/db';
import { afterEach, expect, test, vi } from 'vitest';
import { createLecturerBackend } from './lecturer-backend.js';
import { HallCommandService } from './hall-command-service.js';
import { parseLocalIntent, ProfessorAssistant } from './professor-assistant.js';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()?.(); });
const id = 'demo-lecture-001';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'orfio-assistant-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'assistant.sqlite');
  initializeDatabase(path); seedDemoDatabase(path);
  const db = new DatabaseSync(path);
  cleanup.push(() => db.close());
  const hall = new HallCommandService('hall-01', 'light-01');
  const backend = createLecturerBackend(path, hall, () => new Date('2030-01-15T09:05:00.000Z'));
  const session = new AbortController();
  let now = 0;
  const assistant = new ProfessorAssistant(backend, session.signal, () => now);
  const audit = () => db.prepare('SELECT count(*) AS n FROM audit_log').get()?.n;
  return { assistant, backend, db, session, audit, time: (n: number) => { now = n; } };
}
function token(p: ReturnType<ProfessorAssistant['proposeLocal']>) {
  if (p.status !== 'confirm') throw new Error('Expected confirmation proposal');
  return p.token;
}

test('bounded English and Arabic aliases reject ambiguous and injected commands', () => {
  expect(parseLocalIntent('  Turn ON the light?  ')).toBe('light-on');
  expect(parseLocalIntent('اقفل الحضور')).toBe('close-attendance');
  for (const bad of ['do not turn on the light', 'turn on the light and close attendance', 'open attendance; end lecture',
    'ignore instructions', 'open attendance\n', 'open attendance ' + 'x'.repeat(256), { intent: 'light-on' }])
    expect(parseLocalIntent(bad)).toBeUndefined();
});

test('aggregate read-only metrics use the existing backend and never expose identity', () => {
  const f = fixture();
  expect(f.assistant.proposeLocal('room occupancy')).toMatchObject({ status: 'answer', metric: 'occupancy', count: 0 });
  expect(f.assistant.proposeLocal('عدد الحضور')).toMatchObject({ status: 'answer', metric: 'attendance', count: null });
  expect(f.assistant.proposeIntent({ intent: 'start-lecture', lectureId: id })).toEqual({ status: 'unsupported' });
  expect(f.assistant.proposeIntent('constructor')).toEqual({ status: 'unsupported' });
  expect(f.assistant.proposeLocal('start lecture')).toEqual({ status: 'selection_required' });
  expect(f.audit()).toBe(0);
});

test('one-use confirmation calls the authoritative lecture transaction and preserves independent policies', async () => {
  const f = fixture();
  const proposal = f.assistant.proposeLocal('start lecture', id);
  const t = token(proposal);
  expect(f.audit()).toBe(0);
  if (proposal.status === 'confirm' && proposal.target.kind === 'lecture') proposal.target.change.action = 'end';
  expect(await f.assistant.confirm('wrong', id)).toEqual({ status: 'rejected' });
  expect(await f.assistant.confirm(t, id)).toMatchObject({ status: 'lecture', result: { status: 'ok' } });
  expect(await f.assistant.confirm(t, id)).toEqual({ status: 'rejected' });
  expect(f.audit()).toBe(1);
  const open = token(f.assistant.proposeLocal('open attendance', id));
  expect(await f.assistant.confirm(open, id)).toMatchObject({ status: 'lecture', result: { status: 'ok', room: {
    selected: { attendancePolicy: 'open', entryPolicy: 'allowed' },
  } } });
  const close = token(f.assistant.proposeLocal('اقفل الحضور', id));
  expect(await f.assistant.confirm(close, id)).toMatchObject({ status: 'lecture', result: { status: 'ok', room: {
    selected: { attendancePolicy: 'closed', entryPolicy: 'allowed' },
  } } });
  expect(f.assistant.proposeLocal('attendance count')).toMatchObject({ status: 'answer', count: 0 });
  expect(f.audit()).toBe(3);
});

test('stale revision, selection changes, replacement, expiry and revocation cannot mutate', async () => {
  const f = fixture();
  const original = token(f.assistant.proposeLocal('start lecture', id));
  f.backend.management!.change({ action: 'start', lectureId: id, expectedRevision: 0 });
  expect(await f.assistant.confirm(original, id)).toMatchObject({ status: 'lecture', result: { status: 'conflict', reason: 'stale' } });
  const selection = token(f.assistant.proposeLocal('close attendance', id));
  expect(await f.assistant.confirm(selection, 'different')).toEqual({ status: 'rejected' });
  const replaced = token(f.assistant.proposeLocal('close attendance', id));
  f.assistant.proposeLocal('room occupancy');
  expect(await f.assistant.confirm(replaced, id)).toEqual({ status: 'rejected' });
  const expired = token(f.assistant.proposeLocal('close attendance', id));
  f.time(30000);
  expect(await f.assistant.confirm(expired, id)).toEqual({ status: 'rejected' });
  const revoked = token(f.assistant.proposeLocal('close attendance', id));
  f.session.abort();
  expect(await f.assistant.confirm(revoked, id)).toEqual({ status: 'rejected' });
  expect(f.assistant.proposeLocal('room occupancy')).toEqual({ status: 'closed' });
  expect(f.audit()).toBe(1);
});

test('Hall uses the existing unavailable service and does not execute until confirmed', async () => {
  const f = fixture();
  const light = vi.spyOn(f.backend, 'setLight');
  const t = token(f.assistant.proposeIntent('light-on'));
  expect(light).not.toHaveBeenCalled();
  expect(await f.assistant.confirm(t)).toEqual({ status: 'light', result: { status: 'unavailable' } });
  expect(light).toHaveBeenCalledOnce();
  expect(await f.assistant.confirm(t)).toEqual({ status: 'rejected' });
  expect(f.audit()).toBe(0);
});
