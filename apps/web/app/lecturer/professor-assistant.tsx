'use client';

import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { assistantProposalSchema, assistantExecutionSchema } from '@orfio/contracts';
import type { AssistantProposal } from '@orfio/contracts';
import { LocalSpeech } from './local-speech';
import { formatDateTime } from '../lib/format-date-time';

const intentLabels = {
  occupancy: 'Read room occupancy', attendance: 'Read credited attendance',
  'start-lecture': 'Start lecture', 'end-lecture': 'End lecture',
  'allow-entry': 'Allow entry', 'block-entry': 'Block entry',
  'open-attendance': 'Open attendance credit', 'close-attendance': 'Close attendance credit',
  'light-on': 'Request light ON', 'light-off': 'Request light OFF',
} as const;

export function ProfessorAssistantPanel({ lectureId, busy, run, expired, refresh }: {
  lectureId: string; busy: boolean;
  run: (action: (signal: AbortSignal) => Promise<void>) => Promise<void>;
  expired: (response: Response) => boolean;
  refresh: (signal: AbortSignal) => Promise<void>;
}) {
  const [text, setText] = useState('');
  const [proposal, setProposal] = useState<Extract<AssistantProposal, { status: 'confirm' }> | null>(null);
  const [message, setMessage] = useState('');
  const [consent, setConsent] = useState(false);
  const [listening, setListening] = useState(false);
  const [checking, setChecking] = useState(false);
  const interpretation = useRef<AbortController | null>(null);
  async function post(body: object, signal: AbortSignal) {
    return fetch('/lecturer/assistant', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), redirect: 'error', signal });
  }
  const selection = lectureId ? { lectureId } : {};
  function propose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || listening || !text.trim()) return;
    setProposal(null); setMessage('');
    setConsent(false);
    void run(async signal => {
      const request = new AbortController();
      interpretation.current = request;
      setChecking(true);
      const requestSignal = AbortSignal.any([signal, request.signal]);
      try {
        const response = await post({ action: 'propose', text, ...(consent ? { cloudConsent: true } : {}), ...selection }, requestSignal);
        requestSignal.throwIfAborted();
        if (expired(response)) return;
        if (!response.ok) { setMessage('Assistant unavailable. Use manual controls.'); return; }
        const result = assistantProposalSchema.parse(await response.json());
        requestSignal.throwIfAborted();
        if (result.status === 'confirm') { setProposal(result); return; }
        if (result.status === 'answer') {
          const label = result.metric === 'occupancy' ? 'People in room' : 'Credited attendance';
          setMessage(result.count === null ? 'No single active lecture.' :
            label + ': ' + result.count + ' · checked ' + formatDateTime(result.asOf, true) + ' (Cairo).');
        } else setMessage(result.status === 'selection_required' ? 'Select a lecture first.' :
          result.status === 'unsupported' ? 'Command not recognized. Try an example below or use manual controls.' :
          'Assistant unavailable. Use manual controls.');
      } catch {
        if (!request.signal.aborted) setMessage('Assistant unavailable. Use manual controls.');
      } finally {
        interpretation.current = null;
        setChecking(false);
      }
    });
  }
  function confirm() {
    if (!proposal || busy) return;
    const token = proposal.token;
    setProposal(null);
    void run(async signal => {
      try {
        const response = await post({ action: 'confirm', token, ...selection }, signal);
        if (expired(response)) return;
        if (!response.ok) throw new Error('Not confirmed');
        const result = assistantExecutionSchema.parse(await response.json());
        if (result.status === 'lecture') {
          setMessage(result.result.status === 'ok' ? 'Lecture request confirmed.' : 'Lecture request rejected. Review current lecture.');
          await refresh(signal);
        } else if (result.status === 'light') {
          const status = result.result.status;
          setMessage(status === 'unavailable' ? 'Hall control unavailable. No physical control enabled.' :
            status === 'commanded_unverified' ? 'Movement requested. Check the physical light.' :
            status === 'succeeded' ? 'Command completed. Physical light state is not verified.' :
            status === 'failed' ? 'Command failed.' : status === 'busy' ? 'Another command is pending.' :
            status === 'reconciliation_required' ? 'Local reconciliation required.' : 'Outcome unknown. Do not retry automatically.');
        } else setMessage('Request not executed. Create a new proposal.');
      } catch { setMessage('Outcome not confirmed. Check current state before trying again.'); }
    });
  }
  function cancel() {
    setProposal(null);
    void run(async signal => {
      const response = await post({ action: 'cancel' }, signal);
      if (expired(response)) return;
      setMessage(response.status === 204 ? 'Proposal canceled.' : 'Cancellation not confirmed. Do not reuse the proposal.');
    });
  }
  return <section className="dashboard-panel lecturer-card" aria-labelledby="assistant-heading">
    <h2 id="assistant-heading">Professor assistant</h2>
    <p>Local commands work without internet. Changes require confirmation; manual controls remain available.</p>
    <form className="lecturer-form" onSubmit={propose}>
      <label htmlFor="assistant-command">Command in English or Arabic</label>
      <input id="assistant-command" value={text} onChange={e => { setText(e.target.value); setProposal(null); setConsent(false); }}
        dir="auto" maxLength={256} required autoComplete="off" disabled={busy} aria-describedby="assistant-examples"/>
      <p id="assistant-examples">Examples: Room occupancy · Attendance count · Start lecture · <span lang="ar" dir="rtl">اقفل الحضور</span></p>
      <LocalSpeech disabled={busy} onListening={setListening} onTranscript={value => {
        setText(value); setProposal(null); setConsent(false);
      }} />
      <label><input type="checkbox" checked={consent} disabled={busy || listening}
        onChange={e => setConsent(e.target.checked)} /> Allow Google Gemini to interpret this command if local matching fails.</label>
      <p>Optional: only send generic command text. Do not include names, student IDs or other private information. Free-tier requests may be used to improve Google&apos;s products. No audio is sent.</p>
      <button type="submit" disabled={busy || listening || !text.trim()}>Review command</button>
      {checking && <button type="button" onClick={() => {
        interpretation.current?.abort();
        setMessage('Interpretation canceled.');
      }}>Cancel interpretation</button>}
    </form>
    {proposal && <div className="lecturer-card" aria-label="Confirm proposed action">
      <p><strong>{intentLabels[proposal.intent]}</strong></p>
      {proposal.title && <p>{proposal.courseCode} · {proposal.title}</p>}
      {proposal.target.kind === 'light' && <p>Physical Hall output is disabled.</p>}
      <p>Confirm within 30 seconds. This does not override lecture policies.</p>
      <div className="lecturer-actions">
        <button type="button" disabled={busy || listening} onClick={confirm}>Confirm action</button>
        <button type="button" disabled={busy} onClick={cancel}>Cancel</button>
      </div>
    </div>}
    <p role="status" aria-live="polite">{message}</p>
  </section>;
}
