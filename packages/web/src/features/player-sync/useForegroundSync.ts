import { useEffect, useRef } from 'react';
import { useAuthStore } from './useAuthStore.js';

export const FOREGROUND_SYNC_MIN_INTERVAL_MS = 60_000;

/**
 * Installed-PWA continuity hook:
 * - Triggers a throttled (`>= 60s`) pull-and-merge whenever the app returns to the foreground.
 * - Flushes any queued offline progress immediately when network connectivity returns.
 */
export function useForegroundSync(minIntervalMs = FOREGROUND_SYNC_MIN_INTERVAL_MS): void {
  const lastPullAtRef = useRef<number>(0);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const handleVisibilityChange = (): void => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (lastPullAtRef.current > 0 && now - lastPullAtRef.current < minIntervalMs) {
        return;
      }
      lastPullAtRef.current = now;
      void useAuthStore
        .getState()
        .pullAndMerge()
        .catch(() => undefined);
    };

    const handleOnline = (): void => {
      void useAuthStore.getState().flushPendingSync();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
    };
  }, [minIntervalMs]);
}
