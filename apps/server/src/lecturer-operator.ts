import { chmod, lstat, mkdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import type { Socket } from 'node:net';
import { isAbsolute, join } from 'node:path';
import type { LecturerSessions } from './lecturer-sessions.js';

/** Only the local OS account can issue a lecturer code or revoke access. */
export async function startLecturerOperator(directory: string, sessions: LecturerSessions) {
  if (!isAbsolute(directory)) throw new Error('Lecturer runtime directory must be absolute');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory() || (info.mode & 0o777) !== 0o700 || info.uid !== process.getuid?.()) {
    throw new Error('Lecturer runtime directory must be owned by this user with mode 0700');
  }
  const path = join(directory, 'lecturer.sock');
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    const timeout = setTimeout(() => socket.destroy(), 2000);
    socket.once('close', () => { clearTimeout(timeout); sockets.delete(socket); });
    socket.on('error', () => socket.destroy());
    socket.setEncoding('utf8');
    let input = '';
    socket.on('data', (chunk: string) => {
      input += chunk;
      if (input.length > 64) { socket.destroy(); return; }
      if (!input.includes('\n')) return;
      socket.pause();
      if (input === 'pair\n') socket.end((sessions.issueCode() ?? 'Pairing unavailable') + '\n');
      else if (input === 'revoke\n') { sessions.revoke(); socket.end('Revoked\n'); }
      else socket.end('Invalid command\n');
    });
  });
  server.maxConnections = 4;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, () => { server.removeListener('error', reject); resolve(); });
  });
  const close = () => new Promise<void>((resolve) => {
    for (const socket of sockets) socket.destroy();
    server.close(() => resolve());
  });
  try { await chmod(path, 0o600); }
  catch (error) { await close(); throw error; }
  return close;
}
