import {
  APP_VERSION,
  formatFinnishDate,
  groupVersionHistoryByMonth,
  VERSION_HISTORY,
} from '@sanakenno/shared';
import { ModalShell } from './ModalShell.js';

export interface VersionHistoryModalProps {
  show: boolean;
  onClose: () => void;
  onBack?: () => void;
}

const MONTH_GROUPS = groupVersionHistoryByMonth(VERSION_HISTORY);

/**
 * Public release history modal displaying player-facing CalVer updates grouped by Finnish month.
 */
export function VersionHistoryModal({
  show,
  onClose,
  onBack,
}: VersionHistoryModalProps): React.JSX.Element {
  return (
    <ModalShell
      show={show}
      title="Versiohistoria"
      titleId="version-history-modal-title"
      onClose={onClose}
      onBack={onBack}
      backLabel="Takaisin asetuksiin"
      headerMeta={
        <span
          className="font-mono text-xs font-medium tabular-nums px-2 py-0.5 rounded-md border"
          style={{
            backgroundColor: 'var(--color-bg-primary)',
            borderColor: 'var(--color-border)',
            color: 'var(--color-text-secondary)',
          }}
        >
          {APP_VERSION}
        </span>
      }
    >
      <div className="space-y-4">
        {MONTH_GROUPS.map((group) => (
          <section key={`${group.year}-${group.month}`} className="space-y-2">
            <h3
              className="text-xs font-semibold tracking-wide uppercase m-0"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              {group.label}
            </h3>

            <div className="space-y-2">
              {group.entries.map((entry) => (
                <article
                  key={entry.version}
                  data-testid={`version-entry-${entry.version}`}
                  className="p-3 rounded-xl space-y-1.5"
                  style={{ backgroundColor: 'var(--color-bg-secondary)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="font-mono text-[11px] font-semibold tabular-nums px-1.5 py-0.5 rounded-md border"
                      style={{
                        backgroundColor: 'var(--color-bg-primary)',
                        borderColor: 'var(--color-border)',
                        color: 'var(--color-accent)',
                      }}
                    >
                      {entry.version}
                    </span>
                    <time
                      dateTime={entry.date}
                      className="text-[11px] tabular-nums"
                      style={{ color: 'var(--color-text-tertiary)' }}
                    >
                      {formatFinnishDate(entry.date)}
                    </time>
                  </div>

                  <h4
                    className="text-xs font-semibold m-0 leading-snug"
                    style={{ color: 'var(--color-text-primary)' }}
                  >
                    {entry.title}
                  </h4>

                  <ul
                    className="list-disc m-0 pl-4 space-y-1 text-[11.5px] leading-relaxed"
                    style={{ color: 'var(--color-text-secondary)' }}
                  >
                    {entry.changes.map((change, idx) => (
                      <li key={idx}>{change}</li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </section>
        ))}
      </div>
    </ModalShell>
  );
}
