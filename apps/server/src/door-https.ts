import { get, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer, type ServerOptions } from 'node:https';
import type { Duplex } from 'node:stream';
import { performance } from 'node:perf_hooks';
import type { DeviceLinkHealth } from './device-health.js';
import type { DoorFeedbackFeed } from './door-feedback.js';
import type { DoorSessions } from './door-sessions.js';

const cookieName = '__Host-orfio-door';
const heartbeatMs = 10_000;
const bodyLimit = 256;
const staticPath = /^\/(?:_next\/static|brand)\/(?:[\w.~+-]+\/)*[\w.~+-]+$/;
const iconPath = /^\/icon\.svg(?:\?icon\.[\w-]+\.svg)?$/;
const decoder = new TextDecoder('utf-8', { fatal: true });

function respond(response: ServerResponse, status: number): void {
  response.statusCode = status;
  response.end();
}

function token(request: IncomingMessage): string {
  const matches = request.headers.cookie?.split(';').map((item) => item.trim())
    .filter((item) => item.startsWith(cookieName + '=')) ?? [];
  return matches.length === 1 ? matches[0]?.slice(cookieName.length + 1) ?? '' : '';
}

function readPairCode(request: IncomingMessage, response: ServerResponse, receive: (code: string) => void): void {
  const size = Number(request.headers['content-length'] ?? 0);
  if (size > bodyLimit) {
    response.setHeader('Connection', 'close');
    respond(response, 413);
    return;
  }
  if (request.headers['content-type'] !== 'application/json' || request.headers['content-encoding']) {
    response.setHeader('Connection', 'close');
    respond(response, 415);
    return;
  }
  const chunks: Buffer[] = [];
  let length = 0;
  const timer = setTimeout(() => request.destroy(), 5000);
  response.once('close', () => clearTimeout(timer));
  request.on('error', () => response.destroy());
  request.on('data', (chunk: Buffer) => {
    length += chunk.length;
    if (length > bodyLimit) {
      request.pause();
      response.setHeader('Connection', 'close');
      respond(response, 413);
    } else {
      chunks.push(chunk);
    }
  });
  request.once('end', () => {
    clearTimeout(timer);
    if (response.writableEnded) return;
    let body: unknown;
    try {
      body = JSON.parse(decoder.decode(Buffer.concat(chunks)));
    } catch {
      respond(response, 400);
      return;
    }
    if (!body || typeof body !== 'object' || !('code' in body) ||
        typeof body.code !== 'string' || Object.keys(body).length !== 1) {
      respond(response, 400);
      return;
    }
    receive(body.code);
  });
}

function proxyWeb(path: string, port: number, response: ServerResponse): void {
  const upstream = get({ host: '127.0.0.1', port, path, agent: false }, (reply) => {
    if (!reply.statusCode || ![200, 404].includes(reply.statusCode)) {
      reply.destroy();
      respond(response, 502);
      return;
    }
    response.statusCode = reply.statusCode;
    const contentType = reply.headers['content-type'];
    if (contentType) response.setHeader('Content-Type', contentType);
    if (path.startsWith('/_next/static/') && reply.statusCode === 200) {
      response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
    reply.on('error', () => response.destroy());
    reply.pipe(response);
  });
  const timer = setTimeout(() => upstream.destroy(), 5000);
  upstream.on('error', () => {
    if (!response.headersSent) respond(response, 502);
    else response.destroy();
  });
  response.once('close', () => { clearTimeout(timer); upstream.destroy(); });
}

function streamFeedback(response: ServerResponse, sessions: DoorSessions, feed: DoorFeedbackFeed, key: string, gateHealth?: () => DeviceLinkHealth): void {
  const stream = sessions.openStream(key);
  if (!stream) {
    respond(response, 401);
    return;
  }
  response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  response.setHeader('X-Accel-Buffering', 'no');
  let seq = 0;
  const abort = () => response.destroy();
  stream.signal.addEventListener('abort', abort, { once: true });
  const write = (name: string, value?: ReturnType<DoorFeedbackFeed['snapshot']>) => {
    if (response.destroyed) return;
    if (!sessions.isActive(key)) {
      response.destroy();
      return;
    }
    const sentAtMs = feed.now();
    if (value?.expiresAtMs !== undefined && value.expiresAtMs !== null && value.expiresAtMs <= sentAtMs) {
      // No expired payload is ever sent, including a snapshot crossing its deadline.
      value = feed.snapshot();
    }
    const data = JSON.stringify({ v: 1, seq: seq++, sentAtMs, ...value,
      ...(gateHealth ? { gateLink: gateHealth() } : {}) });
    try {
      if (!response.write(`event: ${name}\ndata: ${data}\n\n`)) response.destroy();
    } catch {
      response.destroy();
    }
  };
  const unsubscribe = feed.subscribe((value) => write('feedback', value));
  const heartbeat = setInterval(() => write('heartbeat'), heartbeatMs);
  response.once('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
    stream.release();
    stream.signal.removeEventListener('abort', abort);
  });
  write('snapshot', feed.snapshot());
}

export function createDoorHttps(options: {
  tls: ServerOptions;
  origin: string;
  webPort: number;
  sessions: DoorSessions;
  feed: DoorFeedbackFeed;
  gateHealth?: () => DeviceLinkHealth;
  directLocal?: boolean;
  privateWelcome?: boolean;
}) {
  const { tls, origin, webPort, sessions, feed } = options;
  const host = new URL(origin).host;
  const peers = new Map<string, number>();
  let windowStart = performance.now();
  let attempts = 0;
  const sockets = new Set<Duplex>();
  const activeResponses = new WeakMap<Duplex, ServerResponse>();

  const server = createServer({
    ...tls, minVersion: 'TLSv1.2', handshakeTimeout: 5000, maxHeaderSize: 8192,
    headersTimeout: 5000, requestTimeout: 5000, connectionsCheckingInterval: 1000,
    keepAliveTimeout: 3000,
  }, (request, response) => {
    const socket = request.socket;
    if (activeResponses.has(socket)) {
      socket.destroy();
      return;
    }
    activeResponses.set(socket, response);
    const release = () => {
      if (activeResponses.get(socket) === response) activeResponses.delete(socket);
    };
    response.once('finish', release);
    response.once('close', release);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    const path = request.url ?? '';
    const method = request.method;
    const requestOrigin = request.headers.origin;
    const landing = options.directLocal && method === 'GET' && path === '/door' &&
      request.headers['sec-fetch-mode'] === 'navigate';
    if (request.headers.host !== host || (requestOrigin !== undefined && requestOrigin !== origin) ||
        (!landing && request.headers['sec-fetch-site'] === 'cross-site') ||
        Object.keys(request.headers).some((name) => name === 'forwarded' || name.startsWith('x-forwarded-') ||
          name === 'x-original-url' || name === 'x-rewrite-url')) {
      response.setHeader('Connection', 'close');
      respond(response, 403);
      return;
    }
    if (method === 'POST' && path === '/door/pair') {
      if (requestOrigin !== origin) {
        response.setHeader('Connection', 'close');
        respond(response, 403);
        return;
      }
      const now = performance.now();
      if (now - windowStart >= 60_000) {
        peers.clear();
        attempts = 0;
        windowStart = now;
      }
      const peer = request.socket.remoteAddress ?? '';
      const count = peers.get(peer) ?? 0;
      if (attempts >= 20 || count >= 5) {
        response.setHeader('Connection', 'close');
        respond(response, 429);
        return;
      }
      attempts++;
      peers.set(peer, count + 1);
      readPairCode(request, response, (code) => {
        const result = sessions.pair(code);
        if (!result) {
          respond(response, sessions.list().length >= 2 ? 429 : 401);
          return;
        }
        response.setHeader('Set-Cookie', `${cookieName}=${result.token}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`);
        respond(response, 204);
      });
      return;
    }
    if (method === 'GET' && !request.headers['transfer-encoding'] && !Number(request.headers['content-length'])) {
      if (path === '/door/session') {
        if (options.directLocal && options.privateWelcome) response.setHeader('X-Orfio-Private-Welcome', '1');
        if (options.directLocal && !sessions.isActive(token(request)) &&
            (requestOrigin === origin || request.headers['sec-fetch-site'] === 'same-origin')) {
          const code = sessions.createCode();
          const result = code ? sessions.pair(code) : undefined;
          if (!result) { respond(response, 429); return; }
          response.setHeader('Set-Cookie', `${cookieName}=${result.token}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`);
          respond(response, 204); return;
        }
        respond(response, sessions.isActive(token(request)) ? 204 : 401);
        return;
      }
      if (path === '/door/events') {
        streamFeedback(response, sessions, feed, token(request), options.gateHealth);
        return;
      }
      if (path === '/door' || iconPath.test(path) ||
          (staticPath.test(path) && path.split('/').every((segment) => segment !== '.' && segment !== '..'))) {
        proxyWeb(iconPath.test(path) ? '/icon.svg' : path, webPort, response);
        return;
      }
    }
    response.setHeader('Connection', 'close');
    respond(response, 404);
  });
  server.maxConnections = 32;
  server.maxRequestsPerSocket = 100;
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => { sockets.delete(socket); });
  });

  return {
    server,
    async close(): Promise<void> {
      sessions.close();
      feed.close();
      if (!server.listening) return;
      const timer = setTimeout(() => {
        for (const socket of sockets) socket.destroy();
      }, 2000);
      try {
        await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
