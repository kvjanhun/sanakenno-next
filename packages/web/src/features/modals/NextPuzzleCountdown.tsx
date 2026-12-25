import { useEffect, useState } from 'react';
import { msUntilMidnight } from '../gameplay/useMidnightRollover.js';

export interface NextPuzzleCountdownProps {
  active: boolean;
}

function formatTimeRemaining(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
}

/**
 * Compact live countdown badge to the next Europe/Helsinki daily puzzle,
 * shared by SettingsModal and RulesModal header bars.
 */
export function NextPuzzleCountdown({ active }: NextPuzzleCountdownProps): React.JSX.Element {
  const [msRemaining, setMsRemaining] = useState<number>(() => msUntilMidnight());

  useEffect(() => {
    if (!active) return;

    const updateTimer = () => {
      setMsRemaining(msUntilMidnight());
    };

    updateTimer();
    const interval = window.setInterval(updateTimer, 1000);
    return () => window.clearInterval(interval);
  }, [active]);

  return (
    <div
      className="text-[10.5px] sm:text-[11px] leading-none px-1.5 sm:px-2 py-1 rounded-md border whitespace-nowrap"
      style={{
        backgroundColor: 'var(--color-bg-primary)',
        borderColor: 'var(--color-border)',
        color: 'var(--color-text-secondary)',
      }}
    >
      Seuraava kenno:{' '}
      <span
        className="font-bold font-mono tabular-nums"
        style={{
          color: msRemaining < 30 * 60 * 1000 ? 'var(--color-accent)' : 'var(--color-text-primary)',
        }}
      >
        {formatTimeRemaining(msRemaining)}
      </span>
    </div>
  );
}
