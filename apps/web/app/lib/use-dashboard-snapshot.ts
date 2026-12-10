'use client';

import { dashboardSnapshotSchema } from '@orfio/contracts';
import type { DashboardSnapshot } from '@orfio/contracts';
import { useEffect, useRef, useState } from 'react';

export type ConnectionState = 'loading' | 'current' | 'offline' | 'error';

const refreshInterval = 5000;

export function useDashboardSnapshot() {
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [connection, setConnection] = useState<ConnectionState>('loading');
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useRef<(() => void) | null>(null);

  useEffect(() => {
    let timer: number | undefined;
    let request: AbortController | undefined;

    function pause() {
      window.clearTimeout(timer);
      request?.abort();
      request = undefined;
    }

    function onOffline() {
      pause();
      setRefreshing(false);
      setConnection('offline');
    }

    async function read(manual = false) {
      if (document.hidden) return;
      if (!navigator.onLine) {
        onOffline();
        return;
      }
      if (manual) setRefreshing(true);
      if (request) return;

      window.clearTimeout(timer);
      const current = new AbortController();
      request = current;
      const timeout = window.setTimeout(() => current.abort(), refreshInterval);
      try {
        const response = await fetch('/dashboard/snapshot', { cache: 'no-store', signal: current.signal });
        if (request !== current) return;
        if (response.status === 504) {
          setConnection('offline');
        } else if (!response.ok) {
          setConnection('error');
        } else {
          const result = dashboardSnapshotSchema.safeParse(await response.json());
          if (request !== current) return;
          if (result.success) {
            setSnapshot(result.data);
            setConnection('current');
          } else {
            setConnection('error');
          }
        }
      } catch (error) {
        if (request === current) setConnection(error instanceof SyntaxError ? 'error' : 'offline');
      } finally {
        window.clearTimeout(timeout);
        if (request === current) {
          request = undefined;
          setRefreshing(false);
          timer = window.setTimeout(read, refreshInterval);
        }
      }
    }

    function onOnline() {
      void read();
    }

    function onVisibilityChange() {
      if (document.hidden) {
        pause();
        setRefreshing(false);
      } else onOnline();
    }

    refresh.current = () => { void read(true); };
    void read();
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);

    return () => {
      pause();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      refresh.current = null;
    };
  }, []);

  return { snapshot, connection, refreshing, refresh: () => refresh.current?.() };
}
