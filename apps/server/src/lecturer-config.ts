import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';

export function readLecturerConfig(env: NodeJS.ProcessEnv) {
  const configuredPort = env.ORFIO_LECTURER_PORT;
  if (configuredPort === undefined) return undefined;
  const port = Number(configuredPort);
  const webPort = Number(env.ORFIO_LECTURER_WEB_PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535 ||
      !Number.isInteger(webPort) || webPort < 1 || webPort > 65535) {
    throw new Error('Invalid lecturer HTTPS or Next.js port');
  }
  const { ORFIO_LECTURER_TLS_CERT: cert, ORFIO_LECTURER_TLS_KEY: key,
    ORFIO_LECTURER_RUNTIME_DIR: runtime, ORFIO_DASHBOARD_DB_PATH: databasePath } = env;
  if (!cert || !key || !runtime || !databasePath || ![cert, key, runtime].every(isAbsolute)) {
    throw new Error('Lecturer HTTPS requires absolute TLS and runtime paths and ORFIO_DASHBOARD_DB_PATH');
  }
  return { port, webPort, runtime, databasePath, tls: { cert: readFileSync(cert), key: readFileSync(key) } };
}
