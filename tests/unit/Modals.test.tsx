import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArchiveResponse } from '@sanakenno/shared';
import { ArchiveModal } from '../../packages/web/src/features/modals/ArchiveModal.js';
import { ModalShell } from '../../packages/web/src/features/modals/ModalShell.js';
import { NextPuzzleCountdown } from '../../packages/web/src/features/modals/NextPuzzleCountdown.js';
import { PuzzleWordsModal } from '../../packages/web/src/features/modals/PuzzleWordsModal.js';
import { SettingsModal } from '../../packages/web/src/features/modals/SettingsModal.js';
import { isPuzzleRevealed } from '../../packages/web/src/features/gameplay/storage.js';
import { useAuthStore } from '../../packages/web/src/features/player-sync/useAuthStore.js';
import { useThemePreferenceStore } from '../../packages/web/src/features/theme/useThemePreferenceStore.js';

describe('SettingsModal, ModalShell native <dialog>, and live OS theme reactivity', () => {
  const originalOnLineDescriptor = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine');

  function setOnlineStatus(online: boolean) {
    Object.defineProperty(Navigator.prototype, 'onLine', {
      configurable: true,
      get: () => online,
    });
  }

  beforeEach(() => {
    localStorage.clear();
    setOnlineStatus(true);
    useAuthStore.setState({ isLoggedIn: true, sessionCount: 1 });
  });

  afterEach(() => {
    if (originalOnLineDescriptor) {
      Object.defineProperty(Navigator.prototype, 'onLine', originalOnLineDescriptor);
    }
    vi.restoreAllMocks();
  });

  it('renders distinct active, offline, and online-guest cloud sync statuses in SettingsModal', () => {
    const { rerender } = render(<SettingsModal show={true} onClose={() => {}} />);

    expect(screen.getByText('Pilvitallennus aktiivinen')).toBeInTheDocument();

    act(() => {
      setOnlineStatus(false);
      window.dispatchEvent(new Event('offline'));
    });

    expect(screen.getByText('Ei yhteyttä — tallennettu tälle laitteelle')).toBeInTheDocument();
    expect(screen.queryByText('Pilvitallennus aktiivinen')).not.toBeInTheDocument();

    act(() => {
      setOnlineStatus(true);
      window.dispatchEvent(new Event('online'));
    });

    expect(screen.getByText('Pilvitallennus aktiivinen')).toBeInTheDocument();

    act(() => {
      useAuthStore.setState({ isLoggedIn: false });
    });
    rerender(<SettingsModal show={true} onClose={() => {}} />);

    expect(screen.getByText('Pilvitallennus valmiina')).toBeInTheDocument();
    expect(
      screen.queryByText('Ei yhteyttä — tallennettu tälle laitteelle'),
    ).not.toBeInTheDocument();
  });

  it('PuzzleWordsModal only sets revealed_<slot> and triggers syncRevealedPuzzle when word data actually loads, never on fetch error', async () => {
    const syncRevealedSpy = vi
      .spyOn(useAuthStore.getState(), 'syncRevealedPuzzle')
      .mockResolvedValue();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            puzzle_number: 42,
            display_number: 42,
            center: 'a',
            letters: ['e', 'i', 'k', 'l', 'n', 's'],
            words: ['kana', 'sana'],
            word_count: 2,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    const failedClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = render(
      <QueryClientProvider client={failedClient}>
        <PuzzleWordsModal show={true} puzzleNumber={42} onClose={() => {}} />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Sanalistaa ei voitu ladata.')).toBeInTheDocument();
    });
    expect(isPuzzleRevealed(42)).toBe(false);
    expect(syncRevealedSpy).not.toHaveBeenCalled();
    unmount();

    const okClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={okClient}>
        <PuzzleWordsModal show={true} puzzleNumber={42} onClose={() => {}} />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('kana')).toBeInTheDocument();
    });
    expect(isPuzzleRevealed(42)).toBe(true);
    expect(syncRevealedSpy).toHaveBeenCalledWith(42);
    syncRevealedSpy.mockRestore();
    fetchSpy.mockRestore();
  });

  it('opens ModalShell as a native <dialog>, handles cancel (Escape) and backdrop click, ignores drag-out clicks, and preserves input focus across re-renders', () => {
    const onClose1 = vi.fn();
    const { rerender } = render(
      <ModalShell show={true} title="Testidialogi" titleId="test-dlg-title" onClose={onClose1}>
        <input aria-label="Sisäinen kenttä" />
      </ModalShell>,
    );

    const dialog = screen.getByRole('dialog') as HTMLDialogElement;
    expect(dialog.tagName).toBe('DIALOG');
    expect(dialog).toHaveAttribute('open');
    expect(document.activeElement).toBe(dialog);

    // Focus input inside modal, then re-render with a brand new onClose identity -> focus must NOT be stolen
    const input = screen.getByLabelText('Sisäinen kenttä');
    input.focus();
    expect(document.activeElement).toBe(input);

    const onClose2 = vi.fn();
    rerender(
      <ModalShell show={true} title="Testidialogi" titleId="test-dlg-title" onClose={onClose2}>
        <input aria-label="Sisäinen kenttä" />
      </ModalShell>,
    );
    expect(document.activeElement).toBe(input);

    // Drag selection starting inside the modal and releasing on the <dialog> backdrop must NOT close
    fireEvent.pointerDown(input);
    fireEvent.click(dialog);
    expect(onClose2).not.toHaveBeenCalled();

    // Direct backdrop click (pointerDown + click on <dialog>) closes the modal
    fireEvent.pointerDown(dialog);
    fireEvent.click(dialog);
    expect(onClose2).toHaveBeenCalledTimes(1);

    // Escape / cancel event invokes onClose
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose2).toHaveBeenCalledTimes(2);
  });

  it('orders accessible Back, untruncated title heading, headerMeta countdown, and Sulje controls inside [data-modal-header] and routes Back/Escape/Close independently', () => {
    const onClose = vi.fn();
    const onBack = vi.fn();
    const onEscape = vi.fn();

    const { rerender } = render(
      <ModalShell
        show={true}
        title="Pelin säännöt"
        titleId="rules-hdr-title"
        onClose={onClose}
        onBack={onBack}
        onEscape={onEscape}
        headerMeta={<NextPuzzleCountdown active={false} />}
      >
        <p>Sisältö</p>
      </ModalShell>,
    );

    const dialog = screen.getByRole('dialog', { name: 'Pelin säännöt' });
    const header = dialog.querySelector('[data-modal-header]') as HTMLElement | null;
    expect(header).not.toBeNull();

    // Default backLabel ('Takaisin arkistoon'), full heading, countdown meta, and 'Sulje' coexist inside [data-modal-header] in sequential DOM order
    const backBtn = within(header!).getByRole('button', { name: 'Takaisin arkistoon' });
    const heading = within(header!).getByRole('heading', { level: 2, name: 'Pelin säännöt' });
    const countdownMeta = within(header!).getByText(/Seuraava kenno:/);
    const closeBtn = within(header!).getByRole('button', { name: 'Sulje' });

    expect(backBtn.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(heading.compareDocumentPosition(countdownMeta) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(countdownMeta.compareDocumentPosition(closeBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );

    fireEvent.click(backBtn);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Custom backLabel updates accessible name, and omitting onBack removes Back button cleanly while keeping heading + headerMeta + Close
    rerender(
      <ModalShell
        show={true}
        title="Pelin säännöt"
        titleId="rules-hdr-title"
        onClose={onClose}
        onBack={onBack}
        backLabel="Takaisin asetuksiin"
        headerMeta={<NextPuzzleCountdown active={false} />}
      >
        <p>Sisältö</p>
      </ModalShell>,
    );
    expect(
      within(header!).getByRole('button', { name: 'Takaisin asetuksiin' }),
    ).toBeInTheDocument();

    rerender(
      <ModalShell
        show={true}
        title="Pelin säännöt"
        titleId="rules-hdr-title"
        onClose={onClose}
        headerMeta={<NextPuzzleCountdown active={false} />}
      >
        <p>Sisältö</p>
      </ModalShell>,
    );
    expect(within(header!).queryByRole('button', { name: /Takaisin/ })).not.toBeInTheDocument();
    expect(
      within(header!).getByRole('heading', { level: 2, name: 'Pelin säännöt' }),
    ).toBeInTheDocument();
    expect(within(header!).getByText(/Seuraava kenno:/)).toBeInTheDocument();
    expect(within(header!).getByRole('button', { name: 'Sulje' })).toBeInTheDocument();
  });

  it('closes only the nested confirm <dialog> on Escape inside ArchiveModal without closing ArchiveModal itself', async () => {
    const entries: ArchiveResponse = [
      {
        date: '2026-04-02',
        puzzle_number: 10,
        display_number: 2,
        letters: ['a', 'e', 'i', 'k', 'l', 'n', 's'],
        center: 'a',
        is_today: true,
        max_score: 100,
        word_count: 20,
      },
      {
        date: '2026-04-01',
        puzzle_number: 5,
        display_number: 1,
        letters: ['n', 'e', 'h', 'i', 'k', 'o', 's'],
        center: 'n',
        is_today: false,
        max_score: 80,
        word_count: 15,
      },
    ];
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(entries), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const onCloseArchive = vi.fn();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <ArchiveModal
          show={true}
          onClose={onCloseArchive}
          onSelectPuzzle={() => {}}
          onRevealAnswers={() => {}}
          currentPuzzleNumber={10}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('archive-entry-1')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('archive-entry-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Näytä vastaukset' }));

    const confirmDialog = screen.getByRole('alertdialog') as HTMLDialogElement;
    expect(confirmDialog.tagName).toBe('DIALOG');
    expect(confirmDialog).toHaveAttribute('open');
    expect(document.activeElement).toBe(confirmDialog);

    // Pressing Escape closes only the confirmation alertdialog, keeping ArchiveModal open
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(onCloseArchive).not.toHaveBeenCalled();

    // Pressing Escape a second time now closes ArchiveModal
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCloseArchive).toHaveBeenCalledTimes(1);
  });

  it('toggles PrivacySection <details> natively and houses privacy, footer links, and licenses in one card', () => {
    render(<SettingsModal show={true} onClose={() => {}} />);

    const footerCard = screen.getByTestId('settings-footer-card');
    const summary = screen.getByText('Tietosuoja ja evästeet').closest('summary');
    expect(summary).not.toBeNull();
    const details = summary!.closest('details')!;
    expect(footerCard).toContainElement(details);
    expect(footerCard).toContainElement(screen.getByRole('link', { name: 'erez.ac' }));
    const githubLink = screen.getByRole('link', { name: 'GitHub' });
    expect(footerCard).toContainElement(githubLink);
    expect(githubLink).toHaveAttribute('href', 'https://github.com/kvjanhun/sanakenno.fi');
    expect(details.open).toBe(false);

    fireEvent.click(summary!);
    expect(details.open).toBe(true);

    const licensesSummary = screen.getByText('Lisenssit').closest('summary');
    expect(licensesSummary).not.toBeNull();
    const licensesDetails = licensesSummary!.closest('details')!;
    expect(footerCard).toContainElement(licensesDetails);
    expect(licensesDetails.open).toBe(false);

    fireEvent.click(licensesSummary!);
    expect(licensesDetails.open).toBe(true);
    expect(footerCard).toContainElement(screen.getByText('Lucide (lucide-react)'));
    expect(screen.getByText('ISC')).toBeInTheDocument();
  });

  it('updates resolvedScheme reactively when matchMedia dispatches a change event in system mode', () => {
    let darkMatches = false;
    const changeListeners = new Set<(e: MediaQueryListEvent) => void>();
    const fakeMql = {
      get matches() {
        return darkMatches;
      },
      media: '(prefers-color-scheme: dark)',
      addEventListener: (_type: string, cb: (e: MediaQueryListEvent) => void) => {
        changeListeners.add(cb);
      },
      removeEventListener: (_type: string, cb: (e: MediaQueryListEvent) => void) => {
        changeListeners.delete(cb);
      },
    } as unknown as MediaQueryList;

    vi.spyOn(window, 'matchMedia').mockImplementation(() => fakeMql);

    act(() => {
      useThemePreferenceStore.getState().setLocal('system');
    });
    expect(useThemePreferenceStore.getState().resolvedScheme).toBe('light');

    act(() => {
      darkMatches = true;
      for (const listener of changeListeners) {
        listener({ matches: true } as MediaQueryListEvent);
      }
    });
    expect(useThemePreferenceStore.getState().resolvedScheme).toBe('dark');
  });
});
