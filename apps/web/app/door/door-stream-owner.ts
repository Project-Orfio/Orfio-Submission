// Exclusive ownership is origin/profile scoped. The server still enforces
// session authorization and replacement. Never use a timer-based lock lease.
interface DoorLockManager {
  request(name: string, options: { signal: AbortSignal }, callback: () => Promise<void>): Promise<void>;
}

export function ownDoorStream(manager: DoorLockManager, signal: AbortSignal, start: () => void): Promise<void> {
  return manager.request('orfio-door-feedback', { signal }, async () => {
    if (signal.aborted) return;
    start();
    if (!signal.aborted) {
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
    }
  });
}
