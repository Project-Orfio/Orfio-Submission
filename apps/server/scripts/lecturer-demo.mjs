import process from 'node:process';
import console from 'node:console';
import { readFileSync } from 'node:fs';
import { DeviceSimulator, SIMULATED_HALL_ID, SIMULATED_LIGHT_ID } from '@orfio/device-simulator';
import { HallCommandService } from '../dist/hall-command-service.js';
import { LecturerSessions } from '../dist/lecturer-sessions.js';
import { startLecturerOperator } from '../dist/lecturer-operator.js';
import { startLecturerHttps } from '../dist/lecturer-https.js';
import { createLecturerDemoBackend } from '../dist/lecturer-demo-backend.js';

const [cert, key, runtime, port, webPort] = process.argv.slice(2);
if (!cert || !key || !runtime || !port || !webPort || process.argv.length !== 7) {
  console.error('Usage: node lecturer-demo.mjs CERT KEY ABSOLUTE_RUNTIME_DIR HTTPS_PORT WEB_PORT');
  process.exitCode = 1;
} else {
  const sessions = new LecturerSessions();
  const closeOperator = await startLecturerOperator(runtime, sessions);
  const hall = new HallCommandService(SIMULATED_HALL_ID, SIMULATED_LIGHT_ID);
  try {
    hall.attach(new DeviceSimulator('lecturer-demo'));
    const listener = await startLecturerHttps({
      tls: { cert: readFileSync(cert), key: readFileSync(key) },
      port: Number(port), webPort: Number(webPort), sessions, demo: true,
      backend: { ...createLecturerDemoBackend(), setLight: (state, signal) => signal.aborted
        ? Promise.resolve({ status: 'unknown', reason: 'closed' }) : hall.setLight(state) },
    });
    console.log('Synthetic lecturer interface: ' + listener.origin + '/lecturer');
    let stopping = false;
    async function stop() {
      if (stopping) return;
      stopping = true;
      sessions.close();
      hall.detach();
      await Promise.all([listener.close(), closeOperator()]);
    }
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
      void stop().catch(() => { process.exitCode = 1; });
    });
  } catch (error) {
    sessions.close();
    hall.detach();
    await closeOperator();
    throw error;
  }
}
