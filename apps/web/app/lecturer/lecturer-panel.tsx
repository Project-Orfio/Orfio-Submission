'use client';

import { useCallback, useEffect, useState, useRef } from 'react';
import type { FormEvent } from 'react';
import { DashboardHeader } from '../dashboard/dashboard-header';
import { DeviceStatus, LecturePanel, Overview } from '../dashboard/dashboard-view';
import { DemoAttendance } from './demo-attendance';
import { ManualAttendance } from './manual-attendance';
import { ProfessorAssistantPanel } from './professor-assistant';
import { LectureControls } from './lecture-controls';
import type { LectureControlAction } from './lecture-controls';
import { formatDateTime } from '../lib/format-date-time';
import { lecturerLecturesSchema, lecturerHallResultSchema, lecturerLectureConflictSchema, lecturerRoomSchema } from '@orfio/contracts';
import type { LecturerLecture, LecturerLight, LecturerRoom } from '@orfio/contracts';

const day = (date: Date) => date.toISOString().slice(0, 10);
const midnight = (value: string) => value + 'T00:00:00.000Z';
type Access = 'checking' | 'pair' | 'ready' | 'unavailable';
const conflictCopy = {
  stale: 'The lecture changed elsewhere. Review the latest state before trying again.',
  invalid_transition: 'That action is no longer available for this lecture.',
  outside_interval: 'The lecture is outside its scheduled interval.',
  active_conflict: 'Another active lecture conflicts with this action.',
};

export function LecturerPanel({ demo }: { demo: boolean }) {
  const [access, setAccess] = useState<Access>('checking');
  const [from, setFrom] = useState(() => day(new Date(Date.now() - 7 * 86_400_000)));
  const [to, setTo] = useState(() => day(new Date(Date.now() + 86_400_000)));
  const [lectures, setLectures] = useState<LecturerLecture[]>([]);
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [room, setRoom] = useState<LecturerRoom | null>(null);
  const [roomUnavailable, setRoomUnavailable] = useState(false);
  const [hall, setHall] = useState('');
  const [demoControls, setDemoControls] = useState(false);
  const [hallTarget, setHallTarget] = useState<LecturerLight['state']>();
  const operation = useRef<AbortController | null>(null);
  const roomRequest = useRef<AbortController | null>(null);
  const focusAfterChange = useRef(false);
  const pairingInput = useRef<HTMLInputElement>(null);
  const reportsHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!focusAfterChange.current || busy) return;
    focusAfterChange.current = false;
    if (access === 'pair') pairingInput.current?.focus();
    if (access === 'ready') reportsHeading.current?.focus();
  }, [access, busy]);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/lecturer/session', { cache: 'no-store', redirect: 'error',
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]) })
      .then((response) => { if (!controller.signal.aborted) setAccess(response.status === 204 ? 'ready' :
        response.status === 401 ? 'pair' : 'unavailable'); })
      .catch(() => { if (!controller.signal.aborted) setAccess('unavailable'); });
    return () => { controller.abort(); operation.current?.abort(); };
  }, []);

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setNotice('');
    try { await action(AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)])); }
    catch { if (!controller.signal.aborted) setNotice('Request could not be confirmed. Check the connection.'); }
    finally {
      if (operation.current === controller) {
        operation.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  }

  const expired = useCallback((response: Response) => {
    if (response.status !== 401) return false;
    focusAfterChange.current = true;
    setAccess('pair'); setLectures([]); setSelected('');
    setRoom(null);
    setHall('Session ended. Previous command result is not current light state.');
    setNotice('Session ended. Request a new pairing code.');
    return true;
  }, []);

  const readRoom = useCallback(async (id: string, signal: AbortSignal) => {
    const suffix = id ? '?' + new URLSearchParams({ lectureId: id }) : '';
    try {
      const response = await fetch('/lecturer/room' + suffix, { cache: 'no-store', redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
      signal.throwIfAborted();
      if (expired(response)) return;
      if (!response.ok) throw new Error('Room unavailable');
      const value = lecturerRoomSchema.parse(await response.json());
      signal.throwIfAborted();
      setRoom(value);
      setRoomUnavailable(false);
    } catch {
      if (!signal.aborted) {
        setRoom(null);
        setRoomUnavailable(true);
      }
    }
  }, [expired]);

  useEffect(() => {
    if (demo || access !== 'ready') return;
    const controller = new AbortController();
    roomRequest.current = controller;
    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) return readRoom(selected, controller.signal);
    });
    const interval = demoControls ? setInterval(() => {
      if (!operation.current) void readRoom(selected, controller.signal);
    }, 4000) : undefined;
    return () => { controller.abort(); clearInterval(interval); };
  }, [demo, access, selected, readRoom, demoControls]);

  function refreshRoom() {
    roomRequest.current?.abort();
    void run((signal) => readRoom(selected, signal));
  }

  function changeLecture(action: LectureControlAction) {
    if (!room?.selected || room.selected.id !== selected) return;
    const { id, revision } = room.selected;
    roomRequest.current?.abort();
    void run(async (signal) => {
      try {
        const response = await fetch('/lecturer/lecture', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error', signal,
          body: JSON.stringify({ ...action, lectureId: id, expectedRevision: revision }),
        });
        if (expired(response)) return;
        if (response.status === 409) {
          const { reason } = lecturerLectureConflictSchema.parse(await response.json());
          await readRoom(id, signal);
          setNotice(conflictCopy[reason]);
          return;
        }
        if (!response.ok) throw new Error('Lecture change not confirmed');
        setRoom(lecturerRoomSchema.parse(await response.json()));
        setRoomUnavailable(false);
        setNotice(action.action === 'start' ? 'Lecture started.' : action.action === 'end' ? 'Lecture ended.' : 'Policy saved.');
      } catch {
        setRoom(null);
        setRoomUnavailable(true);
        setNotice('Change could not be confirmed. Refresh the room before trying again.');
      }
    });
  }

  function pair(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const code = new FormData(form).get('code');
    form.reset();
    void run(async (signal) => {
      const response = await fetch('/lecturer/pair', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }), redirect: 'error', signal,
      });
      if (response.status === 204) {
        focusAfterChange.current = true;
        setAccess('ready');
      }
      else setNotice(response.status === 429 ? 'Too many attempts. Try again later.' :
        response.status === 409 ? 'A lecturer session is already active. Ask the local operator to revoke it.' :
        'Pairing rejected. Request a fresh code.');
    });
  }

  function changeRange(update: (value: string) => void, value: string) {
    update(value);
    setLectures([]);
    setSelected('');
    setNotice('');
  }

  function load(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async (signal) => {
      setLectures([]); setSelected('');
      const params = new URLSearchParams({ from: midnight(from), to: midnight(to) });
      const response = await fetch('/lecturer/lectures?' + params, { cache: 'no-store', redirect: 'error', signal });
      if (expired(response)) return;
      if (!response.ok) { setNotice(response.status === 422 ? 'Choose a shorter date range.' : 'Lectures unavailable.'); return; }
      const result = lecturerLecturesSchema.safeParse(await response.json());
      if (!result.success) throw new Error('Invalid response');
      setLectures(result.data.lectures);
      if (!result.data.lectures.length) setNotice('No lectures in this date range.');
    });
  }

  function download() {
    if (!selected) return;
    void run(async (signal) => {
      const response = await fetch('/lecturer/attendance.csv?' + new URLSearchParams({ lectureId: selected }),
        { cache: 'no-store', redirect: 'error', signal });
      if (expired(response)) return;
      if (!response.ok || !response.headers.get('content-type')?.startsWith('text/csv;')) {
        setNotice('Report unavailable. Select a lecture and check the export limits.'); return;
      }
      const blob = await response.blob();
      if (blob.size > 2 * 1024 * 1024) throw new Error('Oversized report');
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url; link.download = 'orfio-attendance.csv';
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice(demo ? 'Synthetic CSV downloaded.' : 'Attendance CSV downloaded.');
    });
  }

  function light(state: LecturerLight['state']) {
    void run(async (signal) => {
      setHall(demo ? 'Awaiting simulated result…' : 'Sending calibrated command…');
      try {
        const response = await fetch('/lecturer/hall/light', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ state }), redirect: 'error', signal,
        });
        if (expired(response)) return;
        const parsed = lecturerHallResultSchema.safeParse(await response.json());
        if (!parsed.success) throw new Error('Invalid command response');
        setHall(parsed.data.status === 'succeeded' ? 'Simulated ' + state.toUpperCase() + ' command succeeded.' :
          parsed.data.status === 'commanded_unverified' ? state.toUpperCase() + ' movement requested. Check the physical light.' :
          parsed.data.status === 'failed' ? 'Command failed.' :
          parsed.data.status === 'busy' ? 'Another command is pending.' :
          parsed.data.status === 'reconciliation_required' ? 'Local reconciliation required.' :
          parsed.data.status === 'unavailable' ? 'Hall unavailable. Save distinct ON and OFF positions in calibration.' :
          'Outcome unknown. No automatic retry.');
      } catch { setHall('Outcome unknown. No automatic retry.'); }
    });
  }

  function logout() {
    void run(async (signal) => {
      const response = await fetch('/lecturer/logout', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', redirect: 'error', signal,
      });
      if (response.status === 204 || response.status === 401) {
        focusAfterChange.current = true;
        setAccess('pair'); setLectures([]); setSelected(''); setHall('No simulated command sent.');
        setRoom(null);
      } else setNotice('Logout not confirmed. Ask the local operator to revoke access.');
    });
  }

  const activeId = room?.activeLectureId;
  const activeLecture = room?.snapshot.lecture;
  const selectedOutsideRange = room?.selected?.id === selected && !lectures.some((lecture) => lecture.id === selected)
    ? room.selected : null;

  return (
    <div className="dashboard">
      <a className="dashboard-skip" href="#lecturer-main">Skip to lecturer controls</a>
      <DashboardHeader>
        {access === 'ready' && <button className="dashboard-action" disabled={busy} onClick={logout}>Sign out</button>}
      </DashboardHeader>
      <main id="lecturer-main" className="lecturer dashboard-frame dashboard-main">
        <h1>Lecturer controls</h1>
        {demo && <p className="dashboard-notice" data-tone="warning">Synthetic records and simulated commands only.</p>}
        {access === 'checking' && <p role="status">Checking session…</p>}
        {access === 'unavailable' && <section className="lecturer-card"><h2>Local listener unavailable</h2>
          <p>Open the approved lecturer HTTPS address provided by the operator.</p></section>}
        {access === 'pair' && <section className="lecturer-card"><h2>Pair lecturer session</h2>
          <p>Request a single-use code from the local operator.</p>
          <form method="post" action="/lecturer/pair" onSubmit={pair} className="lecturer-form">
            <label htmlFor="lecturer-code">Pairing code</label>
            <input ref={pairingInput} id="lecturer-code" name="code" type="password" autoComplete="off" spellCheck={false}
              minLength={22} maxLength={22} required disabled={busy} />
            <button type="submit" disabled={busy}>Pair</button>
          </form></section>}
        {access === 'ready' && !demo && <>
          <div className="dashboard-heading">
            <div><h2>Room overview</h2>
              {room && <p><time dateTime={room.snapshot.asOf}>Checked {formatDateTime(room.snapshot.asOf, true)} (Cairo)</time></p>}
            </div>
            <button type="button" className="dashboard-action" disabled={busy} onClick={refreshRoom}>Refresh room</button>
          </div>
          {room ? <>
            <div className="lecturer-room">
              <LecturePanel lecture={room.snapshot.lecture} showPolicies />
              <Overview snapshot={room.snapshot} />
              <DeviceStatus telemetry={room.snapshot.deviceTelemetry} />
            </div>
            {activeId && activeId !== selected && <div>
              <button type="button" className="dashboard-action" disabled={busy} onClick={() => setSelected(activeId)}>
                Manage active lecture
              </button>
            </div>}
          </> : <p role="status">{roomUnavailable ? 'Room data unavailable. Refresh to try again.' : 'Loading room data…'}</p>}
        </>}
        {access === 'ready' && <div className="lecturer-grid">
          <section className="dashboard-panel lecturer-card"><h2 ref={reportsHeading} tabIndex={-1}>Attendance reports</h2>
            <p>{demo ? 'Choose one lecture. Only recorded attendance is exported.' :
              'Find a lecture to manage it or export its recorded attendance.'}</p>
            <form onSubmit={load} className="lecturer-form">
              <label htmlFor="lecturer-from">From date (UTC, inclusive)</label>
              <input type="date" id="lecturer-from" value={from}
                onChange={(e) => changeRange(setFrom, e.target.value)} required disabled={busy} />
              <label htmlFor="lecturer-to">To date (UTC, exclusive)</label>
              <input type="date" id="lecturer-to" value={to}
                onChange={(e) => changeRange(setTo, e.target.value)} required disabled={busy} />
              <button type="submit" disabled={busy}>Find lectures</button>
            </form>
            <label htmlFor="lecturer-select">Lecture</label>
            <select id="lecturer-select" value={selected} onChange={(e) => setSelected(e.target.value)}
              disabled={busy || (!lectures.length && !selected)}>
              <option value="">Select a lecture</option>
              {selectedOutsideRange && <option value={selected}>{selectedOutsideRange.courseCode} · {selectedOutsideRange.title}</option>}
              {!selectedOutsideRange && selected && activeId === selected && activeLecture?.state === 'active' &&
                !lectures.some((lecture) => lecture.id === selected) &&
                <option value={selected}>{activeLecture.courseCode} · {activeLecture.title}</option>}
              {lectures.map((lecture) => <option key={lecture.id} value={lecture.id}>
                {lecture.courseCode} · {lecture.title} · {lecture.startsAt.slice(0, 10)}
              </option>)}
            </select>
            <button disabled={busy || !selected} onClick={download}>Download CSV</button>
          </section>
          <div className="dashboard-stack">
          {!demo && <DemoAttendance onAvailable={setDemoControls} />}
          {!demo && room?.selected?.id === selected && <LectureControls room={room} busy={busy} change={changeLecture} />}
          {!demo && selected && <ManualAttendance key={JSON.stringify([selected, room?.selected?.revision])} lectureId={selected} busy={busy}
            enabled={room?.activeLectureId === selected && room.snapshot.lecture.state === 'active' && room.snapshot.lecture.attendancePolicy === 'open'}
            run={run} expired={expired} refresh={signal => readRoom(selected, signal)} />}
          {!demo && <ProfessorAssistantPanel key={selected} lectureId={selected} busy={busy}
            run={run} expired={expired} refresh={signal => readRoom(selected, signal)} />}
          {demo ? <section className="dashboard-panel lecturer-card"><h2>Hall light simulation</h2>
            <p>These commands exercise the software only; they do not change a real light.</p>
            <div className="lecturer-actions">
              <button disabled={busy} onClick={() => light('on')}>Simulate ON</button>
              <button disabled={busy} onClick={() => light('off')}>Simulate OFF</button>
            </div>
            <p role="status" aria-live="polite">{hall}</p>
          </section> : <section className="dashboard-panel lecturer-card"><h2>Hall light</h2>
            {demoControls ? <>
              <p><a href="http://127.0.0.1:3080/" target="_blank" rel="noopener noreferrer">Calibrate Hall servo</a></p>
              <p>Use saved switch positions with the mechanism clear. Check the actual light after every move.</p>
              <div className="lecturer-actions">
                <button disabled={busy} onClick={() => setHallTarget('on')}>Light ON</button>
                <button disabled={busy} onClick={() => setHallTarget('off')}>Light OFF</button>
              </div>
              {hallTarget && <div className="lecturer-actions">
                <button disabled={busy} onClick={() => { light(hallTarget); setHallTarget(undefined); }}>
                  Confirm {hallTarget.toUpperCase()} movement
                </button>
                <button onClick={() => setHallTarget(undefined)}>Cancel</button>
              </div>}
              <p role="status">{hall}</p>
            </> : <p>Hall control is unavailable in this session.</p>}
          </section>}
          </div>
        </div>}
        <p role="status" aria-live="polite">{notice}</p>
      </main>
    </div>
  );
}
