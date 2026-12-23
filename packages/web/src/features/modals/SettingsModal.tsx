import { useEffect, useState, type ReactNode } from 'react';
import { APP_VERSION, type ThemePreference } from '@sanakenno/shared';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  GitHubIcon,
  HistoryIcon,
  LinkIcon,
  MonitorIcon,
  MoonIcon,
  ScaleIcon,
  SmartphoneIcon,
  SunIcon,
  UserRoundPenIcon,
  type IconProps,
} from '../gameplay/icons.js';
import { PaletteSwatches } from '../theme/ThemeSelector.js';
import { usePaletteStore } from '../theme/usePaletteStore.js';
import { useThemePreferenceStore } from '../theme/useThemePreferenceStore.js';
import { useAuthStore } from '../player-sync/useAuthStore.js';
import { OPEN_LICENSES } from './licenses.js';
import { ModalShell } from './ModalShell.js';
import { NextPuzzleCountdown } from './NextPuzzleCountdown.js';
import { PrivacySection } from './PrivacySection.js';

export interface SettingsModalProps {
  show: boolean;
  onClose: () => void;
  onOpenSync?: () => void;
  onOpenVersionHistory?: () => void;
  sessionCount?: number;
  syncSlot?: ReactNode;
}

const THEME_CHOICES: readonly {
  id: ThemePreference;
  label: string;
  icon: (props: IconProps) => React.JSX.Element;
}[] = [
  { id: 'system', label: 'Automaattinen', icon: MonitorIcon },
  { id: 'light', label: 'Vaalea', icon: SunIcon },
  { id: 'dark', label: 'Tumma', icon: MoonIcon },
];

/**
 * Render a settings menu modal containing appearance, countdown, sync, and privacy/license options.
 */
export function SettingsModal({
  show,
  onClose,
  onOpenSync,
  onOpenVersionHistory,
  sessionCount = 1,
  syncSlot,
}: SettingsModalProps): React.JSX.Element {
  const themeId = usePaletteStore((s) => s.themeId);
  const setThemeId = usePaletteStore((s) => s.setThemeId);
  const preference = useThemePreferenceStore((s) => s.preference);
  const setPreference = useThemePreferenceStore((s) => s.setPreference);
  const scheme = useThemePreferenceStore((s) => s.resolvedScheme);

  const isLoggedIn = useAuthStore((s) => s.isLoggedIn);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    setIsOnline(navigator.onLine);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const cloudStatus: 'offline' | 'ready' | 'active' = !isOnline
    ? 'offline'
    : isLoggedIn
      ? 'active'
      : 'ready';

  useEffect(() => {
    if (!show) return;
    void useAuthStore.getState().refreshSessionCount();
  }, [show]);

  return (
    <ModalShell
      show={show}
      title="Asetukset"
      titleId="settings-modal-title"
      onClose={onClose}
      headerMeta={<NextPuzzleCountdown active={show} />}
    >
      <div className="space-y-4">
        <div className="space-y-1.5">
          <h3
            className="text-xs font-semibold tracking-wide uppercase"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            Ulkoasu
          </h3>

          <div
            className="@container space-y-2 p-2.5 rounded-xl"
            style={{ backgroundColor: 'var(--color-bg-secondary)' }}
          >
            <div role="radiogroup" aria-label="Väriteema" className="grid grid-cols-6 gap-1.5">
              <PaletteSwatches
                themeId={themeId}
                scheme={scheme}
                onSelect={setThemeId}
                itemRole="radio"
                compact
              />
            </div>

            <div
              role="radiogroup"
              aria-label="Teematila"
              className="grid grid-cols-2 @[17rem]:flex @[17rem]:flex-wrap gap-1.5"
            >
              {THEME_CHOICES.map((choice) => {
                const selected = choice.id === preference;
                const Icon = choice.icon;
                const isAuto = choice.id === 'system';
                return (
                  <button
                    key={choice.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={choice.label}
                    onClick={() => setPreference(choice.id)}
                    className={`${
                      isAuto
                        ? 'col-span-2 @[17rem]:flex-[1.5_0_auto] px-2'
                        : '@[17rem]:flex-[1_0_auto] px-1.5'
                    } flex items-center justify-center gap-1 rounded-lg border py-1.5 text-xs font-semibold whitespace-nowrap cursor-pointer transition-transform active:scale-95 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]`}
                    style={{
                      backgroundColor: selected ? 'var(--color-accent)' : 'var(--color-bg-primary)',
                      borderColor: selected ? 'var(--color-accent-faded)' : 'var(--color-border)',
                      color: selected ? 'var(--color-on-accent)' : 'var(--color-text-primary)',
                    }}
                  >
                    <Icon size={13} strokeWidth={2.5} className="shrink-0" />
                    <span>{choice.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <h3
            className="text-xs font-semibold tracking-wide uppercase"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            Synkronointi
          </h3>
          {syncSlot ?? (
            <div
              className="p-2.5 rounded-xl space-y-2.5"
              style={{ backgroundColor: 'var(--color-bg-secondary)' }}
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <div className="w-4 h-4 flex items-center justify-center shrink-0">
                    {cloudStatus === 'active' ? (
                      <span className="flex h-2 w-2 relative">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                      </span>
                    ) : cloudStatus === 'offline' ? (
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500" />
                    ) : (
                      <span
                        className="relative inline-flex rounded-full h-2 w-2"
                        style={{ backgroundColor: 'var(--color-text-tertiary)' }}
                      />
                    )}
                  </div>
                  <span
                    className={
                      cloudStatus === 'active'
                        ? 'text-[11px] font-semibold text-emerald-600 dark:text-emerald-400'
                        : cloudStatus === 'offline'
                          ? 'text-[11px] font-semibold text-amber-600 dark:text-amber-400'
                          : 'text-[11px] font-semibold'
                    }
                    style={
                      cloudStatus === 'ready' ? { color: 'var(--color-text-secondary)' } : undefined
                    }
                  >
                    {cloudStatus === 'active'
                      ? 'Pilvitallennus aktiivinen'
                      : cloudStatus === 'offline'
                        ? 'Ei yhteyttä — tallennettu tälle laitteelle'
                        : 'Pilvitallennus valmiina'}
                  </span>
                </div>
                <div
                  className="flex items-center gap-2 text-[11px]"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  <div className="w-4 h-4 flex items-center justify-center shrink-0">
                    <SmartphoneIcon
                      size={14}
                      style={{
                        color:
                          sessionCount > 1 ? 'var(--color-accent)' : 'var(--color-text-tertiary)',
                      }}
                    />
                  </div>
                  <span>
                    {sessionCount > 1
                      ? `Synkronoitu (${sessionCount} laitetta)`
                      : 'Käytössä vain tällä laitteella'}
                  </span>
                </div>
              </div>

              <p
                style={{
                  color: 'var(--color-text-secondary)',
                  fontSize: '0.72rem',
                  lineHeight: '1.35',
                }}
              >
                {sessionCount > 1
                  ? 'Pelitilanteesi ja tilastosi synkronoituvat automaattisesti yhdistettyjen laitteidesi välillä.'
                  : 'Pelitilanteesi tallentuu pilveen. Voit synkronoida edistymisesi toiselle laitteelle jakamalla koodin tai linkin.'}
              </p>

              <button
                type="button"
                onClick={onOpenSync}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg font-semibold text-xs cursor-pointer border-none"
                style={{
                  backgroundColor: 'var(--color-accent)',
                  color: 'var(--color-on-accent)',
                }}
              >
                <LinkIcon size={13} />
                <span>Hallitse synkronointia</span>
              </button>
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <h3
            className="text-xs font-semibold tracking-wide uppercase"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            Pelaa sovelluksena
          </h3>
          <div
            className="p-2.5 rounded-xl"
            style={{ backgroundColor: 'var(--color-bg-secondary)' }}
          >
            <ul
              className="space-y-2 pl-0 m-0 list-none text-[0.72rem] leading-relaxed"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              <li className="flex items-start gap-1.5">
                <SmartphoneIcon
                  size={13}
                  className="shrink-0 mt-0.5"
                  style={{ color: 'var(--color-accent)' }}
                />
                <span>
                  Voit asentaa Sanakennon sovelluksena kotinäytöllesi selaimesi valikon kautta
                  (&quot;Lisää kotinäytölle&quot; tai &quot;Asenna sovellus&quot;).
                </span>
              </li>
              <li className="flex items-start gap-1.5">
                <SmartphoneIcon
                  size={13}
                  className="shrink-0 mt-0.5"
                  style={{ color: 'var(--color-accent)' }}
                />
                <span>
                  Jo ladattua peliä voi pelata ilman internet-yhteyttä. Uuden pelin lataaminen tai
                  edistymisen synkronointi vaatii internetyhteyden.
                </span>
              </li>
            </ul>
          </div>
        </div>

        <div
          data-testid="settings-footer-card"
          className="p-2.5 rounded-xl space-y-1.5"
          style={{ backgroundColor: 'var(--color-bg-secondary)' }}
        >
          <PrivacySection />

          <details
            className="group rounded-lg border"
            style={{
              backgroundColor: 'var(--color-bg-primary)',
              borderColor: 'var(--color-border)',
            }}
          >
            <summary
              className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg cursor-pointer text-left list-none [&::-webkit-details-marker]:hidden focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]"
              style={{ color: 'var(--color-text-primary)' }}
            >
              <span className="flex items-center gap-2 min-w-0">
                <ScaleIcon
                  size={14}
                  className="shrink-0"
                  style={{ color: 'var(--color-accent)' }}
                />
                <span className="text-xs font-medium truncate">Lisenssit</span>
              </span>
              <ChevronDownIcon
                size={14}
                strokeWidth={2.5}
                className="shrink-0 transition-transform duration-150 group-open:rotate-180"
                style={{ color: 'var(--color-text-tertiary)' }}
              />
            </summary>

            <div
              id="settings-licenses-panel"
              className="px-3 pb-2.5 pt-2 space-y-2 border-t"
              style={{ borderColor: 'var(--color-border)' }}
            >
              <p className="text-[10px] m-0" style={{ color: 'var(--color-text-secondary)' }}>
                Sanakenno käyttää seuraavia avoimen lähdekoodin kirjastoja ja aineistoja:
              </p>
              <div className="space-y-1">
                {OPEN_LICENSES.map((entry) => (
                  <div
                    key={entry.name}
                    className="flex items-center justify-between gap-4 py-1.5 border-b last:border-b-0"
                    style={{
                      borderColor: 'color-mix(in srgb, var(--color-border) 40%, transparent)',
                    }}
                  >
                    <div className="min-w-0 flex-1 flex items-baseline gap-1.5">
                      <a
                        href={entry.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-[10.5px] truncate hover:underline"
                        style={{ color: 'var(--color-text-primary)' }}
                      >
                        {entry.name}
                      </a>
                      <span
                        className="text-[8.5px] truncate"
                        style={{ color: 'var(--color-text-tertiary)' }}
                      >
                        {entry.copyright}
                      </span>
                    </div>
                    <span
                      className="font-mono text-[7.5px] font-bold tracking-wide shrink-0 opacity-80"
                      style={{ color: 'var(--color-accent)' }}
                    >
                      {entry.license}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </details>

          <button
            type="button"
            data-testid="open-version-history-button"
            onClick={onOpenVersionHistory}
            className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border cursor-pointer text-left transition-opacity hover:opacity-85 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]"
            style={{
              backgroundColor: 'var(--color-bg-primary)',
              borderColor: 'var(--color-border)',
              color: 'var(--color-text-primary)',
            }}
          >
            <span className="flex items-center gap-2 min-w-0">
              <HistoryIcon
                size={14}
                className="shrink-0"
                style={{ color: 'var(--color-accent)' }}
              />
              <span className="text-xs font-medium truncate">Versiohistoria</span>
            </span>
            <span className="flex items-center gap-1 shrink-0">
              <span
                className="font-mono text-[11px] tabular-nums"
                style={{ color: 'var(--color-text-tertiary)' }}
              >
                {APP_VERSION}
              </span>
              <ChevronRightIcon
                size={14}
                strokeWidth={2.5}
                className="shrink-0"
                style={{ color: 'var(--color-text-tertiary)' }}
              />
            </span>
          </button>

          <div className="grid grid-cols-2 gap-1.5">
            <a
              href="https://erez.ac"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-xs font-medium no-underline transition-opacity hover:opacity-85 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]"
              style={{
                backgroundColor: 'var(--color-bg-primary)',
                borderColor: 'var(--color-border)',
                color: 'var(--color-text-primary)',
              }}
            >
              <span className="flex items-center gap-2 min-w-0">
                <UserRoundPenIcon
                  size={14}
                  className="shrink-0"
                  style={{ color: 'var(--color-accent)' }}
                />
                <span className="truncate">erez.ac</span>
              </span>
              <ExternalLinkIcon
                size={12}
                className="shrink-0"
                style={{ color: 'var(--color-text-tertiary)' }}
              />
            </a>
            <a
              href="https://github.com/kvjanhun/sanakenno.fi"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-xs font-medium no-underline transition-opacity hover:opacity-85 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]"
              style={{
                backgroundColor: 'var(--color-bg-primary)',
                borderColor: 'var(--color-border)',
                color: 'var(--color-text-primary)',
              }}
            >
              <span className="flex items-center gap-2 min-w-0">
                <GitHubIcon
                  size={14}
                  className="shrink-0"
                  style={{ color: 'var(--color-accent)' }}
                />
                <span className="truncate">GitHub</span>
              </span>
              <ExternalLinkIcon
                size={12}
                className="shrink-0"
                style={{ color: 'var(--color-text-tertiary)' }}
              />
            </a>
          </div>
        </div>
      </div>
    </ModalShell>
  );
}
