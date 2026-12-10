import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { randomBytes } from 'node:crypto';
import { isIPv4 } from 'node:net';
import { pathToFileURL } from 'node:url';
import process from 'node:process';
import console from 'node:console';
import { setTimeout, clearTimeout } from 'node:timers';

export function isPrivateIpv4(address) {
  if (!isIPv4(address)) return false;
  const [a, b] = address.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

export function candidates(interfaces = networkInterfaces()) {
  return Object.entries(interfaces).flatMap(([name, addresses]) =>
    (addresses ?? []).filter((entry) => !entry.internal && entry.family === 'IPv4' &&
      isPrivateIpv4(entry.address)).map(({ address }) => ({ name, address })));
}

export function parseArgs(args, interfaces = networkInterfaces()) {
  if (!args.length || (args.length === 1 && args[0] === '--list')) return { list: true };
  if (args.length < 2 || args[0] !== '--bind' || args.length > 4 ||
      (args.length > 2 && (args.length !== 4 || args[2] !== '--seconds'))) {
    throw new Error('Usage: node scripts/network-preflight.mjs --list | --bind PRIVATE_IPV4 [--seconds 30..600]');
  }
  const address = args[1];
  if (!candidates(interfaces).some((entry) => entry.address === address)) {
    throw new Error('Select an assigned private IPv4 from --list; wildcard/public/loopback binds are not permitted.');
  }
  const seconds = args.length === 4 ? Number(args[3]) : 300;
  if (!Number.isInteger(seconds) || seconds < 30 || seconds > 600) throw new Error('Seconds must be 30..600.');
  return { address, seconds };
}

// No application endpoints, credentials, file access or external requests.
export function createProbe({ token, localAddresses, onPeer = () => {} }) {
  const peers = new Set();
  const local = new Set(localAddresses);
  const server = createServer({ maxHeaderSize: 4096, requestTimeout: 5000, headersTimeout: 4000,
    connectionsCheckingInterval: 1000 }, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Connection', 'close');
    if (req.method !== 'GET' || req.url !== '/probe/' + token ||
        req.headers['transfer-encoding'] || (req.headers['content-length'] && req.headers['content-length'] !== '0')) {
      res.writeHead(404).end('Not found\n');
      return;
    }
    const peer = req.socket.remoteAddress;
    const external = Boolean(peer && isPrivateIpv4(peer) && !local.has(peer));
    if (external && peers.size < 16 && !peers.has(peer)) {
      peers.add(peer);
      onPeer(peers.size);
    }
    res.writeHead(200).end(external
      ? 'Orfio peer probe OK. This device reached the laptop. MQTT and TLS are not tested.\n'
      : 'Orfio local probe OK. Test from another device to prove LAN reachability.\n');
  });
  server.maxConnections = 16;
  server.maxRequestsPerSocket = 1;
  server.setTimeout(5000, (socket) => socket.destroy());
  return { server, peerCount: () => peers.size };
}

export async function main(args = process.argv.slice(2)) {
  const interfaces = networkInterfaces();
  const options = parseArgs(args, interfaces);
  if (options.list) {
    for (const { name, address } of candidates(interfaces)) console.log(name + ' ' + address);
    console.log('Select the Orfio Wi-Fi interface, not a Docker/VPN bridge. Then use --bind <address>.');
    return;
  }
  const token = randomBytes(12).toString('hex');
  const localAddresses = Object.values(interfaces).flatMap((entries) => (entries ?? []).map((e) => e.address));
  const { server, peerCount } = createProbe({ token, localAddresses,
    onPeer: (count) => console.log('Distinct remote source addresses reached probe: ' + count) });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, options.address, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  const port = server.address().port;
  console.log('On each tablet/second laptop, open http://' + options.address + ':' + port + '/probe/' + token);
  console.log('Temporary probe: ' + options.seconds + ' seconds. Ctrl+C stops it. No app data is served.');
  console.log('Repeat with mobile data off. Record the device observations; IP count is not device identity.');
  let stop;
  await new Promise((resolve) => {
    const timer = setTimeout(() => stop(), options.seconds * 1000);
    stop = () => {
      clearTimeout(timer);
      process.removeListener('SIGINT', stop);
      process.removeListener('SIGTERM', stop);
      server.close(resolve);
      server.closeAllConnections();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
  console.log('Probe closed. Distinct remote private addresses observed: ' + peerCount());
  if (peerCount() === 0) {
    console.log('Peer reachability NOT established. Check address/network/firewall; try the old-router fallback.');
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
