'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import { lecturerManualPassagesSchema, lecturerManualCorrectionSchema, lecturerManualResultSchema,
  lecturerManualConflictSchema } from '@orfio/contracts';

const copy = {
  lecture_unavailable: 'The selected lecture is not active with attendance open.',
  passage_ineligible: 'That passage is no longer eligible.',
  passage_used: 'That passage was already corrected. Refresh the list.',
  student_unavailable: 'No active student matches that university ID.',
  already_recorded: 'Attendance already exists for this student.',
} as const;

export function ManualAttendance({ lectureId, busy, enabled, run, expired, refresh }: {
  lectureId: string; busy: boolean; enabled: boolean;
  run: (action: (signal: AbortSignal) => Promise<void>) => Promise<void>;
  expired: (response: Response) => boolean;
  refresh: (signal: AbortSignal) => Promise<void>;
}) {
  const [passages, setPassages] = useState<{ passageId: string; receivedAt: string }[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [passageId, setPassageId] = useState('');
  const [universityId, setUniversityId] = useState('');
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [message, setMessage] = useState('');
  async function list(signal: AbortSignal) {
    setPassages([]); setTruncated(false); setPassageId(''); setConfirmed(false);
    setMessage('Checking eligible entries…');
    try {
      const response = await fetch('/lecturer/manual/passages?' + new URLSearchParams({ lectureId }),
        { cache: 'no-store', redirect: 'error', signal });
      if (expired(response)) return;
      if (!response.ok) throw new Error('Passages unavailable');
      const result = lecturerManualPassagesSchema.parse(await response.json());
      setPassages(result.passages); setTruncated(result.truncated);
      setMessage(result.passages.length ? '' : 'No eligible, distinguishable unidentified entries.');
    } catch { setMessage('Eligible entries unavailable. Check lecture policy and refresh.'); }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!enabled || !confirmed || busy) return;
    const input = lecturerManualCorrectionSchema.safeParse({ lectureId, passageId, universityId: universityId.trim(), reason: reason.trim() });
    if (!input.success) { setMessage('Select a passage and enter a valid ID and reason.'); return; }
    void run(async signal => {
      try {
        const response = await fetch('/lecturer/manual/correct', { method: 'POST', redirect: 'error', signal,
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input.data) });
        if (expired(response)) return;
        if (response.status === 409) {
          const result = lecturerManualConflictSchema.parse(await response.json());
          setMessage(copy[result.reason]); setPassageId(''); setConfirmed(false);
          if (result.reason === 'passage_used' || result.reason === 'passage_ineligible') {
            setPassages(previous => previous.filter(p => p.passageId !== passageId));
          }
          if (result.reason === 'lecture_unavailable') { setPassages([]); setTruncated(false); }
          return;
        }
        if (!response.ok) throw new Error('Correction unavailable');
        const result = lecturerManualResultSchema.parse(await response.json());
        setPassages(previous => previous.filter(p => p.passageId !== passageId));
        setPassageId(''); setUniversityId(''); setReason(''); setConfirmed(false);
        setMessage(result.replayed ? 'Correction was already saved.' : 'Manual attendance saved.');
        await refresh(signal);
      } catch { setMessage('Correction could not be confirmed. Retry the same details or refresh before making a different correction.'); }
    });
  }
  return <section className="dashboard-panel lecturer-card">
    <h2>Manual attendance</h2>
    <p>Associate a verified student with an existing eligible entry. Room occupancy does not change.</p>
    {!enabled && <p>Available for the active lecture while attendance is open.</p>}
    <button type="button" disabled={busy || !enabled} onClick={() => void run(list)}>Find unidentified entries</button>
    {truncated && <p>Showing the 100 most recent eligible entries.</p>}
    <form className="lecturer-form" onSubmit={submit}>
      <label htmlFor="manual-passage">Confirmed entry (UTC)</label>
      <select id="manual-passage" value={passageId} required disabled={busy || !enabled}
        onChange={e => { setPassageId(e.target.value); setConfirmed(false); }}>
        <option value="">Select entry</option>
        {passages.map(p => <option key={p.passageId} value={p.passageId}>
          {p.receivedAt.slice(0, 19).replace('T', ' ')}
        </option>)}
      </select>
      <label htmlFor="manual-student">University ID</label>
      <input id="manual-student" value={universityId} maxLength={128} required autoComplete="off" disabled={busy || !enabled}
        onChange={e => { setUniversityId(e.target.value); setConfirmed(false); }} />
      <label htmlFor="manual-reason">Correction reason</label>
      <input id="manual-reason" value={reason} maxLength={512} required disabled={busy || !enabled}
        onChange={e => { setReason(e.target.value); setConfirmed(false); }} />
      <label><input type="checkbox" checked={confirmed} disabled={busy || !enabled}
        onChange={e => setConfirmed(e.target.checked)} /> I verified this student and their physical entry.</label>
      <button type="submit" disabled={busy || !enabled || !passageId || !confirmed}>Confirm attendance</button>
    </form>
    <p role="status" aria-live="polite">{message}</p>
  </section>;
}
