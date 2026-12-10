import { AttendanceEngine } from './attendance-engine.js';
import { setDemoLight } from './demo-hall.js';
import { createServer } from './app.js';
import { readDoorConfig } from './door-config.js';
import { DoorFeedbackFeed } from './door-feedback.js';
import { createDoorHttps } from './door-https.js';
import { startDoorOperator } from './door-operator.js';
import { DoorSessions } from './door-sessions.js';
import { DeviceHealthMonitor } from './device-health.js';
import { readDeviceHealthConfig, readGateMqttConfig } from './mqtt-config.js';
import { readDashboardSnapshot } from '@orfio/db';
import { HallCommandService } from './hall-command-service.js';
import { createLecturerBackend } from './lecturer-backend.js';
import { readLecturerConfig } from './lecturer-config.js';
import { startLecturerHttps } from './lecturer-https.js';
import { startLecturerOperator } from './lecturer-operator.js';
import { readGeminiIntentProvider } from './gemini-intent.js';
import { LecturerSessions } from './lecturer-sessions.js';

const host = process.env.ORFIO_SERVER_HOST ?? '127.0.0.1';
const port = Number(process.env.ORFIO_SERVER_PORT ?? 3001);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('ORFIO_SERVER_PORT must be an integer from 1 to 65535');
}
const directLocal = process.env.ORFIO_PRIVATE_DEMO_DIRECT === '1';
const door = readDoorConfig(process.env);
const lecturer = readLecturerConfig(process.env);
if ((door || lecturer) && host !== '127.0.0.1' && host !== '::1') {
  throw new Error('Orfio HTTPS requires the internal server to use loopback');
}
if (lecturer) {
  try {
    readDashboardSnapshot(lecturer.databasePath, new Date().toISOString());
  } catch {
    throw new Error('Lecturer HTTPS requires an initialized Orfio database');
  }
}

const feed = door ? new DoorFeedbackFeed() : undefined;
const gateMqtt = readGateMqttConfig(process.env);
const healthIds = readDeviceHealthConfig(process.env, gateMqtt);
const deviceHealth = healthIds ? new DeviceHealthMonitor(healthIds) : undefined;
const privateWelcome = directLocal && process.env.ORFIO_PRIVATE_DEMO_WELCOME === '1';
const attendanceDemo = directLocal && gateMqtt?.strictGateId && process.env.ORFIO_DASHBOARD_DB_PATH
  ? new AttendanceEngine(process.env.ORFIO_DASHBOARD_DB_PATH, undefined, gateMqtt.strictGateId, privateWelcome) : undefined;
attendanceDemo?.restoreDemoMode('rfid_only');
const server = createServer({
  attendanceEngine: attendanceDemo,
  dashboardDatabasePath: process.env.ORFIO_DASHBOARD_DB_PATH,
  gateMqtt,
  deviceHealth,
  doorFeedback: feed,
});
const address = await server.listen({ host, port });
console.info(`Orfio server listening at ${address}`);
let closeOperator: (() => Promise<void>) | undefined;
let closeLecturerOperator: (() => Promise<void>) | undefined;
let lecturerFront: Awaited<ReturnType<typeof startLecturerHttps>> | undefined;
const sessions = new DoorSessions();
const lecturerSessions = lecturer ? new LecturerSessions() : undefined;
const front = door && feed ? createDoorHttps({ ...door, sessions, feed, directLocal, privateWelcome,
  gateHealth: deviceHealth ? () => deviceHealth.read('gate') : undefined }) : undefined;
const close = () => {
  lecturerSessions?.close();
  return Promise.allSettled([closeOperator?.(), front?.close(), closeLecturerOperator?.(),
    lecturerFront?.close(), server.close()]);
};
try {
  if (front && door) {
    closeOperator = await startDoorOperator(door.runtime, sessions);
    await new Promise<void>((resolve, reject) => {
      front.server.once('error', reject);
      front.server.listen(door.port, door.bind, () => {
        front.server.removeListener('error', reject);
        resolve();
      });
    });
    console.info(`Orfio door tablet listening at ${door.origin}/door`);
  }
  if (lecturer && lecturerSessions) {
    // Intentionally unattached. Neither startup settings nor lecturer pairing
    // can register a physical transport or publish an actuator command.
    const hall = directLocal && process.env.ORFIO_DEMO_HALL_DISABLED !== '1' ? { setLight: setDemoLight } : new HallCommandService('hall-01', 'light-01');
    closeLecturerOperator = await startLecturerOperator(lecturer.runtime, lecturerSessions);
    lecturerFront = await startLecturerHttps({ ...lecturer, sessions: lecturerSessions, directLocal, attendanceDemo,
      intentProvider: readGeminiIntentProvider(process.env),
      backend: createLecturerBackend(lecturer.databasePath, hall, undefined, deviceHealth) });
    console.info(`Orfio lecturer listening at ${lecturerFront.origin}/lecturer`);
  }
} catch (error) {
  await close();
  throw error;
}

async function stop() {
  process.off('SIGINT', stop);
  process.off('SIGTERM', stop);
  const results = await close();
  if (results.some((result) => result.status === 'rejected')) {
    console.error('Orfio server shutdown failed');
    process.exitCode = 1;
  }
}

process.on('SIGINT', stop);
process.on('SIGTERM', stop);
