import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import type { LecturerLecture } from '@orfio/contracts';
import type { LecturerBackend } from './lecturer-backend.js';

/** Deliberate fixture, no SQLite, MQTT, GPIO or physical readiness access. */
export function createLecturerDemoBackend(today = new Date()): LecturerBackend {
  const day = today.toISOString().slice(0, 10);
  const lecture: LecturerLecture = {
    id: 'demo-lecture', courseCode: 'UR112-DEMO', title: 'Synthetic lecture',
    startsAt: day + 'T09:00:00.000Z', endsAt: day + 'T10:00:00.000Z', status: 'ended',
  };
  let active = false;
  return {
    list({ from, to }) {
      return { status: 'ok', lectures: lecture.startsAt >= from && lecture.startsAt < to ? [lecture] : [] };
    },
    exportCsv(id) {
      if (id !== lecture.id) return { status: 'missing' };
      // Fixed synthetic fixture, not a second report serializer.
      return { status: 'ok', csv: '\uFEFFuniversity_id,student_name,method,credited,check_in_at_utc\r\n' +
        '"DEMO-0001","طالب تجريبي","rfid","yes","' + day + 'T09:05:00.000Z"\r\n' };
    },
    async setLight(_state, signal) {
      if (active) return { status: 'busy' };
      if (signal.aborted) return { status: 'unknown', reason: 'closed' };
      active = true;
      const commandId = randomUUID();
      try {
        await setTimeout(350, undefined, { signal });
        return { status: 'succeeded', commandId };
      } catch {
        return { status: 'unknown', commandId, reason: 'closed' };
      } finally { active = false; }
    },
  };
}
