'use client';

import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { DoorOutcome } from '@orfio/contracts';
import { DoorDisplay } from './door-display';
import { doorCopy } from './door-copy';
import { readDoorFrame } from './door-stream';
import type { FrameName, GateLink } from './door-stream';
import { ownDoorStream } from './door-stream-owner';

type Link = 'unavailable' | 'pair' | 'connected' | 'reconnecting' | 'waiting' | 'unsupported';
const offline = { status: 'device_offline' } as const;

export function DoorLive() {
  const [outcome, setOutcome] = useState<DoorOutcome>(offline);
  const [link, setLink] = useState<Link>('unavailable');
  const [gateLink, setGateLink] = useState<GateLink>();
  const [generation, setGeneration] = useState(0);
  const [pairing, setPairing] = useState(false);
  const [privateWelcome, setPrivateWelcome] = useState(false);
  const [sound, setSound] = useState(false);
  const soundEnabled = useRef(false);
  const [pairError, setPairError] = useState('');

  useEffect(() => {
    const lifetime = new AbortController();
    let source: EventSource | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    let delay = 1000;
    let attempt: AbortController | undefined;
    let ownership: AbortController | undefined;
    let ownsStream = false;

    function clearConnection() {
      attempt?.abort();
      source?.close();
      source = undefined;
      clearTimeout(watchdog);
      clearTimeout(expiry);
      clearTimeout(retry);
    }

    function reconnect() {
      clearConnection();
      setGateLink(undefined);
      if (lifetime.signal.aborted || !ownsStream) return;
      setOutcome(offline);
      setLink('reconnecting');
      retry = setTimeout(() => void connect(), Math.min(15_000, delay + Math.random() * delay / 4));
      delay = Math.min(15_000, delay * 2);
    }

    async function connect() {
      if (lifetime.signal.aborted || !ownsStream) return;
      const current = new AbortController();
      attempt = current;
      try {
        const response = await fetch('/door/session', {
          cache: 'no-store', redirect: 'error',
          signal: AbortSignal.any([current.signal, AbortSignal.timeout(5000)]),
        });
        if (current.signal.aborted) return;
        if (response.status === 401) { setLink('pair'); return; }
        if (response.status === 404) { setLink('unavailable'); return; }
        if (response.status !== 204) { reconnect(); return; }
        setPrivateWelcome(response.headers.get('X-Orfio-Private-Welcome') === '1');
      } catch {
        if (!current.signal.aborted) reconnect();
        return;
      }

      const started = performance.now();
      const stream = new EventSource('/door/events');
      source = stream;
      watchdog = setTimeout(reconnect, 5000);
      stream.onerror = () => { if (source === stream) reconnect(); };
      let seq = 0;
      let upperTime = 0;
      let previous = started;
      let deadline: number | null = null;

      for (const name of ['snapshot', 'feedback', 'heartbeat'] as const satisfies readonly FrameName[]) {
        stream.addEventListener(name, (event: MessageEvent<string>) => {
          if (source !== stream) return;
          const frame = readDoorFrame(name, event.data, seq);
          if (!frame) { reconnect(); return; }
          const now = performance.now();
          upperTime = seq === 0 ? frame.sentAtMs + now - started
            : Math.max(frame.sentAtMs, upperTime + now - previous);
          previous = now;
          seq++;
          delay = 1000;
          clearTimeout(watchdog);
          watchdog = setTimeout(reconnect, 25_000);
          setLink('connected');
          setGateLink(frame.gateLink);
          const value = frame.feedback;
          if (value) {
            deadline = value.expiresAtMs;
            if (deadline === null || deadline > upperTime) {
              setOutcome(value.outcome);
              if (name === 'feedback' && value.outcome.welcome && soundEnabled.current) {
                const voice = speechSynthesis.getVoices().find(item => item.localService && /^en(?:-|$)/i.test(item.lang));
                if (voice) {
                  const utterance = new SpeechSynthesisUtterance(`Welcome, ${value.outcome.welcome}`);
                  utterance.voice = voice;
                  speechSynthesis.cancel();
                  speechSynthesis.speak(utterance);
                }
              }
            }
          }
          clearTimeout(expiry);
          if (deadline === null) return;
          const remaining = deadline - upperTime;
          if (remaining > 0) {
            expiry = setTimeout(() => setOutcome({ status: 'ready' }), Math.ceil(remaining));
          } else {
            setOutcome({ status: 'ready' });
          }
        });
      }
    }

    function releaseOwnership() {
      ownsStream = false;
      ownership?.abort();
      ownership = undefined;
      clearConnection();
    }

    function visible() {
      if (document.visibilityState !== 'visible') {
        releaseOwnership();
        setGateLink(undefined);
        setOutcome(offline);
        setLink('waiting');
        return;
      }
      if (ownership || lifetime.signal.aborted) return;
      if (!navigator.locks) {
        setOutcome(offline);
        setLink('unsupported');
        return;
      }
      const current = new AbortController();
      ownership = current;
      setLink('waiting');
      void ownDoorStream(navigator.locks, current.signal, () => {
        if (ownership !== current || lifetime.signal.aborted) return;
        ownsStream = true;
        setOutcome(offline);
        setLink('reconnecting');
        void connect();
      }).catch(() => {
        if (ownership !== current || current.signal.aborted) return;
        releaseOwnership();
        setOutcome(offline);
        setLink('unsupported');
      });
    }
    document.addEventListener('visibilitychange', visible);
    visible();
    return () => {
      lifetime.abort();
      document.removeEventListener('visibilitychange', visible);
      if (soundEnabled.current) window.speechSynthesis?.cancel();
      releaseOwnership();
    };
  }, [generation]);

  async function pair(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pairing) return;
    const form = event.currentTarget;
    const code = new FormData(form).get('code');
    setPairing(true);
    setPairError('');
    try {
      const response = await fetch('/door/pair', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error',
        body: JSON.stringify({ code }), signal: AbortSignal.timeout(5000),
      });
      if (response.status !== 204) {
        setPairError(response.status === 429 ? doorCopy.pairLimited : doorCopy.pairRejected);
        return;
      }
      setLink('reconnecting');
      setGeneration((value) => value + 1);
    } catch {
      setPairError(doorCopy.pairNetworkError);
    } finally {
      setPairing(false);
    }
  }

  return (
    <DoorDisplay outcome={outcome.status === 'ready' && gateLink && gateLink !== 'online' ? offline : outcome}>
      {privateWelcome && link === 'connected' && 'speechSynthesis' in window &&
        <button type="button" className="door-demo-connection" aria-pressed={sound} onClick={() => {
          soundEnabled.current = !soundEnabled.current;
          setSound(soundEnabled.current);
          if (!soundEnabled.current) speechSynthesis.cancel();
          else speechSynthesis.getVoices();
        }}>{sound ? 'Disable sound' : 'Enable sound'}</button>}
      {link === 'connected' && gateLink && <p className="door-link text-muted" role="status">{doorCopy.gateLink[gateLink]}</p>}
      {link === 'pair' ? (
        <form className="door-demo door-pair" onSubmit={pair}>
          <div>
            <h2>{doorCopy.pairTitle}</h2>
            <p className="text-muted">{doorCopy.pairHelp}</p>
          </div>
          <div className="door-demo-control">
            <label htmlFor="door-pair-code">{doorCopy.pairCode}</label>
            <input id="door-pair-code" name="code" type="password" autoComplete="off"
              spellCheck={false} minLength={22} maxLength={22} pattern="[A-Za-z0-9_\\-]{22}" required />
            <button className="door-demo-connection" type="submit" disabled={pairing}>
              {pairing ? doorCopy.pairWorking : doorCopy.pairAction}
            </button>
            <p role="alert">{pairError}</p>
          </div>
        </form>
      ) : link !== 'unavailable' && (
        <p className="door-link text-muted" role="status">
          {link === 'connected' ? doorCopy.liveConnected : link === 'waiting' ? doorCopy.liveWaiting :
            link === 'unsupported' ? doorCopy.liveUnsupported : doorCopy.liveReconnecting}
        </p>
      )}
    </DoorDisplay>
  );
}
