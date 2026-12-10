'use client';

import { lecturerDemoStateSchema } from '@orfio/contracts';
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';

export function DemoAttendance({ onAvailable }: { onAvailable: (available: boolean) => void }) {
  const [state, setState] = useState<ReturnType<typeof lecturerDemoStateSchema.parse>>();
  const [displayName, setDisplayName] = useState('');
  const [universityId, setUniversityId] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const read = useCallback(async (signal: AbortSignal) => {
    const response = await fetch('/lecturer/demo/state', { cache: 'no-store', signal });
    if (response.status === 404) return;
    if (!response.ok) throw new Error('Attendance controls unavailable.');
    const next = lecturerDemoStateSchema.parse(await response.json());
    if (signal.aborted) return;
    setState(next);
    onAvailable(true);
  }, [onAvailable]);

  const waiting = state?.registration.status !== undefined && state.registration.status !== 'idle';
  useEffect(() => {
    if (busy) return;
    const controller = new AbortController();
    let timer: number;
    async function poll() {
      try { await read(AbortSignal.any([controller.signal, AbortSignal.timeout(2500)])); }
      catch { if (!controller.signal.aborted) setNotice('Could not check the reader.'); }
      if (waiting && !controller.signal.aborted) timer = window.setTimeout(poll, 750);
    }
    timer = window.setTimeout(poll, 0);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [waiting, read, busy]);

  async function act(action: string, fields = {}) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      const response = await fetch('/lecturer/demo/action', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...fields }), signal: AbortSignal.timeout(5000),
      });
      if (response.status === 409) {
        setNotice(action === 'save' ? 'The card or university ID already exists, or the capture expired.' : 'Registration is already active.');
        return;
      }
      if (!response.ok) throw new Error('Request failed');
      setState(lecturerDemoStateSchema.parse(await response.json()));
      if (action === 'save') {
        setDisplayName('');
        setUniversityId('');
        setNotice('Student registered. Tap again to record attendance.');
      } else if (action === 'mode') {
        setNotice('Attendance mode updated.');
      }
    } catch { setNotice('Could not confirm the request. Check the connection.'); }
    finally { setBusy(false); }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void act('save', { displayName, universityId });
  }

  if (!state) return null;
  const { registration, mode } = state;
  return <section className="dashboard-panel lecturer-card">
    <h2>RFID attendance</h2>
    <label htmlFor="demo-attendance-mode">Attendance mode</label>
    <select id="demo-attendance-mode" value={mode} disabled={busy}
      onChange={event => void act('mode', { mode: event.target.value })}>
      <option value="directional">Card tap and directional passage</option>
      <option value="rfid_only">RFID only</option>
    </select>
    <p>{mode === 'rfid_only'
      ? 'An eligible card tap records attendance during an open lecture. Occupancy is paused.'
      : 'An eligible card tap must be followed by a confirmed entry.'}</p>
    <h3>Register a student</h3>
    {registration.status === 'idle' && <div className="lecturer-actions">
      <button disabled={busy} onClick={() => void act('register')}>Register a card</button>
      <button disabled={busy} onClick={() => void act('identify')}>Scan to identify</button>
    </div>}
    {registration.status === 'waiting' && <p role="status">Tap the student’s card on the Gate reader. This scan will not award attendance.</p>}
    {registration.status === 'captured' && registration.kind === 'identify' && <p role="status">
      {registration.student ? <><strong>{registration.student.displayName}</strong> · {registration.student.universityId}</>
        : 'No active student is registered to this card.'}
    </p>}
    {registration.status === 'captured' && registration.kind !== 'identify' && <form className="lecturer-form" onSubmit={save}>
      <p>Captured card <strong>{registration.uid}</strong></p>
      <label htmlFor="student-display-name">Full name</label>
      <input id="student-display-name" required maxLength={120} value={displayName}
        onChange={event => setDisplayName(event.target.value)} />
      <label htmlFor="student-university-id">University ID</label>
      <input id="student-university-id" required pattern="[A-Za-z0-9_\-]{1,40}" maxLength={40} value={universityId}
        onChange={event => setUniversityId(event.target.value)} />
      <button disabled={busy} type="submit">Save student</button>
    </form>}
    {registration.status !== 'idle' && <button disabled={busy} onClick={() => void act('cancel')}>{registration.kind === 'identify' ? 'Close identification' : 'Cancel registration'}</button>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
