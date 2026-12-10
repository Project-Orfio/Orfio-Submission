import { createHash, randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';

const maxTablets = 2;
const codeLifetimeMs = 120_000;
const sessionLifetimeMs = 28_800_000;
const pairingCodePattern = /^[A-Za-z0-9_-]{22}$/;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

interface Session {
  expiresAt: number;
  timer: NodeJS.Timeout;
  stream?: AbortController;
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

// In-memory lifecycle for the future door-only HTTPS process. Routes still
// need to enforce origin, body size, rate limits and socket limits.
export class DoorSessions {
  private readonly pairingCodes = new Map<string, number>();
  private readonly sessions = new Map<string, Session>();
  private readonly labels = new Map<string, string>();
  private stopped = false;

  constructor(private readonly now = () => performance.now()) {}

  createCode(): string | undefined {
    const now = this.now();
    for (const [key, expiresAt] of this.pairingCodes) {
      if (expiresAt <= now) this.pairingCodes.delete(key);
    }
    if (this.stopped || this.pairingCodes.size >= maxTablets) return;
    const code = randomBytes(16).toString('base64url');
    this.pairingCodes.set(digest(code), now + codeLifetimeMs);
    return code;
  }

  pair(code: string): { token: string; label: string } | undefined {
    if (this.stopped || !pairingCodePattern.test(code)) return;
    const now = this.now();
    const codeKey = digest(code);
    const expiresAt = this.pairingCodes.get(codeKey);
    if (expiresAt === undefined || expiresAt <= now) {
      this.pairingCodes.delete(codeKey);
      return;
    }
    if (this.sessions.size >= maxTablets) return;

    const token = randomBytes(32).toString('base64url');
    const key = digest(token);
    const label = randomBytes(8).toString('base64url');
    this.pairingCodes.delete(codeKey);
    const timer = setTimeout(() => this.revoke(label), sessionLifetimeMs);
    timer.unref();
    this.sessions.set(key, { expiresAt: now + sessionLifetimeMs, timer });
    this.labels.set(label, key);
    return { token, label };
  }

  isActive(token: string): boolean {
    return this.activeSession(token) !== undefined;
  }

  openStream(token: string): { signal: AbortSignal; release: () => void } | undefined {
    const session = this.activeSession(token);
    if (!session) return;
    const previous = session.stream;
    const controller = new AbortController();
    session.stream = controller;
    previous?.abort();
    return {
      signal: controller.signal,
      release: () => {
        if (session.stream === controller) session.stream = undefined;
      },
    };
  }

  list(): string[] {
    return Array.from(this.labels.keys());
  }

  revoke(label: string): void {
    const key = this.labels.get(label);
    if (!key) return;
    const session = this.sessions.get(key);
    this.labels.delete(label);
    this.sessions.delete(key);
    if (!session) return;
    clearTimeout(session.timer);
    session.stream?.abort();
  }

  close(): void {
    this.stopped = true;
    this.pairingCodes.clear();
    for (const label of this.labels.keys()) this.revoke(label);
  }

  private activeSession(token: string): Session | undefined {
    if (!tokenPattern.test(token)) return;
    const session = this.sessions.get(digest(token));
    if (session && session.expiresAt > this.now()) return session;
  }
}
