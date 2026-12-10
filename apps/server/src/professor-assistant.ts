import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { lecturerLectureChangeSchema, lecturerLectureIdSchema, lecturerLightSchema, lecturerRoomSchema,
  lecturerHallResultSchema, assistantIntentSchema } from '@orfio/contracts';
import type { LecturerLectureChange, LecturerHallResult, LecturerRoom } from '@orfio/contracts';
import type { LecturerBackend } from './lecturer-backend.js';

const aliases = {
  occupancy: ['how many people are in the room', 'room occupancy', 'عدد الموجودين', 'كام واحد في القاعة'],
  attendance: ['attendance count', 'how many students are present', 'عدد الحضور', 'كام طالب حضر'],
  'start-lecture': ['start lecture', 'start the lecture', 'ابدأ المحاضرة', 'ابدأ محاضرة'],
  'end-lecture': ['end lecture', 'end the lecture', 'انهي المحاضرة', 'انه المحاضرة'],
  'allow-entry': ['allow entry', 'open entry', 'اسمح بالدخول', 'افتح الدخول'],
  'block-entry': ['block entry', 'close entry', 'امنع الدخول', 'اقفل الدخول'],
  'open-attendance': ['open attendance', 'افتح الحضور', 'افتح تسجيل الحضور'],
  'close-attendance': ['close attendance', 'اقفل الحضور', 'اغلق تسجيل الحضور'],
  'light-on': ['turn on the light', 'light on', 'شغل النور', 'افتح النور'],
  'light-off': ['turn off the light', 'light off', 'اطفي النور', 'اقفل النور'],
} as const;

type Intent = keyof typeof aliases;
type Mutation = { kind: 'lecture'; change: LecturerLectureChange } |
  { kind: 'light'; state: 'on' | 'off' };
type Pending = { token: string; expires: number; action: Mutation; selection: string | undefined };
const confirmationMs = 30_000;

// Exact aliases, not substring matching. No instructions, arguments, IDs or
// chained utterances are extracted from free-form text.
export function parseLocalIntent(value: unknown): Intent | undefined {
  if (typeof value !== 'string' || value.length > 256 ||
      [...value].some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) return;
  const text = value.normalize('NFC').toLowerCase().trim().replace(/ +/g, ' ')
    .replace(/[.!?؟]$/, '').trim();
  for (const [intent, phrases] of Object.entries(aliases))
    if ((phrases as readonly string[]).includes(text)) return intent as Intent;
}

type Proposal =
  { status: 'unsupported' | 'unavailable' | 'closed' | 'selection_required' } |
  { status: 'answer'; metric: 'occupancy'; count: number; asOf: string } |
  { status: 'answer'; metric: 'attendance'; count: number | null; asOf: string } |
  { status: 'confirm'; token: string; intent: Intent; target: Mutation; courseCode?: string; title?: string };
type Execution = { status: 'rejected' | 'unavailable' } |
  { status: 'lecture'; result: ReturnType<NonNullable<LecturerBackend['management']>['change']> } |
  { status: 'light'; result: LecturerHallResult };

/** One instance per authorized lecturer session; not a public route.
 * The caller supplies trusted UI selection and session lifetime, never model IDs.
 * Future transport must bind this instance to the paired session and share the
 * existing Hall request admission/deadline guard. No provider or GPIO access.
 */
export class ProfessorAssistant {
  private pending?: Pending;
  private executing = false;
  constructor(private readonly backend: LecturerBackend, private readonly session: AbortSignal,
    private readonly now = () => performance.now()) {}

  proposeLocal(text: unknown, selected?: string): Proposal {
    return this.proposeIntent(parseLocalIntent(text), selected);
  }

  // Provider-neutral boundary: only one exact whitelisted intent name is accepted.
  // Cloud output is still only a proposal, not a command or trusted authority.
  proposeIntent(input: unknown, selected?: string): Proposal {
    this.pending = undefined;
    if (this.session.aborted) return { status: 'closed' };
    if (this.executing) return { status: 'unavailable' };
    const parsed = assistantIntentSchema.safeParse(input);
    if (!parsed.success) return { status: 'unsupported' };
    const intent = parsed.data;
    try {
      if (intent === 'occupancy' || intent === 'attendance') {
        const room = this.read();
        if (!room) return { status: 'unavailable' };
        const { snapshot } = room;
        if (intent === 'occupancy') return { status: 'answer', metric: intent, count: snapshot.occupancy, asOf: snapshot.asOf };
        return { status: 'answer', metric: intent,
          count: snapshot.lecture.state === 'active' ? snapshot.lecture.creditedCount : null, asOf: snapshot.asOf };
      }
      let action: Mutation;
      let label: { courseCode?: string; title?: string } = {};
      if (intent === 'light-on' || intent === 'light-off') {
        action = { kind: 'light', ...lecturerLightSchema.parse({ state: intent === 'light-on' ? 'on' : 'off' }) };
      } else {
        const id = lecturerLectureIdSchema.safeParse(selected);
        if (!id.success) return { status: 'selection_required' };
        const room = this.read(id.data);
        if (!room?.selected || room.selected.id !== id.data) return { status: 'unavailable' };
        const selection = { lectureId: id.data, expectedRevision: room.selected.revision };
        const change = intent === 'start-lecture' ? { action: 'start' } :
          intent === 'end-lecture' ? { action: 'end' } :
          intent === 'allow-entry' ? { action: 'entry', value: 'allowed' } :
          intent === 'block-entry' ? { action: 'entry', value: 'blocked' } :
          intent === 'open-attendance' ? { action: 'attendance', value: 'open' } :
          { action: 'attendance', value: 'closed' };
        action = { kind: 'lecture', change: lecturerLectureChangeSchema.parse({ ...selection, ...change }) };
        label = { courseCode: room.selected.courseCode, title: room.selected.title };
      }
      const now = this.now();
      if (!Number.isFinite(now) || now < 0 || this.session.aborted) return { status: 'unavailable' };
      const token = randomUUID();
      this.pending = { token, expires: now + confirmationMs, action, selection: selected };
      // Never expose a mutable reference to the server-owned confirmed action.
      return { status: 'confirm', token, intent, target: structuredClone(action), ...label };
    } catch { return { status: 'unavailable' }; }
  }

  cancel(): void { this.pending = undefined; }

  async confirm(token: unknown, selected?: string,
    runLight = (state: 'on' | 'off') => this.backend.setLight(state, this.session)): Promise<Execution> {
    const pending = this.pending;
    if (!pending || token !== pending.token) return { status: 'rejected' };
    this.pending = undefined;
    const now = this.now();
    if (this.session.aborted || this.executing || !Number.isFinite(now) ||
        now < pending.expires - confirmationMs || now >= pending.expires ||
        selected !== pending.selection) return { status: 'rejected' };
    this.executing = true;
    try {
      if (pending.action.kind === 'lecture') {
        const management = this.backend.management;
        if (!management) return { status: 'unavailable' };
        const result = management.change(lecturerLectureChangeSchema.parse(pending.action.change));
        return { status: 'lecture', result };
      }
      const result = await runLight(lecturerLightSchema.parse({ state: pending.action.state }).state);
      return { status: 'light', result: lecturerHallResultSchema.parse(result) };
    } catch { return { status: 'unavailable' }; }
    finally { this.executing = false; }
  }

  private read(id?: string): LecturerRoom | undefined {
    const result = this.backend.management?.read(id);
    return result ? lecturerRoomSchema.parse(result) : undefined;
  }
}
