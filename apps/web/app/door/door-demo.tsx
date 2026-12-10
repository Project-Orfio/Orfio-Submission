'use client';

import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { doorCopy } from './door-copy';
import { demoDoorSource } from './door-demo-source';
import { DoorDisplay } from './door-display';
import { currentDoorOutcome, expireDoorFeedback, reconnectDoorFeedback } from './door-feedback';
import type { DoorFeedback } from './door-feedback';

export function DoorDemo() {
  const [feedback, setFeedback] = useState<DoorFeedback>(() => ({
    outcome: demoDoorSource.current(), expiresAtMs: null,
  }));
  const [connected, setConnected] = useState(true);
  const [clock, setClock] = useState(0);
  const outcome = connected ? currentDoorOutcome(feedback, clock) : { status: 'device_offline' } as const;

  useEffect(() => {
    if (!connected || feedback.expiresAtMs === null) return;
    const expiresAtMs = feedback.expiresAtMs;
    const timer = window.setTimeout(() => {
      const now = Math.max(expiresAtMs, performance.now());
      setClock(now);
      setFeedback((current) => current === feedback ? expireDoorFeedback(current, now) : current);
    }, Math.max(0, Math.ceil(expiresAtMs - performance.now())));
    return () => window.clearTimeout(timer);
  }, [connected, feedback]);

  function select(value: string) {
    const now = performance.now();
    const next = demoDoorSource.select(value);
    const timeless = next.status === 'ready' || next.status === 'device_offline' || next.status === 'system_error';
    const expiresAtMs = timeless ? null : now + (next.status === 'identity_pending' ? 6000 : 3000);
    setClock(now);
    setFeedback({ outcome: next, expiresAtMs });
  }

  function toggleConnection() {
    if (!connected) {
      const now = performance.now();
      setClock(now);
      setFeedback(reconnectDoorFeedback(feedback, now));
    }
    setConnected(!connected);
  }

  return (
    <DoorDisplay outcome={outcome} simulated>
      <aside className="door-demo" aria-labelledby="door-demo-title">
        <div>
          <h2 id="door-demo-title">{doorCopy.demoTitle}</h2>
          <p className="text-muted">{doorCopy.demoHelp}</p>
        </div>
        <div className="door-demo-control">
          <label htmlFor="door-demo-status">{doorCopy.demoControl}</label>
          <div className="door-select-wrap">
            <select id="door-demo-status" disabled={!connected} value={outcome.status} onChange={(event) => select(event.target.value)}>
              {demoDoorSource.statuses.map((status) => (
                <option key={status} value={status}>{doorCopy.statuses[status].title}</option>
              ))}
            </select>
            <ChevronDown size={18} aria-hidden="true" />
          </div>
        </div>
        <div className="door-demo-control">
          <p role="status" className="text-muted">{connected ? doorCopy.demoConnected : doorCopy.demoDisconnected}</p>
          <button className="door-demo-connection" type="button" onClick={toggleConnection}>
            {connected ? doorCopy.demoDisconnect : doorCopy.demoReconnect}
          </button>
        </div>
      </aside>
    </DoorDisplay>
  );
}
