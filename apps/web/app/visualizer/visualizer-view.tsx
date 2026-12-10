import type { DashboardSnapshot } from '@orfio/contracts';
import type { ReactNode } from 'react';
import { ArrowDownLeft, ArrowUpRight, RefreshCw } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { formatDateTime } from '../lib/format-date-time';
import type { ConnectionState } from '../lib/use-dashboard-snapshot';
import { HallSchematic } from './hall-schematic';

const connectionCopy = {
  loading: 'Loading server snapshot…',
  current: 'Server snapshot',
  offline: 'Local server unreachable',
  error: 'Server snapshot unavailable',
} satisfies Record<ConnectionState, string>;

function RoomReadings({ snapshot }: { snapshot: DashboardSnapshot | null }) {
  const lecture = snapshot?.lecture;
  const active = lecture?.state === 'active' ? lecture : null;
  const overCapacity = active && snapshot && snapshot.occupancy > active.capacity;
  const atCapacity = active && snapshot?.occupancy === active.capacity;
  const lectureLabel = active ? `${active.courseCode} · ${active.title}`
    : lecture?.state === 'ambiguous' ? 'Overlapping active lectures'
    : lecture ? 'No active lecture' : 'Lecture unavailable';
  return (
    <section className="viz-readings" aria-labelledby="viz-readings-title">
      <h2 id="viz-readings-title">Room readings</h2>
      <p className="viz-lecture">{lectureLabel}</p>
      <dl className="viz-counts">
        <div>
          <dt>People in room</dt>
          <dd className="viz-count viz-occupancy">{snapshot?.occupancy ?? '—'}</dd>
          <dd className="viz-count-description">Physical occupancy</dd>
        </div>
        <div>
          <dt>Attendance credited</dt>
          <dd className="viz-count viz-credit">{active?.creditedCount ?? '—'}</dd>
          <dd className="viz-count-description">{active ? 'For this lecture' : 'Credit unavailable'}</dd>
        </div>
      </dl>
      <dl className="viz-details">
        <div><dt>Lecture capacity</dt><dd>{active?.capacity ?? 'Unavailable'}</dd></div>
        {Boolean(overCapacity || atCapacity) && (
          <div><dt>Room load</dt><dd className="viz-warning">{overCapacity ? 'Over capacity' : 'At capacity'}</dd></div>
        )}
        <div><dt>Entry policy</dt><dd>{active ? active.entryPolicy === 'allowed' ? 'Allowed' : 'Blocked' : 'Unavailable'}</dd></div>
        <div><dt>Attendance policy</dt><dd>{active ? active.attendancePolicy === 'open' ? 'Open' : 'Closed' : 'Unavailable'}</dd></div>
      </dl>
    </section>
  );
}

function PassageLog({ passages }: { passages: DashboardSnapshot['recentPassages'] | undefined }) {
  return (
    <section className="viz-passages" aria-labelledby="viz-passage-title">
      <h2 id="viz-passage-title">Recent passages</h2>
      {!passages?.length ? <p>{passages ? 'No passages recorded.' : 'Passage history unavailable.'}</p> : (
        <ol role="list">
          {passages.map(({ direction, receivedAt }, index) => {
            const EntryIcon = direction === 'entry' ? ArrowDownLeft : ArrowUpRight;
            return (
              <li key={`${receivedAt}-${index}`}>
                <span><EntryIcon size={18} aria-hidden="true" />{direction === 'entry' ? 'Entry' : 'Exit'}</span>
                <time dateTime={receivedAt}>{formatDateTime(receivedAt, true)} Cairo</time>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

export function VisualizerView({ snapshot, connection, refreshing, onRefresh, showDemoLink, walkthrough, controls }: {
  snapshot: DashboardSnapshot | null;
  connection: ConnectionState;
  refreshing?: boolean;
  onRefresh?: () => void;
  showDemoLink?: boolean;
  walkthrough?: ReactNode;
  controls?: ReactNode;
}) {
  const demo = walkthrough !== undefined;
  const stale = Boolean(snapshot && !demo && connection !== 'current');

  return (
    <>
      <a className="viz-skip" href="#visualizer-main">Skip to visualizer</a>
      <header className="viz-header">
        <div className="viz-frame viz-header-inner">
          <Image className="viz-logo" src="/brand/orfio-horizontal-dark.svg" alt="Orfio" width={134} height={40} loading="eager" unoptimized />
          {demo && <Link className="viz-button" href="/visualizer">Server view</Link>}
          {showDemoLink && <Link className="viz-button" href="/visualizer/demo">Open simulated walkthrough</Link>}
        </div>
      </header>
      <main className="viz-frame viz-main" id="visualizer-main">
        <div className="viz-heading">
          <div>
            <h1>UR112 Visualizer</h1>
            <div className="viz-source">
              <span className="viz-status" data-tone={demo ? 'warning' : connection} role="status">
                {demo ? 'Simulated scenario' : connectionCopy[connection]}
                {stale && ' · Showing stale data'}
              </span>
              {snapshot && !demo && <time dateTime={snapshot.asOf}>As of {formatDateTime(snapshot.asOf, true)} Cairo</time>}
            </div>
          </div>
          {onRefresh && (
            <button type="button" className="viz-button" onClick={refreshing ? undefined : onRefresh} aria-disabled={refreshing}>
              <RefreshCw size={17} aria-hidden="true" />
              {refreshing ? 'Refreshing…' : connection === 'error' || connection === 'offline' ? 'Retry' : 'Refresh'}
            </button>
          )}
        </div>
        {controls}
        {walkthrough}
        <div className="viz-overview">
          <RoomReadings snapshot={snapshot} />
          <HallSchematic direction={snapshot?.recentPassages[0]?.direction} stale={stale} simulated={demo} />
          <PassageLog passages={snapshot?.recentPassages} />
        </div>
      </main>
    </>
  );
}
