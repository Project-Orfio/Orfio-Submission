import { isIPv4 } from 'node:net';

export interface GateMqttConfig {
  url: string;
  username: string;
  password: string;
  strictGateId?: string;
}

function isLocalIpv4(host: string): boolean {
  if (!isIPv4(host)) return false;
  const [first, second = 0] = host.split('.').map(Number);
  return first === 127 || first === 10 || (first === 192 && second === 168) ||
    (first === 172 && second >= 16 && second <= 31);
}

export function readGateMqttConfig(env: NodeJS.ProcessEnv): GateMqttConfig | undefined {
  const { ORFIO_MQTT_URL: address, ORFIO_MQTT_USERNAME: username, ORFIO_MQTT_PASSWORD: password } = env;
  const strictGateId = env.ORFIO_GATE_SESSION_ID;
  if (address === undefined && username === undefined && password === undefined && strictGateId === undefined) return undefined;
  if (!address || !username?.trim() || !password) {
    throw new Error('Gate MQTT requires ORFIO_MQTT_URL, ORFIO_MQTT_USERNAME and ORFIO_MQTT_PASSWORD');
  }
  const url = URL.parse(address);
  if (!url || url.protocol !== 'mqtt:' || url.username || url.password ||
    (url.pathname && url.pathname !== '/') || url.search || url.hash ||
    url.port === '0' || !isLocalIpv4(url.hostname)) {
    throw new Error('ORFIO_MQTT_URL must be a credential-free mqtt:// URL with a loopback or private IPv4 address');
  }
  if (strictGateId !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,31}$/.test(strictGateId)) {
    throw new Error('ORFIO_GATE_SESSION_ID must be a valid Gate device ID');
  }
  return { url: url.href, username, password, ...(strictGateId === undefined ? {} : { strictGateId }) };
}

/** Optional diagnostic observation only; no device identity or command authority. */
export function readDeviceHealthConfig(env: NodeJS.ProcessEnv, mqtt: GateMqttConfig | undefined):
  { gate: string; hall?: string } | undefined {
  const { ORFIO_HEALTH_GATE_ID: gate, ORFIO_HEALTH_HALL_ID: hall } = env;
  if (gate === undefined && hall === undefined) return undefined;
  const valid = (id: string | undefined): id is string =>
    id !== undefined && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(id);
  if (!mqtt || !valid(gate) || (hall !== undefined && (!valid(hall) || hall === gate))) {
    throw new Error('Device health requires Gate MQTT and valid distinct configured device IDs');
  }
  return { gate, hall };
}
