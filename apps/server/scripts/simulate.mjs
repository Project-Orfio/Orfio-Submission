import { error, log } from 'node:console';
import process from 'node:process';
import { DeviceSimulator, SIMULATED_HALL_ID, SIMULATED_LIGHT_ID, runGateScenario } from '@orfio/device-simulator';
import { DeviceGateway } from '../dist/device-gateway.js';

const [scenario, databasePath, extra] = process.argv.slice(2);

if (extra !== undefined || (scenario !== 'gate' && (scenario !== 'hall' || databasePath !== undefined))) {
  error('Usage: pnpm device:simulate gate [database-path] or pnpm device:simulate hall');
  process.exitCode = 1;
} else {
  const simulator = new DeviceSimulator('demo');
  const engine = databasePath ? new (await import('../dist/attendance-engine.js')).AttendanceEngine(databasePath) : undefined;
  let receiptTime = Date.parse('2030-01-15T09:00:00.000Z');
  const gateway = new DeviceGateway(simulator, {
    commandIdPrefix: 'demo',
    now: () => receiptTime++,
    onEvent: (receipt) => {
      log(JSON.stringify(engine ? { ...receipt, attendance: engine.process(receipt) } : receipt));
    },
  });

  try {
    if (scenario === 'gate') {
      await runGateScenario(simulator);
    } else {
      await simulator.boot('hall');
      simulator.advance(100);
      const success = await gateway.sendHallCommand(SIMULATED_HALL_ID, { actuatorId: SIMULATED_LIGHT_ID, state: 'on' });
      log(JSON.stringify(success));
      simulator.advance(100);
      const failure = await gateway.sendHallCommand(SIMULATED_HALL_ID, { actuatorId: 'unknown-light', state: 'off' });
      log(JSON.stringify(failure));
      if (success.status !== 'succeeded' || failure.status !== 'failed') process.exitCode = 1;
    }
  } finally {
    gateway.close();
  }
}
