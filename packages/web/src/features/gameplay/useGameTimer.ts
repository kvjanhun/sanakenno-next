import { useEffect, useRef } from 'react';

export interface GameTimerApi {
  start: () => void;
  getElapsedMs: () => number;
  reset: () => void;
  restore: (elapsedMs: number) => void;
}

const DEFAULT_FLUSH_INTERVAL_MS = 15_000;

/**
 * Monotonic active play timer that accumulates only visible, focused foreground milliseconds.
 * Calling `restore(elapsedMs)` cleanly resets the active segment start so closed tabs,
 * backgrounded PWAs, and repeated blur/hidden transitions can never inflate or wipe time.
 */
export function useGameTimer(
  onSync?: (elapsedMs: number) => void,
  flushIntervalMs = DEFAULT_FLUSH_INTERVAL_MS,
): GameTimerApi {
  const accumulatedMs = useRef(0);
  const segmentStartedAt = useRef<number | null>(null);
  const isRunning = useRef(false);
  const onSyncRef = useRef(onSync);
  onSyncRef.current = onSync;

  const isDocumentHidden = (): boolean =>
    typeof document !== 'undefined' && document.hidden === true;

  const start = (): void => {
    isRunning.current = true;
    if (!isDocumentHidden() && segmentStartedAt.current === null) {
      segmentStartedAt.current = Date.now();
    }
  };

  const getElapsedMs = (): number => {
    if (segmentStartedAt.current !== null) {
      return accumulatedMs.current + Math.max(0, Date.now() - segmentStartedAt.current);
    }
    return accumulatedMs.current;
  };

  const reset = (): void => {
    accumulatedMs.current = 0;
    segmentStartedAt.current = null;
    isRunning.current = false;
  };

  const restore = (elapsedMs: number): void => {
    const safeElapsed = Number.isFinite(elapsedMs) && elapsedMs > 0 ? Math.floor(elapsedMs) : 0;
    accumulatedMs.current = safeElapsed;
    isRunning.current = true;
    segmentStartedAt.current = isDocumentHidden() ? null : Date.now();
  };

  useEffect(() => {
    const pause = (): void => {
      if (segmentStartedAt.current !== null) {
        const delta = Math.max(0, Date.now() - segmentStartedAt.current);
        accumulatedMs.current += delta;
        segmentStartedAt.current = null;
        onSyncRef.current?.(accumulatedMs.current);
      }
    };

    const resume = (): void => {
      if (isRunning.current && !isDocumentHidden() && segmentStartedAt.current === null) {
        segmentStartedAt.current = Date.now();
      }
    };

    const handleVisibility = (): void => {
      if (document.hidden) {
        pause();
      } else {
        resume();
      }
    };

    const flushPeriodic = (): void => {
      if (segmentStartedAt.current !== null && !isDocumentHidden()) {
        const now = Date.now();
        const delta = Math.max(0, now - segmentStartedAt.current);
        if (delta > 0) {
          accumulatedMs.current += delta;
          segmentStartedAt.current = now;
          onSyncRef.current?.(accumulatedMs.current);
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('blur', pause);
    window.addEventListener('focus', resume);
    window.addEventListener('pagehide', pause);
    const intervalId =
      flushIntervalMs > 0 ? window.setInterval(flushPeriodic, flushIntervalMs) : null;

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('blur', pause);
      window.removeEventListener('focus', resume);
      window.removeEventListener('pagehide', pause);
      if (intervalId !== null) {
        window.clearInterval(intervalId);
      }
    };
  }, [flushIntervalMs]);

  const api = useRef<GameTimerApi | null>(null);
  if (!api.current) {
    api.current = {
      start,
      getElapsedMs,
      reset,
      restore,
    };
  }
  return api.current;
}
