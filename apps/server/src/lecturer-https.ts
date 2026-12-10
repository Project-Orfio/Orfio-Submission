import type { AttendanceEngine } from './attendance-engine.js';
import { lecturerDemoActionSchema } from '@orfio/contracts';
import { get } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer } from 'node:https';
import type { ServerOptions } from 'node:https';
import type { Duplex } from 'node:stream';
import { performance } from 'node:perf_hooks';
import { lecturerHallResultSchema, lecturerLecturesSchema, lecturerLightSchema, lecturerLogoutSchema,
  lecturerLectureChangeSchema, lecturerLectureIdSchema, lecturerPairSchema, lecturerRangeSchema,
  lecturerRoomSchema, lecturerManualCorrectionSchema, lecturerManualPassagesSchema,
  lecturerManualResultSchema, lecturerManualConflictSchema } from '@orfio/contracts';
import type { LecturerHallResult } from '@orfio/contracts';
import type { IntentProvider } from './gemini-intent.js';
import { ProfessorAssistant } from './professor-assistant.js';
import { assistantRequestSchema, assistantProposalSchema, assistantExecutionSchema } from '@orfio/contracts';
import type { LecturerBackend } from './lecturer-backend.js';
import type { LecturerSessions } from './lecturer-sessions.js';

const cookieName = '__Secure-orfio-lecturer';
const attributes = '; Secure; HttpOnly; SameSite=Strict; Path=/lecturer';
const decoder = new TextDecoder('utf-8', { fatal: true });
const commandDeadlineMs = 12_000;
const responseDeadlineMs = 20_000;
const cancelled = Symbol('cancelled');
const staticPath = /^\/(?:_next\/static|brand)\/(?:[\w.~+-]+\/)*[\w.~+-]+$/;
const iconPath = /^\/icon\.svg(?:\?icon\.[\w-]+\.svg)?$/;

function reply(response: ServerResponse, status: number, body?: unknown): void {
  if (response.destroyed || response.writableEnded) return;
  response.statusCode = status;
  if (body !== undefined) {
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.end(JSON.stringify(body));
  } else response.end();
}

function token(request: IncomingMessage): string {
  const entries = request.headers.cookie?.split(';').map((part) => part.trim())
    .filter((part) => part.startsWith(cookieName + '=')) ?? [];
  return entries.length === 1 ? entries[0]!.slice(cookieName.length + 1) : '';
}

function readJson(request: IncomingMessage, response: ServerResponse, maxBytes = 256): Promise<unknown> {
  return new Promise((resolve) => {
    if (request.headers['content-type'] !== 'application/json' || request.headers['content-encoding']) {
      response.setHeader('Connection', 'close');
      reply(response, 400); resolve(undefined); return;
    }
    if (Number(request.headers['content-length'] ?? 0) > maxBytes) {
      response.setHeader('Connection', 'close');
      reply(response, 400); resolve(undefined); return;
    }
    let length = 0;
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => request.destroy(), 5000);
    response.once('close', () => { clearTimeout(timer); resolve(undefined); });
    request.on('error', () => { response.destroy(); resolve(undefined); });
    request.on('data', (chunk: Buffer) => {
      length += chunk.length;
      if (length > maxBytes) {
        request.pause();
        response.setHeader('Connection', 'close');
        reply(response, 400); resolve(undefined);
      } else chunks.push(chunk);
    });
    request.once('end', () => {
      clearTimeout(timer);
      if (response.writableEnded || response.destroyed) { resolve(undefined); return; }
      try { resolve(JSON.parse(decoder.decode(Buffer.concat(chunks)))); }
      catch { reply(response, 400); resolve(undefined); }
    });
  });
}

function proxyPage(path: string, port: number, response: ServerResponse): void {
  // Construct a fresh loopback request, never forward cookies or browser headers.
  const upstream = get({ host: '127.0.0.1', port, path, agent: false }, (result) => {
    if (result.statusCode !== 200 && result.statusCode !== 404) {
      result.destroy(); reply(response, 502); return;
    }
    response.statusCode = result.statusCode;
    if (result.headers['content-type']) response.setHeader('Content-Type', result.headers['content-type']);
    result.on('error', () => response.destroy());
    result.pipe(response);
  });
  const timer = setTimeout(() => upstream.destroy(), 5000);
  upstream.on('error', () => {
    if (response.headersSent) response.destroy();
    else reply(response, 502);
  });
  response.once('close', () => { clearTimeout(timer); upstream.destroy(); });
}

function query(url: URL, names: string[]): Record<string, string> | undefined {
  const result: Record<string, string> = {};
  for (const name of names) {
    const values = url.searchParams.getAll(name);
    if (values.length !== 1 || values[0] === undefined) return;
    result[name] = values[0];
  }
  if ([...url.searchParams.keys()].some((name) => !names.includes(name))) return;
  return result;
}

/** Dedicated loopback HTTPS listener. */
export async function startLecturerHttps(options: {
  tls: ServerOptions;
  port: number;
  webPort: number;
  sessions: LecturerSessions;
  backend: LecturerBackend;
  demo?: boolean;
  directLocal?: boolean;
  attendanceDemo?: AttendanceEngine;
  intentProvider?: IntentProvider;
}) {
  const { tls, port, webPort, sessions, backend } = options;
  if (!Number.isInteger(port) || port < 0 || port > 65535 ||
      !Number.isInteger(webPort) || webPort < 1 || webPort > 65535) throw new Error('Invalid lecturer port');
  let origin = '';
  let host = '';
  let attempts = 0;
  let windowStart = performance.now();
  let activeCommand = false;
  const sockets = new Set<Duplex>();
  const activeRequests = new WeakSet<Duplex>();

  async function hallRequest(state: 'on' | 'off', authorized: AbortSignal, response: ServerResponse): Promise<LecturerHallResult> {
    if (activeCommand) return { status: 'busy' };
    activeCommand = true;
    const disconnected = new AbortController();
    response.once('close', () => disconnected.abort());
    const deadline = AbortSignal.timeout(commandDeadlineMs);
    const signal = AbortSignal.any([authorized, disconnected.signal, deadline]);
    const pending = Promise.resolve().then<LecturerHallResult | typeof cancelled>(() => {
      if (signal.aborted) return cancelled;
      return backend.setLight(state, signal);
    });
    void pending.then(() => { activeCommand = false; }, () => { activeCommand = false; });
    let stopWaiting = () => {};
    try {
      const abort = new Promise<typeof cancelled>((resolve) => {
        const stop = () => resolve(cancelled);
        stopWaiting = () => signal.removeEventListener('abort', stop);
        if (signal.aborted) stop();
        else signal.addEventListener('abort', stop, { once: true });
      });
      const outcome = await Promise.race([pending, abort]);
      if (deadline.aborted) return { status: 'unknown', reason: 'timeout' };
      const result = lecturerHallResultSchema.safeParse(outcome);
      return signal.aborted || !result.success ? { status: 'unknown', reason: 'gateway_error' } : result.data;
    } catch { return { status: 'unknown', reason: 'gateway_error' }; }
    finally { stopWaiting(); }
  }

  const assistants = new WeakMap<AbortSignal, ProfessorAssistant>();
  let latestProposal: symbol | undefined;
  let providerCall: { session: AbortSignal; controller: AbortController } | undefined;

  async function route(request: IncomingMessage, response: ServerResponse) {
    const method = request.method;
    const raw = request.url ?? '';
    const requestOrigin = request.headers.origin;
    const fetchSite = request.headers['sec-fetch-site'];
    const landing = options.directLocal && method === 'GET' && raw === '/lecturer' &&
      request.headers['sec-fetch-mode'] === 'navigate';
    if (!origin || request.socket.remoteAddress !== '127.0.0.1' || request.headers.host !== host ||
        (requestOrigin !== undefined && requestOrigin !== origin) ||
        (!landing && (fetchSite === 'cross-site' || fetchSite === 'same-site')) ||
        Object.keys(request.headers).some((name) => name === 'forwarded' || name.startsWith('x-forwarded-') ||
          name === 'x-original-url' || name === 'x-rewrite-url')) {
      response.setHeader('Connection', 'close'); reply(response, 403); return;
    }
    if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\') || raw.includes('#') || raw.length > 2048) {
      reply(response, 400); return;
    }
    const hasBody = Boolean(request.headers['transfer-encoding']) || Number(request.headers['content-length'] ?? 0) !== 0;
    if (method === 'GET' && hasBody) { response.setHeader('Connection', 'close'); reply(response, 400); return; }

    // Public shell and static files contain no records. No arbitrary proxy.
    if (method === 'GET' && (raw === '/lecturer' || iconPath.test(raw) ||
        (staticPath.test(raw) && raw.split('/').every((part) => part !== '.' && part !== '..')))) {
      const page = raw === '/lecturer' && options.demo ? '/lecturer?demo=1' : raw;
      proxyPage(iconPath.test(raw) ? '/icon.svg' : page, webPort, response); return;
    }
    const url = new URL(raw, origin);
    if (url.pathname !== raw.split('?')[0]) { reply(response, 404); return; }
    const path = url.pathname;
    if (!['/lecturer/pair', '/lecturer/session', '/lecturer/logout', '/lecturer/lectures', '/lecturer/room', '/lecturer/lecture',
      '/lecturer/attendance.csv', '/lecturer/hall/light', '/lecturer/assistant', '/lecturer/manual/passages', '/lecturer/manual/correct', '/lecturer/demo/state', '/lecturer/demo/action'].includes(path)) { reply(response, 404); return; }
    const post = ['/lecturer/pair', '/lecturer/logout', '/lecturer/hall/light', '/lecturer/lecture', '/lecturer/assistant', '/lecturer/manual/correct', '/lecturer/demo/action'].includes(path);
    if (method !== (post ? 'POST' : 'GET')) { reply(response, 404); return; }
    if ((post && requestOrigin !== origin) ||
        (!post && requestOrigin !== origin && fetchSite !== 'same-origin')) { reply(response, 403); return; }
    if (!['/lecturer/lectures', '/lecturer/attendance.csv', '/lecturer/room', '/lecturer/manual/passages'].includes(path) && raw !== path) {
      reply(response, 400); return;
    }
    if (path === '/lecturer/pair') {
      const now = performance.now();
      if (now - windowStart >= 60_000) { attempts = 0; windowStart = now; }
      if (attempts >= 5) { response.setHeader('Connection', 'close'); reply(response, 429); return; }
      attempts++;
      const parsed = lecturerPairSchema.safeParse(await readJson(request, response));
      if (response.destroyed || response.writableEnded) return;
      if (!parsed.success || parsed.data.code.length !== 22) { reply(response, 400); return; }
      const result = sessions.pair(parsed.data.code);
      if (result.status !== 'paired') { reply(response, result.status === 'occupied' ? 409 : 401); return; }
      response.setHeader('Set-Cookie', cookieName + '=' + result.token + attributes + '; Max-Age=14400');
      reply(response, 204); return;
    }

    const key = token(request);
    if (options.directLocal && path === '/lecturer/session' && !sessions.authorize(key)) {
      // The listener is loopback-only. The same-origin check above still
      // applies, including when a navigation originated on another site.
      sessions.revoke();
      const code = sessions.issueCode();
      const result = code ? sessions.pair(code) : undefined;
      if (result?.status !== 'paired') { reply(response, 503); return; }
      response.setHeader('Set-Cookie', cookieName + '=' + result.token + attributes + '; Max-Age=14400');
      reply(response, 204); return;
    }
    const authorized = sessions.authorize(key);
    if (!authorized) { response.setHeader('Connection', 'close'); reply(response, 401); return; }
    if (path === '/lecturer/demo/state' || path === '/lecturer/demo/action') {
      const demo = options.attendanceDemo;
      if (!demo) { reply(response, 404); return; }
      if (post) {
        const parsed = lecturerDemoActionSchema.safeParse(await readJson(request, response, 4096));
        if (response.destroyed || response.writableEnded) return;
        if (!parsed.success) { reply(response, 400); return; }
        if (authorized.aborted || !sessions.authorize(key)) { reply(response, 401); return; }
        const action = parsed.data;
        if (action.action === 'mode') demo.setDemoMode(action.mode);
        if (action.action === 'cancel') demo.cancelRegistration(authorized);
        if (((action.action === 'register' || action.action === 'identify') && !demo.startRegistration(authorized, action.action)) ||
            (action.action === 'save' && !demo.saveRegistration(authorized, action.displayName, action.universityId))) {
          reply(response, 409); return;
        }
      }
      reply(response, 200, demo.demoState(authorized)); return;
    }
    if (path === '/lecturer/assistant') {
      if (options.demo || !backend.management) { reply(response, 503); return; }
      const parsed = assistantRequestSchema.safeParse(await readJson(request, response, 4096));
      if (response.destroyed || response.writableEnded) return;
      if (!parsed.success) { reply(response, 400); return; }
      if (authorized.aborted || !sessions.authorize(key)) { reply(response, 401); return; }
      let assistant = assistants.get(authorized);
      if (!assistant) {
        assistant = new ProfessorAssistant(backend, authorized);
        assistants.set(authorized, assistant);
      }
      const input = parsed.data;
      if (input.action === 'cancel') {
        latestProposal = undefined;
        if (providerCall?.session === authorized) providerCall.controller.abort();
        assistant.cancel(); reply(response, 204); return;
      }
      if (input.action === 'propose') {
        const generation = Symbol();
        latestProposal = generation;
        if (providerCall?.session === authorized) providerCall.controller.abort();
        let proposal = assistant.proposeLocal(input.text, input.lectureId);
        const provider = options.intentProvider;
        if (proposal.status === 'unsupported' && input.cloudConsent === true && provider && !providerCall) {
          const call = { session: authorized, controller: new AbortController() };
          providerCall = call;
          const disconnect = () => call.controller.abort();
          response.once('close', disconnect);
          const signal = AbortSignal.any([authorized, call.controller.signal, AbortSignal.timeout(5000)]);
          const pending = Promise.resolve().then(() => {
            if (!signal.aborted) return provider(input.text, signal);
          });
          // Keep admission closed even across revoke/re-pair until the provider settles.
          const release = () => { if (providerCall === call) providerCall = undefined; };
          void pending.then(release, release);
          let stopWaiting = () => {};
          try {
            const abort = new Promise<undefined>((resolve) => {
              const stop = () => resolve(undefined);
              stopWaiting = () => signal.removeEventListener('abort', stop);
              if (signal.aborted) stop();
              else signal.addEventListener('abort', stop, { once: true });
            });
            const intent = await Promise.race([pending, abort]);
            if (!signal.aborted && latestProposal === generation && intent) {
              proposal = assistant.proposeIntent(intent, input.lectureId);
            }
          } catch { /* Optional provider must not affect core operation. */ }
          finally {
            stopWaiting();
            response.removeListener('close', disconnect);
          }
          if (authorized.aborted) { reply(response, 401); return; }
        }
        const result = assistantProposalSchema.safeParse(proposal);
        if (!result.success) { reply(response, 503); return; }
        reply(response, 200, result.data); return;
      }
      const result = await assistant.confirm(input.token, input.lectureId, state => hallRequest(state, authorized, response));
      if (authorized.aborted) { reply(response, 401); return; }
      const projected = assistantExecutionSchema.safeParse(result);
      if (!projected.success) { reply(response, 503); return; }
      reply(response, 200, projected.data); return;
    }
    if (path === '/lecturer/session') { reply(response, 204); return; }
    if (path === '/lecturer/room' || path === '/lecturer/lecture') {
      const management = backend.management;
      if (!management) { reply(response, 503); return; }
      let room: ReturnType<typeof management.read>;
      if (path === '/lecturer/room') {
        const selection = lecturerLectureIdSchema.safeParse(query(url, ['lectureId'])?.lectureId);
        if (raw !== path && !selection.success) { reply(response, 400); return; }
        room = management.read(selection.data);
        if (!room) { reply(response, 404); return; }
      } else {
        const parsed = lecturerLectureChangeSchema.safeParse(await readJson(request, response, 4096));
        if (response.destroyed || response.writableEnded) return;
        if (!parsed.success) { reply(response, 400); return; }
        if (authorized.aborted || !sessions.authorize(key)) { reply(response, 401); return; }
        const result = management.change(parsed.data);
        if (result.status === 'missing') { reply(response, 404); return; }
        if (result.status === 'conflict') { reply(response, 409, { reason: result.reason }); return; }
        room = result.room;
      }
      const projected = lecturerRoomSchema.safeParse(room);
      if (!projected.success) { reply(response, 503); return; }
      reply(response, 200, projected.data); return;
    }
    if (path === '/lecturer/manual/passages' || path === '/lecturer/manual/correct') {
      const manual = backend.manual;
      if (!manual) { reply(response, 503); return; }
      if (path === '/lecturer/manual/passages') {
        const id = lecturerLectureIdSchema.safeParse(query(url, ['lectureId'])?.lectureId);
        if (!id.success) { reply(response, 400); return; }
        const result = manual.list(id.data);
        if (result.status === 'conflict') { reply(response, 409, { reason: result.reason }); return; }
        const projected = lecturerManualPassagesSchema.safeParse({ passages: result.passages, truncated: result.truncated });
        if (!projected.success) { reply(response, 503); return; }
        reply(response, 200, projected.data); return;
      }
      const parsed = lecturerManualCorrectionSchema.safeParse(await readJson(request, response, 4096));
      if (response.destroyed || response.writableEnded) return;
      if (!parsed.success) { reply(response, 400); return; }
      if (authorized.aborted || !sessions.authorize(key)) { reply(response, 401); return; }
      const result = manual.correct(parsed.data);
      const projected = result.status === 'ok' ? lecturerManualResultSchema.safeParse(result) :
        lecturerManualConflictSchema.safeParse({ reason: result.reason });
      if (!projected.success) { reply(response, 503); return; }
      reply(response, result.status === 'ok' ? 200 : 409, projected.data); return;
    }
    if (path === '/lecturer/logout') {
      const parsed = lecturerLogoutSchema.safeParse(await readJson(request, response));
      if (response.destroyed || response.writableEnded) return;
      if (!parsed.success) { reply(response, 400); return; }
      if (authorized.aborted || !sessions.logout(key)) { reply(response, 401); return; }
      response.setHeader('Set-Cookie', cookieName + '=' + attributes + '; Max-Age=0');
      reply(response, 204); return;
    }
    if (path === '/lecturer/lectures') {
      const parsed = lecturerRangeSchema.safeParse(query(url, ['from', 'to']));
      if (!parsed.success) { reply(response, 400); return; }
      const { from, to } = parsed.data;
      const span = Date.parse(to) - Date.parse(from);
      if (span <= 0) { reply(response, 400); return; }
      if (span > 31 * 86_400_000) { reply(response, 422); return; }
      const result = backend.list(parsed.data);
      if (result.status !== 'ok') { reply(response, result.status === 'limit' ? 422 : 503); return; }
      if (result.lectures.length > 100) { reply(response, 422); return; }
      const projected = lecturerLecturesSchema.safeParse({ lectures: result.lectures });
      if (!projected.success) { reply(response, 503); return; }
      if (projected.data.lectures.some((lecture) => lecture.startsAt < from || lecture.startsAt >= to)) {
        reply(response, 503); return;
      }
      projected.data.lectures.sort((a, b) => a.startsAt === b.startsAt ?
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.startsAt > b.startsAt ? -1 : 1);
      reply(response, 200, projected.data); return;
    }
    if (path === '/lecturer/attendance.csv') {
      const id = query(url, ['lectureId'])?.lectureId;
      if (!id?.trim() || Buffer.byteLength(id) > 512 || id.includes(String.fromCharCode(0))) {
        reply(response, 400); return;
      }
      const result = backend.exportCsv(id);
      if (result.status !== 'ok') {
        reply(response, result.status === 'missing' ? 404 : result.status === 'limit' ? 422 : 503); return;
      }
      if (Buffer.byteLength(result.csv) > 2 * 1024 * 1024) { reply(response, 422); return; }
      response.setHeader('Content-Type', 'text/csv; charset=utf-8');
      response.setHeader('Content-Disposition', 'attachment; filename="orfio-attendance.csv"');
      response.end(result.csv); return;
    }
    const parsed = lecturerLightSchema.safeParse(await readJson(request, response));
    if (response.destroyed || response.writableEnded) return;
    if (!parsed.success) { reply(response, 400); return; }
    if (authorized.aborted || !sessions.authorize(key)) { reply(response, 401); return; }
    const result = await hallRequest(parsed.data.state, authorized, response);
    if (authorized.aborted) { reply(response, 401); return; }
    reply(response, result.status === 'busy' || result.status === 'reconciliation_required' ? 409 :
      result.status === 'unavailable' ? 503 : 200, result);
  }

  const server = createServer({
    ...tls, minVersion: 'TLSv1.2', handshakeTimeout: 5000, maxHeaderSize: 8192,
    headersTimeout: 5000, requestTimeout: 5000, keepAliveTimeout: 3000, connectionsCheckingInterval: 1000,
  }, (request, response) => {
    const socket = request.socket;
    if (activeRequests.has(socket)) { socket.destroy(); return; }
    activeRequests.add(socket);
    // Bound each accepted response, including a stalled download consumer.
    // Unlike an idle timeout this deadline cannot be extended by slow reads.
    const deadline = setTimeout(() => socket.destroy(), responseDeadlineMs);
    deadline.unref();
    const release = () => {
      clearTimeout(deadline);
      activeRequests.delete(socket);
    };
    response.once('finish', release);
    response.once('close', release);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(self), on-device-speech-recognition=(self)');
    response.setHeader('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    void route(request, response).catch(() => {
      if (response.headersSent) response.destroy();
      else reply(response, 503);
    });
  });
  server.maxConnections = 16;
  server.maxRequestsPerSocket = 100;
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => { server.removeListener('error', reject); resolve(); });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Lecturer listener unavailable');
  const bound = new URL('https://127.0.0.1:' + address.port);
  host = bound.host;
  origin = bound.origin;
  let closing: Promise<void> | undefined;
  return {
    origin,
    close(): Promise<void> {
      if (closing) return closing;
      sessions.close();
      for (const socket of sockets) socket.destroy();
      closing = new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      return closing;
    },
  };
}
