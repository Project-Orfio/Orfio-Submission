import { readFileSync } from 'node:fs';
import { isIPv4 } from 'node:net';

export function readDoorConfig(env: NodeJS.ProcessEnv) {
  const address = env.ORFIO_DOOR_ORIGIN;
  if (!address) return undefined;
  const origin = URL.parse(address);
  if (!origin || origin.protocol !== 'https:' || address !== origin.origin || !isIPv4(origin.hostname)) {
    throw new Error('ORFIO_DOOR_ORIGIN must be an exact HTTPS origin with an IPv4 address');
  }
  const [first, second = 0] = origin.hostname.split('.').map(Number);
  if (!(first === 127 || first === 10 || (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 168))) {
    throw new Error('Door origin must use a private LAN or loopback address');
  }
  const port = Number(origin.port || 443);
  const webPort = Number(env.ORFIO_DOOR_WEB_PORT ?? 3000);
  if (port < 1 || !Number.isInteger(webPort) || webPort < 1 || webPort > 65535) {
    throw new Error('Invalid door port');
  }
  const cert = env.ORFIO_DOOR_TLS_CERT;
  const key = env.ORFIO_DOOR_TLS_KEY;
  const runtime = env.ORFIO_DOOR_RUNTIME_DIR;
  if (!cert || !key || !runtime) throw new Error('Door HTTPS requires TLS certificate, key and runtime directory');
  return { origin: origin.origin, bind: origin.hostname, port, webPort, runtime,
    tls: { cert: readFileSync(cert), key: readFileSync(key) } };
}
