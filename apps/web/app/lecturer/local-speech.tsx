'use client';

import { useEffect, useRef, useState } from 'react';

type LocalRecognition = {
  processLocally: boolean; lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((event: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: (() => void) | null; onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
};
type SpeechSource = { kind: 'pointer'; id: number } | { kind: 'key'; key: string } | { kind: 'toggle' };
type SpeechSession = { source: SpeechSource; recognition?: LocalRecognition;
  timer?: ReturnType<typeof setTimeout>; stopping?: boolean };
type RecognitionConstructor = {
  new(): LocalRecognition;
  available?(options: { langs: string[]; processLocally: true }): Promise<string>;
};
function constructorForLocalSpeech() {
  const browser = window as unknown as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}

export function LocalSpeech({ disabled, onListening, onTranscript }: {
  disabled: boolean; onListening: (active: boolean) => void; onTranscript: (text: string) => void;
}) {
  const [language, setLanguage] = useState('ar-EG');
  const [active, setActive] = useState<'hold' | 'toggle' | null>(null);
  const [status, setStatus] = useState('');
  const current = useRef<SpeechSession | null>(null);
  const callbacks = useRef({ onListening, onTranscript });
  useEffect(() => { callbacks.current = { onListening, onTranscript }; }, [onListening, onTranscript]);
  function finish(message: string, abort: boolean) {
    const session = current.current;
    if (!session) return;
    current.current = null;
    clearTimeout(session.timer);
    if (abort) {
      try { session.recognition?.abort(); } catch { /* already ended */ }
    }
    setActive(null); callbacks.current.onListening(false); setStatus(message);
  }
  const cancelRef = useRef(finish);
  useEffect(() => { cancelRef.current = finish; });
  useEffect(() => {
    const hidden = () => { if (document.hidden) cancelRef.current('Recording canceled.', true); };
    const blur = () => cancelRef.current('Recording canceled.', true);
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', blur);
    window.addEventListener('blur', blur);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', blur);
      window.removeEventListener('blur', blur);
      const session = current.current;
      current.current = null;
      clearTimeout(session?.timer);
      try { session?.recognition?.abort(); } catch { /* already ended */ }
    };
  }, []);
  useEffect(() => { if (disabled) cancelRef.current('Recording canceled.', true); }, [disabled]);

  async function begin(source: SpeechSource) {
    if (disabled || current.current || document.hidden) return;
    const Constructor = constructorForLocalSpeech();
    if (!window.isSecureContext || !Constructor?.available) {
      setStatus('On-device speech is unavailable here. Type your command.'); return;
    }
    const session: SpeechSession = { source };
    current.current = session;
    setActive(source.kind === 'toggle' ? 'toggle' : 'hold'); callbacks.current.onListening(true);
    setStatus('Checking on-device speech…');
    session.timer = setTimeout(() => finish('Speech timed out. Type your command.', true), 10_000);
    try {
      if (await Constructor.available({ langs: [language], processLocally: true }) !== 'available') {
        if (current.current === session) finish('Local language pack unavailable. Type your command.', true);
        return;
      }
      if (current.current !== session) return;
      const recognition = new Constructor();
      if (!('processLocally' in recognition)) { finish('Local-only speech is unsupported. Type your command.', true); return; }
      session.recognition = recognition;
      recognition.processLocally = true;
      if (recognition.processLocally !== true) { finish('Local-only speech is unsupported.', true); return; }
      recognition.lang = language;
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.onresult = event => {
        if (current.current !== session) return;
        const transcript = Array.from(event.results).filter(result => result.isFinal).map(result => result[0].transcript).join(' ').trim();
        if (!transcript || transcript.length > 256 || [...transcript].some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) {
          finish('No valid short command recognized. Type your command.', true); return;
        }
        callbacks.current.onTranscript(transcript);
        finish('Transcript ready. Review and edit before submitting.', true);
      };
      recognition.onerror = () => { if (current.current === session) finish('Local speech failed or permission was denied. Type your command.', true); };
      recognition.onend = () => { if (current.current === session) finish('No transcript received. Try typing.', false); };
      recognition.start();
      setStatus(source.kind === 'toggle' ? 'Listening on device… choose Stop to finish.' : 'Listening on device… release to stop.');
    } catch { if (current.current === session) finish('Local speech unavailable. Type your command.', true); }
  }
  function release() {
    const session = current.current;
    if (!session || session.stopping) return;
    if (!session.recognition) { finish('Recording canceled before starting.', true); return; }
    session.stopping = true;
    setStatus('Finishing local recognition…');
    try { session.recognition.stop(); } catch { finish('Local speech stopped. Type your command.', true); }
  }
  function ownsPointer(id: number) {
    const source = current.current?.source;
    return source?.kind === 'pointer' && source.id === id;
  }
  function isHoldKey(key: string) { return key === ' ' || key === 'Enter'; }
  return <div className="lecturer-card">
    <label htmlFor="assistant-speech-language">Local speech language</label>
    <select id="assistant-speech-language" value={language} disabled={disabled || active !== null}
      onChange={event => setLanguage(event.target.value)}>
      <option value="ar-EG">Arabic (Egypt)</option><option value="en-US">English (US)</option>
    </select>
    <div className="lecturer-actions">
      <button type="button" disabled={disabled || active === 'toggle'} aria-pressed={active === 'hold'}
        onPointerDown={event => {
          if (event.button !== 0 || current.current) return;
          event.preventDefault();
          try { event.currentTarget.setPointerCapture(event.pointerId); }
          catch { setStatus('Pointer capture is unavailable. Use Start local speech.'); return; }
          void begin({ kind: 'pointer', id: event.pointerId });
        }}
        onPointerUp={event => { if (ownsPointer(event.pointerId)) release(); }}
        onPointerCancel={event => { if (ownsPointer(event.pointerId)) finish('Recording canceled.', true); }}
        onLostPointerCapture={event => {
          if (ownsPointer(event.pointerId) && !current.current?.stopping) finish('Recording canceled.', true);
        }}
        onBlur={() => {
          if (current.current && current.current.source.kind !== 'toggle') finish('Recording canceled.', true);
        }}
        onKeyDown={event => {
          if (!isHoldKey(event.key)) return;
          event.preventDefault();
          if (!event.repeat) void begin({ kind: 'key', key: event.key });
        }}
        onKeyUp={event => {
          if (!isHoldKey(event.key)) return;
          event.preventDefault();
          const source = current.current?.source;
          if (source?.kind === 'key' && source.key === event.key) release();
        }}>
        {active === 'hold' ? 'Release to stop' : 'Hold to talk (local only)'}
      </button>
      <button type="button" disabled={disabled || active === 'hold'} aria-pressed={active === 'toggle'}
        onBlur={() => {
          if (current.current?.source.kind === 'toggle') finish('Recording canceled.', true);
        }}
        onClick={() => {
          if (current.current?.source.kind === 'toggle') release();
          else void begin({ kind: 'toggle' });
        }}>
        {active === 'toggle' ? 'Stop local speech' : 'Start local speech'}
      </button>
    </div>
    {active && <button type="button" onClick={() => finish('Recording canceled.', true)}>Cancel recording</button>}
    <p role="status" aria-live="polite">{status}</p>
  </div>;
}
