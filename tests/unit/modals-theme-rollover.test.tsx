import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_THEME_ID,
  STATS_STORAGE_KEY,
  type PlayerStats,
} from '../../packages/shared/src/index.js';
import { getRawStorage, saveToStorage } from '../../packages/web/src/features/gameplay/storage.js';
import {
  msUntilMidnight,
  useMidnightRollover,
} from '../../packages/web/src/features/gameplay/useMidnightRollover.js';
import { useUiStore } from '../../packages/web/src/features/gameplay/useUiStore.js';
import { NextPuzzleCountdown } from '../../packages/web/src/features/modals/NextPuzzleCountdown.js';
import { RulesModal } from '../../packages/web/src/features/modals/RulesModal.js';
import { SettingsModal } from '../../packages/web/src/features/modals/SettingsModal.js';
import { StatsModal } from '../../packages/web/src/features/modals/StatsModal.js';
import { useAuthStore } from '../../packages/web/src/features/player-sync/useAuthStore.js';
import { ThemeSelector } from '../../packages/web/src/features/theme/ThemeSelector.js';
import { ThemeToggle } from '../../packages/web/src/features/theme/ThemeToggle.js';
import {
  PALETTE_STORAGE_KEY,
  THEME_ID_STORAGE_KEY,
  usePaletteStore,
} from '../../packages/web/src/features/theme/usePaletteStore.js';
import {
  THEME_PREFERENCE_STORAGE_KEY,
  THEME_STORAGE_KEY,
  useThemePreferenceStore,
} from '../../packages/web/src/features/theme/useThemePreferenceStore.js';

function RolloverHarness({ onRollover }: { onRollover: () => void }) {
  useMidnightRollover({ onRollover, intervalMs: 5_000 });
  return <div data-testid="rollover-harness" />;
}

describe('Theme & Palette Stores, Midnight Rollover, and Settings/Stats/Rules Modals', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useUiStore.getState().resetUi();
    usePaletteStore.getState().setLocal(DEFAULT_THEME_ID);
    useThemePreferenceStore.getState().setLocal('system');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('updates data-palette and data-theme DOM attributes and persists to localStorage keys', () => {
    expect(document.documentElement.getAttribute('data-palette')).toBe('hehku');
    expect(document.documentElement.getAttribute('data-theme')).toBeNull();

    act(() => {
      usePaletteStore.getState().setThemeId('meri');
    });
    expect(document.documentElement.getAttribute('data-palette')).toBe('meri');
    expect(JSON.parse(getRawStorage(THEME_ID_STORAGE_KEY) ?? '""')).toBe('meri');
    expect(getRawStorage(PALETTE_STORAGE_KEY)).toBeNull();

    act(() => {
      useThemePreferenceStore.getState().setPreference('dark');
    });
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(JSON.parse(getRawStorage(THEME_PREFERENCE_STORAGE_KEY) ?? '""')).toBe('dark');
    expect(getRawStorage(THEME_STORAGE_KEY)).toBeNull();

    act(() => {
      useThemePreferenceStore.getState().setPreference('light');
    });
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    act(() => {
      useThemePreferenceStore.getState().setPreference('system');
    });
    expect(document.documentElement.getAttribute('data-theme')).toBeNull();
  });

  it('switches palettes and themes via ThemeSelector, ThemeToggle, and SettingsModal', () => {
    render(
      <div>
        <ThemeSelector />
        <ThemeToggle />
        <SettingsModal show={true} onClose={() => {}} />
      </div>,
    );

    // Palette names are accessible via aria-label on radio/menuitemradio, not rendered visually
    expect(screen.queryByText('Hehku')).not.toBeInTheDocument();
    expect(screen.queryByText('Metsä')).not.toBeInTheDocument();

    // Open ThemeSelector menu and select Metsä
    fireEvent.click(screen.getByRole('button', { name: 'Valitse väriteema' }));
    expect(screen.queryByText('Metsä')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Metsä' }));
    expect(usePaletteStore.getState().themeId).toBe('metsa');
    expect(document.documentElement.getAttribute('data-palette')).toBe('metsa');

    // Toggle theme via ThemeToggle
    fireEvent.click(screen.getByRole('button', { name: 'Vaihda tummaan teemaan' }));
    expect(useThemePreferenceStore.getState().preference).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    // Switch palette and theme via SettingsModal radio controls
    fireEvent.click(screen.getByRole('radio', { name: 'Yö' }));
    expect(usePaletteStore.getState().themeId).toBe('yo');
    expect(document.documentElement.getAttribute('data-palette')).toBe('yo');

    fireEvent.click(screen.getByRole('radio', { name: 'Vaalea' }));
    expect(useThemePreferenceStore.getState().preference).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    expect(screen.queryByRole('radio', { name: 'Laite' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Automaattinen' }));
    expect(useThemePreferenceStore.getState().preference).toBe('system');
    expect(document.documentElement.getAttribute('data-theme')).toBeNull();
  });

  it('renders SettingsModal with single sync management button and dual cloud/device indicator', () => {
    useAuthStore.setState({ isLoggedIn: true });
    const onOpenSync = vi.fn();
    const { rerender } = render(
      <SettingsModal show={true} onClose={() => {}} onOpenSync={onOpenSync} sessionCount={1} />,
    );

    expect(screen.getByText('Pilvitallennus aktiivinen')).toBeInTheDocument();
    expect(screen.getByText('Käytössä vain tällä laitteella')).toBeInTheDocument();
    expect(screen.queryByText('Synkronoi tämä laite')).not.toBeInTheDocument();
    expect(screen.queryByText('Yhdistä olemassa olevaan tiliin')).not.toBeInTheDocument();

    const manageBtn = screen.getByRole('button', { name: 'Hallitse synkronointia' });
    expect(manageBtn).toBeInTheDocument();
    fireEvent.click(manageBtn);
    expect(onOpenSync).toHaveBeenCalledTimes(1);

    // When linked across multiple devices (sessionCount = 2)
    rerender(
      <SettingsModal show={true} onClose={() => {}} onOpenSync={onOpenSync} sessionCount={2} />,
    );
    expect(screen.getByText('Synkronoitu (2 laitetta)')).toBeInTheDocument();
  });

  it('detects Europe/Helsinki midnight rollover on timer/interval and visibilitychange', () => {
    vi.useFakeTimers();
    // 2026-04-01 23:59:50 in Europe/Helsinki (EEST = UTC+3 -> 20:59:50Z)
    vi.setSystemTime(new Date('2026-04-01T20:59:50.000Z'));

    expect(msUntilMidnight(new Date())).toBe(10_000);

    const onRollover = vi.fn();
    render(<RolloverHarness onRollover={onRollover} />);
    expect(onRollover).not.toHaveBeenCalled();

    // Advance 12 seconds across Helsinki midnight (00:00:02 on 2026-04-02)
    act(() => {
      vi.advanceTimersByTime(12_000);
    });
    expect(onRollover).toHaveBeenCalledTimes(1);

    // Simulate next day crossing while tab is hidden and then becoming visible
    vi.setSystemTime(new Date('2026-04-02T21:05:00.000Z')); // 2026-04-03 00:05:00 in Helsinki
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(onRollover).toHaveBeenCalledTimes(2);
  });

  it('ticks NextPuzzleCountdown live every second, highlights under 30 minutes, and pauses when inactive', () => {
    vi.useFakeTimers();
    // 2026-04-01 23:29:59 in Europe/Helsinki (EEST = UTC+3 -> 20:29:59Z) -> 00:30:01 remaining
    vi.setSystemTime(new Date('2026-04-01T20:29:59.000Z'));

    const { rerender } = render(<NextPuzzleCountdown active={true} />);
    const timeEl = screen.getByText('00:30:01');
    expect(timeEl).toHaveStyle({ color: 'var(--color-text-primary)' });

    // Advance 2 seconds -> 00:29:59 remaining (below 30 minutes -> accent color)
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(screen.getByText('00:29:59')).toHaveStyle({ color: 'var(--color-accent)' });

    // Pause ticking when inactive
    rerender(<NextPuzzleCountdown active={false} />);
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(screen.getByText('00:29:59')).toBeInTheDocument();
  });

  it('renders StatsModal with computed streaks, rank distribution, no-hint stats, and RulesModal live countdown', () => {
    vi.useFakeTimers();
    // 2026-04-01 22:15:30 in Europe/Helsinki (EEST = UTC+3 -> 19:15:30Z) -> 01:44:30 remaining
    vi.setSystemTime(new Date('2026-04-01T19:15:30.000Z'));

    const sampleStats: PlayerStats = {
      version: 1,
      records: [
        {
          puzzle_number: 1,
          date: '2026-04-01',
          best_rank: 'Onnistuja',
          best_score: 15,
          max_score: 50,
          words_found: 5,
          hints_used: 0,
          elapsed_ms: 45_000,
          longest_word: 'kana',
          pangrams_found: 0,
          best_no_hint_score: 15,
        },
        {
          puzzle_number: 2,
          date: '2026-04-02',
          best_rank: 'Ällistyttävä',
          best_score: 40,
          max_score: 50,
          words_found: 9,
          hints_used: 0,
          elapsed_ms: 60_000,
          longest_word: 'kansallinen',
          pangrams_found: 1,
          best_no_hint_score: 40,
        },
      ],
    };
    saveToStorage(STATS_STORAGE_KEY, sampleStats);

    const onShare = vi.fn();
    render(
      <div>
        <StatsModal show={true} onClose={() => {}} onShare={onShare} />
        <RulesModal show={true} onClose={() => {}} />
      </div>,
    );

    expect(screen.getByText('Pelattuja pelejä')).toBeInTheDocument();
    expect(
      screen
        .getByRole('tablist', { name: 'Tilastojen välilehdet' })
        .closest('[data-modal-subheader]'),
    ).not.toBeNull();
    expect(screen.getByText('Pisin putki')).toBeInTheDocument();
    expect(screen.getByText('kansallinen')).toBeInTheDocument();
    expect(screen.getByText('14')).toBeInTheDocument(); // 5 + 9 words found
    expect(screen.getByText('80 %')).toBeInTheDocument(); // 40/50 highest no-hint percentage
    expect(screen.getByText('Saavutetut tasot')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Jaa tulos' }));
    expect(onShare).toHaveBeenCalledTimes(1);

    expect(screen.getByText('Pelin säännöt')).toBeInTheDocument();
    const rulesDialog = screen.getByRole('dialog', { name: 'Pelin säännöt' });
    expect(rulesDialog.querySelector('[data-modal-header]')?.textContent).toContain(
      'Seuraava kenno: 01:44:30',
    );
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(rulesDialog.querySelector('[data-modal-header]')?.textContent).toContain(
      'Seuraava kenno: 01:44:29',
    );

    expect(screen.getByText('palo-ovi')).toBeInTheDocument();
    expect(screen.getByText('Matriisi:')).toBeInTheDocument();
    expect(screen.getByText('Vihjeet:')).toBeInTheDocument();
    expect(screen.getByText(/alkupareille/)).toBeInTheDocument();
    expect(screen.queryByText(/Yleiskuva/)).not.toBeInTheDocument();
  });

  it('renders SettingsModal open licenses accordion and lists Kotus, Zod, and core libraries', async () => {
    render(<SettingsModal show={true} onClose={() => {}} />);

    // Initial focus moves to dialog container rather than the Sulje button, and headerMeta shows Seuraava kenno
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('dialog'));
    });
    expect(screen.getByText(/Seuraava kenno:/).closest('[data-modal-header]')).not.toBeNull();

    const licensesSummary = screen.getByText('Lisenssit').closest('summary')!;
    const licensesDetails = licensesSummary.closest('details')!;
    expect(licensesDetails.open).toBe(false);

    fireEvent.click(licensesSummary);
    expect(licensesDetails.open).toBe(true);
    expect(
      screen.getByText('Sanakenno käyttää seuraavia avoimen lähdekoodin kirjastoja ja aineistoja:'),
    ).toBeInTheDocument();
    expect(screen.getByText('Kotus (Nykysuomen sanalista)')).toBeInTheDocument();
    expect(screen.getByText('CC BY 4.0')).toBeInTheDocument();
    expect(screen.getByText('Zod')).toBeInTheDocument();
    expect(screen.getByText('Argon2')).toBeInTheDocument();
    expect(screen.getByText('libSQL (@libsql/client)')).toBeInTheDocument();
  });
});
