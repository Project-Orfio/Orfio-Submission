import type { LecturerLectureChange, LecturerRoom } from '@orfio/contracts';
import { formatSchedule } from '../lib/format-date-time';

type WithoutTarget<T> = T extends LecturerLectureChange ? Omit<T, 'lectureId' | 'expectedRevision'> : never;
export type LectureControlAction = WithoutTarget<LecturerLectureChange>;

export function LectureControls({ room, busy, change }: {
  room: LecturerRoom;
  busy: boolean;
  change: (action: LectureControlAction) => void;
}) {
  const selected = room.selected;
  if (!selected) return null;
  const { title, startsAt, endsAt, status, entryPolicy, attendancePolicy } = selected;
  const withinInterval = startsAt <= room.snapshot.asOf && room.snapshot.asOf < endsAt;
  const canStart = status === 'scheduled' && withinInterval && room.snapshot.lecture.state === 'none';
  const canEdit = room.activeLectureId === selected.id;

  return (
    <section className="dashboard-panel lecturer-card" aria-labelledby="manage-lecture-title">
      <h2 id="manage-lecture-title">Manage selected lecture</h2>
      <p><strong>{title}</strong> · {status} · {formatSchedule(startsAt, endsAt)}</p>
      {status === 'scheduled' && <div className="lecturer-card">
        <button type="button" disabled={busy || !canStart} onClick={() => change({ action: 'start' })}>Start lecture</button>
        {!canStart && <p>{withinInterval ? 'Another lecture is active. End it before starting this lecture.' :
          'Start is available during the scheduled interval. Refresh the room at the start time.'}</p>}
      </div>}
      {status === 'active' && <button type="button" disabled={busy} onClick={() => change({ action: 'end' })}>End lecture</button>}
      {status === 'ended' && <p>This lecture is closed. Its attendance report is still available.</p>}
      <dl className="dashboard-facts">
        <div><dt>Entry permission</dt><dd>{entryPolicy === 'allowed' ? 'Allowed' : 'Blocked'}</dd></div>
        <div><dt>Attendance credit</dt><dd>{attendancePolicy === 'open' ? 'Open' : 'Closed'}</dd></div>
      </dl>
      {canEdit && <>
        <div className="lecturer-actions">
          <button type="button" disabled={busy} onClick={() => change({ action: 'entry',
            value: entryPolicy === 'allowed' ? 'blocked' : 'allowed' })}>
            {entryPolicy === 'allowed' ? 'Block entry' : 'Allow entry'}
          </button>
          <button type="button" disabled={busy} onClick={() => change({ action: 'attendance',
            value: attendancePolicy === 'open' ? 'closed' : 'open' })}>
            {attendancePolicy === 'open' ? 'Close attendance credit' : 'Open attendance credit'}
          </button>
        </div>
        <p>Entry permission changes the tablet’s guidance. Any confirmed passage still changes room occupancy.</p>
      </>}
    </section>
  );
}
