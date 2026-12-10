import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { performance } from 'node:perf_hooks';

const codeLifetimeMs = 120_000;
const idleLifetimeMs = 30 * 60_000;
const absoluteLifetimeMs = 4 * 60 * 60_000;

type PairResult =
  | { status: 'paired'; token: string }
  | { status: 'invalid' | 'occupied' };

interface Session {
  hash: Buffer;
  absoluteDeadline: number;
  idleDeadline: number;
  controller: AbortController;
  timer?: ReturnType<typeof setTimeout>;
}

function hash(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

function validSecret(value: string, length: number): boolean {
  return value.length === length && !/[^A-Za-z0-9_-]/.test(value);
}

/**
 * Single local lecturer role. No student-door token sharing or persistence.
 * Only the local operator channel may issue codes or forcibly revoke access.
 * HTTP origin, cookie, rate and request validation belong to the listener.
 * An authorized session is not hardware readiness.
 */
export class LecturerSessions {
  private pending?: { hash: Buffer; deadline: number };
  private session?: Session;
  private stopped = false;

  constructor(private readonly now = () => performance.now()) {}

  issueCode(): string | undefined {
    this.expire();
    if (this.stopped || this.session || this.pending) return;
    const code = randomBytes(16).toString('base64url');
    this.pending = { hash: hash(code), deadline: this.now() + codeLifetimeMs };
    return code;
  }

  pair(code: string): PairResult {
    this.expire();
    if (this.stopped || !validSecret(code, 22)) return { status: 'invalid' };
    if (this.session) return { status: 'occupied' };
    if (!this.pending || !timingSafeEqual(this.pending.hash, hash(code))) {
      return { status: 'invalid' };
    }

    this.pending = undefined;
    const token = randomBytes(32).toString('base64url');
    const now = this.now();
    const session: Session = {
      hash: hash(token),
      absoluteDeadline: now + absoluteLifetimeMs,
      idleDeadline: now + idleLifetimeMs,
      controller: new AbortController(),
    };
    this.session = session;
    this.schedule(session);
    return { status: 'paired', token };
  }

  /** An authenticated request renews idle time but never absolute lifetime. */
  authorize(token: string): AbortSignal | undefined {
    const session = this.lookup(token);
    if (!session) return;
    session.idleDeadline = this.now() + idleLifetimeMs;
    this.schedule(session);
    return session.controller.signal;
  }

  /** Logout requires a matching token and does not refresh idle time. */
  logout(token: string): boolean {
    if (!this.lookup(token)) return false;
    this.revoke();
    return true;
  }

  /** Local revoke invalidates both pending code and active session. */
  revoke(): void {
    this.pending = undefined;
    const session = this.session;
    this.session = undefined;
    if (!session) return;
    clearTimeout(session.timer);
    session.controller.abort();
  }

  close(): void {
    this.stopped = true;
    this.revoke();
  }

  private lookup(token: string): Session | undefined {
    this.expire();
    if (!this.stopped && validSecret(token, 43) && this.session &&
        timingSafeEqual(this.session.hash, hash(token))) {
      return this.session;
    }
  }

  private expire(): void {
    const now = this.now();
    if (this.pending && now >= this.pending.deadline) this.pending = undefined;
    if (this.session && now >= Math.min(this.session.idleDeadline, this.session.absoluteDeadline)) {
      this.revoke();
    }
  }

  private schedule(session: Session): void {
    clearTimeout(session.timer);
    const remaining = Math.min(session.idleDeadline, session.absoluteDeadline) - this.now();
    session.timer = setTimeout(() => {
      // Ignore a callback belonging to a retired session.
      if (this.session !== session) return;
      this.expire();
      if (this.session === session) this.schedule(session);
    }, Math.max(1, Math.ceil(remaining)));
    session.timer.unref();
  }
}
