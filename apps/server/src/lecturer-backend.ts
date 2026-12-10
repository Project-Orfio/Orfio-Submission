import type { LecturerHallResult, LecturerLecture, LecturerLectureChange, LecturerLight, LecturerManualCorrection, LecturerRange, LecturerRoom } from '@orfio/contracts';
import { lecturerRoomSchema } from '@orfio/contracts';
import { AttendanceReportLimitError, changeLecture, readLectureList, readLecturerRoom, listManualPassages, correctManualAttendance } from '@orfio/db';
import { exportAttendanceCsv } from './attendance-csv.js';
import type { DeviceHealthMonitor } from './device-health.js';

export type LectureList = { status: 'ok'; lectures: LecturerLecture[] } | { status: 'limit' | 'unavailable' };
export type CsvResult = { status: 'ok'; csv: string } | { status: 'missing' | 'limit' | 'unavailable' };

export interface LecturerBackend {
  list(range: LecturerRange): LectureList;
  exportCsv(lectureId: string): CsvResult;
  setLight(state: LecturerLight['state'], signal: AbortSignal): Promise<LecturerHallResult>;
  manual?: {
    list(lectureId: string): ReturnType<typeof listManualPassages>;
    correct(input: LecturerManualCorrection): ReturnType<typeof correctManualAttendance>;
  };
  management?: {
    read(lectureId?: string): LecturerRoom | null;
    change(change: LecturerLectureChange): Exclude<ReturnType<typeof changeLecture>, { status: 'ok' }> |
      { status: 'ok'; room: LecturerRoom };
  };
}

export function createLecturerBackend(databasePath: string, hall: Pick<LecturerBackend, 'setLight'>,
  clock = () => new Date(), health?: DeviceHealthMonitor): LecturerBackend {
  const project = (room: NonNullable<ReturnType<typeof readLecturerRoom>>): LecturerRoom =>
    lecturerRoomSchema.parse({ ...room, snapshot: { ...room.snapshot,
      deviceTelemetry: health?.snapshot() ?? room.snapshot.deviceTelemetry } });
  return {
    manual: {
      list: id => listManualPassages(databasePath, id, clock().toISOString()),
      correct: input => correctManualAttendance(databasePath, input, clock),
    },
    management: {
      read: (id) => {
        const room = readLecturerRoom(databasePath, clock().toISOString(), id);
        return room ? project(room) : null;
      },
      change: (change) => {
        const result = changeLecture(databasePath, change, clock, (room) => { lecturerRoomSchema.parse(room); });
        return result.status === 'ok' ? { status: 'ok', room: project(result.room) } : result;
      },
    },
    list(range) {
      return readLectureList(databasePath, range);
    },
    exportCsv(id) {
      try {
        const result = exportAttendanceCsv(databasePath, id);
        return result ? { status: 'ok', csv: result.csv } : { status: 'missing' };
      } catch (error) {
        return { status: error instanceof AttendanceReportLimitError ? 'limit' : 'unavailable' };
      }
    },
    async setLight(state, signal) {
      if (signal.aborted) return { status: 'unknown', reason: 'closed' };
      return hall.setLight(state, signal);
    },
  };
}
