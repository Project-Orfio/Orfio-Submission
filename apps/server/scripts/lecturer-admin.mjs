import process from 'node:process';
import console from 'node:console';
import { createConnection } from 'node:net';
import { isAbsolute, join } from 'node:path';

const [directory, command] = process.argv.slice(2);
if (!directory || !isAbsolute(directory) || !['pair', 'revoke'].includes(command) || process.argv.length !== 4) {
  console.error('Usage: node lecturer-admin.mjs ABSOLUTE_RUNTIME_DIR pair|revoke');
  process.exitCode = 1;
} else {
  const socket = createConnection(join(directory, 'lecturer.sock'));
  socket.setTimeout(2500, () => socket.destroy(new Error('Local operator timed out')));
  socket.once('connect', () => socket.write(command + '\n'));
  socket.on('data', (chunk) => process.stdout.write(chunk));
  socket.on('error', () => { console.error('Lecturer operator unavailable'); process.exitCode = 1; });
}
