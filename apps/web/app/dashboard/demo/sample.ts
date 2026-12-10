import type { DashboardSnapshot } from '@orfio/contracts';
import type { DemoAttendanceRow } from '../dashboard-view';

export const snapshot = {
  asOf: '2030-01-15T09:24:00.000Z',
  lecture: {
    state: 'active', courseCode: 'UR112-DEMO', title: 'Digital Logic and Design',
    startsAt: '2030-01-15T09:00:00.000Z', endsAt: '2030-01-15T10:30:00.000Z',
    capacity: 30, entryPolicy: 'allowed', attendancePolicy: 'closed', creditedCount: 3,
  },
  occupancy: 5,
  recentPassages: [
    { direction: 'entry', receivedAt: '2030-01-15T09:23:00.000Z' },
    { direction: 'exit', receivedAt: '2030-01-15T09:21:00.000Z' },
    { direction: 'entry', receivedAt: '2030-01-15T09:18:00.000Z' },
  ],
  deviceTelemetry: 'unavailable',
} satisfies DashboardSnapshot;

export const records = [
  { name: 'Demo Student One', checkInAt: '2030-01-15T09:09:00.000Z', credited: true },
  { name: 'Demo Student Two', checkInAt: '2030-01-15T09:12:00.000Z', credited: true },
  { name: 'Demo Student Three', checkInAt: '2030-01-15T09:16:00.000Z', credited: true },
  { name: 'Demo Student Four', checkInAt: '2030-01-15T09:23:00.000Z', credited: false },
] satisfies DemoAttendanceRow[];
