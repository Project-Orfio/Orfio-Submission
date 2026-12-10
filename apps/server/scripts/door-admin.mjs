import console from 'node:console';
import process from 'node:process';
import { createConnection } from 'node:net';
import { join } from 'node:path';

const directory = process.env.ORFIO_DOOR_RUNTIME_DIR;
const args = process.argv.slice(2);
const command = args.join(' ');
if (!directory || !/^(pair|list|revoke-all|revoke [A-Za-z0-9_-]{11})$/.test(command)) {
  console.error('Set ORFIO_DOOR_RUNTIME_DIR and use pair, list, revoke LABEL or revoke-all');
  process.exitCode = 1;
} else {
  const socket = createConnection(join(directory, 'operator.sock'));
  socket.setTimeout(2500, () => socket.destroy(new Error('Operator command timed out')));
  socket.once('connect', () => socket.write(command + '\n'));
  socket.on('data', (chunk) => process.stdout.write(chunk));
  socket.on('error', () => {
    console.error('Door operator socket unavailable');
    process.exitCode = 1;
  });
}
