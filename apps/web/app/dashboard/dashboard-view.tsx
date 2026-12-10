import type { ReactNode } from 'react';
import type { DashboardSnapshot } from '@orfio/contracts';
import { ArrowDownLeft, ArrowUpRight, CalendarDays, ClipboardCheck, Radio, RefreshCw, Shield, Users } from 'lucide-react';
import Link from 'next/link';
import { DashboardHeader } from './dashboard-header';
import type { ConnectionState } from '../lib/use-dashboard-snapshot';
import { formatDateTime, formatSchedule, formatTime } from '../lib/format-date-time';

const connectionCopy = {
  loading: { label: 'Connecting', detail: 'Loading lecture and room data…', tone: 'neutral' },
  current: { label: 'Server connected', detail: '', tone: 'success' },
  offline: { label: 'Server unreachable', detail: 'Check the local server connection and try again.', tone: 'offline' },
  error: { label: 'Dashboard data unavailable', detail: 'The server could not provide a valid snapshot. Try again.', tone: 'danger' },
} as const;

function Status({ children, tone }: { children: ReactNode; tone: string }) {
  return <span className="dashboard-status" data-tone={tone}>{children}</span>;
}

export function LecturePanel({ lecture, showPolicies = false }: { lecture: DashboardSnapshot['lecture']; showPolicies?: boolean }) {
  return (
    <section className="dashboard-panel dashboard-lecture" aria-labelledby="dashboard-lecture-title">
      <div className="dashboard-section-title"><CalendarDays aria-hidden="true" /><h2 id="dashboard-lecture-title">Current lecture</h2></div>
      {lecture.state === 'active' ? (
        <>
          <div className="dashboard-lecture-heading"><h3>{lecture.title}</h3><Status tone="success">Active</Status></div>
          <p>{lecture.courseCode} <span aria-hidden="true">·</span> {formatSchedule(lecture.startsAt, lecture.endsAt)}</p>
          {showPolicies && <PolicyDetails lecture={lecture} />}
        </>
      ) : lecture.state === 'none' ? (
        <>
          <h3>No active lecture</h3>
          {lecture.next ? (
            <p>Next scheduled lecture <strong>{lecture.next.courseCode} · {lecture.next.title}</strong><br />
              {formatSchedule(lecture.next.startsAt, lecture.next.endsAt)}</p>
          ) : <p>No upcoming lecture is scheduled.</p>}
        </>
      ) : (
        <>
          <h3>Overlapping active lectures</h3>
          <p>The schedule has more than one active lecture. Lecture-specific details are unavailable until the conflict is resolved.</p>
        </>
      )}
    </section>
  );
}

export function Overview({ snapshot }: { snapshot: DashboardSnapshot }) {
  const active = snapshot.lecture.state === 'active' ? snapshot.lecture : null;
  const atCapacity = active && snapshot.occupancy >= active.capacity;

  return (
    <section className="dashboard-panel dashboard-overview" aria-label="Lecture and room totals">
      <div className="dashboard-metric">
        <div className="dashboard-section-title"><Users aria-hidden="true" /><h2>Room occupancy</h2></div>
        <p className="dashboard-metric-value">{snapshot.occupancy}{active && <span> / {active.capacity}</span>}</p>
        <p>{active ? 'People in the room · Lecture capacity' : 'People in the room · Capacity unavailable'}</p>
        {atCapacity && <Status tone="warning">{snapshot.occupancy > active.capacity ? 'Over capacity' : 'At capacity'}</Status>}
      </div>
      <div className="dashboard-metric">
        <div className="dashboard-section-title"><ClipboardCheck aria-hidden="true" /><h2>Credited attendance</h2></div>
        {active ? <><p className="dashboard-metric-value">{active.creditedCount}</p><p>Students credited for this lecture</p></> : <p>Available when exactly one lecture is active.</p>}
      </div>
    </section>
  );
}

function PolicyDetails({ lecture }: { lecture: DashboardSnapshot['lecture'] }) {
  const active = lecture.state === 'active' ? lecture : null;
  const entryAllowed = active?.entryPolicy === 'allowed';
  const attendanceOpen = active?.attendancePolicy === 'open';

  return (
    <dl className="dashboard-facts">
      <div><dt>Entry permission</dt><dd><Status tone={!active ? 'offline' : entryAllowed ? 'success' : 'danger'}>{!active ? 'Unavailable' : entryAllowed ? 'Allowed' : 'Blocked'}</Status></dd></div>
      <div><dt>Attendance credit</dt><dd><Status tone={!active ? 'offline' : attendanceOpen ? 'success' : 'warning'}>{!active ? 'Unavailable' : attendanceOpen ? 'Open' : 'Closed'}</Status></dd></div>
    </dl>
  );
}

const healthCopy = {
  online: { label: 'Heartbeat received', tone: 'success' },
  stale: { label: 'Heartbeat overdue', tone: 'warning' },
  offline: { label: 'Disconnect reported', tone: 'offline' },
  unknown: { label: 'Not confirmed', tone: 'neutral' },
} as const;

export function DeviceStatus({ telemetry, stale = false }: {
  telemetry: DashboardSnapshot['deviceTelemetry']; stale?: boolean;
}) {
  return (
    <section className="dashboard-panel" aria-labelledby="dashboard-devices-title">
      <div className="dashboard-section-title"><Radio aria-hidden="true" /><h2 id="dashboard-devices-title">Device status</h2></div>
      <dl className="dashboard-facts">
        {telemetry === 'unavailable' || stale ?
          <div><dt>Device telemetry</dt><dd><Status tone="neutral">{stale ? 'Snapshot stale' : 'Unavailable'}</Status></dd></div> :
          (['gate', 'hall'] as const).map(role => {
            const status = healthCopy[telemetry[role]];
            return <div key={role}><dt>{role === 'gate' ? 'Gate link' : 'Hall link'}</dt>
              <dd><Status tone={status.tone}>{status.label}</Status></dd></div>;
          })}
      </dl>
      <p>At last server check. Link status does not confirm sensor function or actuator state.</p>
    </section>
  );
}

function RoomStatus({ snapshot, stale }: { snapshot: DashboardSnapshot; stale: boolean }) {
  return (
    <>
      <section className="dashboard-panel" aria-labelledby="dashboard-policies-title">
        <div className="dashboard-section-title"><Shield aria-hidden="true" /><h2 id="dashboard-policies-title">Lecture policies</h2></div>
        <PolicyDetails lecture={snapshot.lecture} />
      </section>
      <DeviceStatus telemetry={snapshot.deviceTelemetry} stale={stale} />
    </>
  );
}

function RecentPassages({ passages }: { passages: DashboardSnapshot['recentPassages'] }) {
  return (
    <section className="dashboard-panel" aria-labelledby="dashboard-passages-title">
      <h2 id="dashboard-passages-title">Recent room activity</h2>
      {passages.length === 0 ? <p>No passage events recorded.</p> : (
        <ul className="dashboard-passages">
          {passages.map(({ direction, receivedAt }, index) => (
            <li key={`${receivedAt}-${index}`}>
              <span>{direction === 'entry' ? <ArrowDownLeft aria-hidden="true" /> : <ArrowUpRight aria-hidden="true" />}{direction === 'entry' ? 'Entry' : 'Exit'}</span>
              <time dateTime={receivedAt}>{formatDateTime(receivedAt)}</time>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export interface DemoAttendanceRow {
  name: string;
  checkInAt: string;
  credited: boolean;
}

function AttendanceRecords({ records }: { records?: readonly DemoAttendanceRow[] }) {
  return (
    <section className="dashboard-panel" aria-labelledby="dashboard-records-title">
      <h2 id="dashboard-records-title">Attendance records</h2>
      {records ? (
        <div className="dashboard-table" role="region" aria-labelledby="dashboard-records-title" tabIndex={0}>
          <table aria-label="Synthetic attendance records">
            <thead><tr><th scope="col">Student</th><th scope="col">Check-in</th><th scope="col">Credit</th></tr></thead>
            <tbody>{records.map(({ name, checkInAt, credited }) => (
              <tr key={name}><th scope="row">{name}</th><td><time dateTime={checkInAt}>{formatTime(checkInAt)}</time></td>
                <td><Status tone={credited ? 'success' : 'neutral'}>{credited ? 'Credited' : 'No credit'}</Status></td></tr>
            ))}</tbody>
          </table>
        </div>
      ) : <p>Individual records require verified lecturer access.</p>}
    </section>
  );
}

export function DashboardView({ snapshot, connection, onRefresh, refreshing = false, showDemoLink, demoRecords }: {
  snapshot: DashboardSnapshot | null;
  connection: ConnectionState;
  onRefresh?: () => void;
  refreshing?: boolean;
  showDemoLink?: boolean;
  demoRecords?: readonly DemoAttendanceRow[];
}) {
  const isDemo = demoRecords !== undefined;
  const isStale = snapshot && connection !== 'current';
  const status = connectionCopy[connection];
  const actionLabel = connection === 'error' || connection === 'offline' ? 'Retry' : 'Refresh';

  return (
    <>
      <a className="dashboard-skip" href="#dashboard-main">Skip to dashboard</a>
      <DashboardHeader>
        {isDemo && <Link href="/dashboard" className="dashboard-action">Back to dashboard</Link>}
        {showDemoLink && <Link href="/dashboard/demo" className="dashboard-action">Preview demo data</Link>}
      </DashboardHeader>
      <main id="dashboard-main" className="dashboard-frame dashboard-main">
        <div className="dashboard-heading">
          <div>
            <h1>Lecturer dashboard</h1>
            <div className="dashboard-connection">
              <span role="status"><Status tone={isDemo ? 'warning' : status.tone}>{isDemo ? 'Demo data' : status.label}</Status>
                {isStale && <span className="dashboard-stale"> · Showing stale data</span>}
                {refreshing && <span className="dashboard-sr-only"> Refreshing…</span>}
              </span>
              {snapshot && !isDemo && <time dateTime={snapshot.asOf}>Last updated {formatDateTime(snapshot.asOf, true)} (Cairo)</time>}
            </div>
          </div>
          {onRefresh && <button type="button" className="dashboard-action" aria-disabled={refreshing}
            onClick={refreshing ? undefined : onRefresh}><RefreshCw aria-hidden="true" />{refreshing ? 'Refreshing…' : actionLabel}</button>}
        </div>
        {isDemo && <p className="dashboard-notice">This preview uses synthetic lecture and attendance records.</p>}
        {status.detail && <p className="dashboard-notice" data-tone={status.tone}>{status.detail}</p>}
        {snapshot && (
          <>
            <LecturePanel lecture={snapshot.lecture} />
            <Overview snapshot={snapshot} />
            <div className="dashboard-columns">
              <div className="dashboard-stack">
                <AttendanceRecords records={demoRecords} />
                <RecentPassages passages={snapshot.recentPassages} />
              </div>
              <div className="dashboard-stack"><RoomStatus snapshot={snapshot} stale={connection !== 'current'} /></div>
            </div>
          </>
        )}
      </main>
    </>
  );
}
