import { chmod, lstat, mkdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { isAbsolute, join } from 'node:path';
import type { DoorSessions } from './door-sessions.js';

export async function startDoorOperator(directory: string, sessions: DoorSessions) {
  if (!isAbsolute(directory)) throw new Error('Door runtime directory must be absolute');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory() || (info.mode & 0o777) !== 0o700 || info.uid !== process.getuid?.()) {
    throw new Error('Door runtime directory must be owned by this user with mode 0700');
  }
  const path = join(directory, 'operator.sock');
  const server = createServer((socket) => {
    const timeout = setTimeout(() => socket.destroy(), 2000);
    socket.once('close', () => clearTimeout(timeout));
    socket.on('error', () => socket.destroy());
    socket.setEncoding('utf8');
    let input = '';
    socket.on('data', (chunk: string) => {
      input += chunk;
      if (input.length > 64) { socket.destroy(); return; }
      if (!input.endsWith('\n')) return;
      const command = input.slice(0, -1);
      if (command === 'pair') {
        socket.end((sessions.createCode() ?? 'Pairing capacity reached') + '\n');
      } else if (command === 'list') {
        socket.end(sessions.list().join('\n') + '\n');
      } else if (command === 'revoke-all') {
        for (const label of sessions.list()) sessions.revoke(label);
        socket.end('Revoked\n');
      } else if (/^revoke [A-Za-z0-9_-]{11}$/.test(command)) {
        sessions.revoke(command.slice(7));
        socket.end('Revoked\n');
      } else {
        socket.end('Invalid command\n');
      }
      socket.pause();
    });
  });
  server.maxConnections = 4;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, () => { server.removeListener('error', reject); resolve(); });
  });
  try {
    await chmod(path, 0o600);
  } catch (error) {
    server.close();
    throw error;
  }
  return () => new Promise<void>((resolve) => server.close(() => resolve()));
}
