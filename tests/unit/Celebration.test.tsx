import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_THEME_ID } from '@sanakenno/shared';
import { Celebration } from '../../packages/web/src/features/gameplay/Celebration.js';
import { GameplayModals } from '../../packages/web/src/features/gameplay/GameplayModals.js';
import { useGameStore } from '../../packages/web/src/features/gameplay/useGameStore.js';
import { useUiStore } from '../../packages/web/src/features/gameplay/useUiStore.js';
import { usePaletteStore } from '../../packages/web/src/features/theme/usePaletteStore.js';

describe('Celebration native <dialog> overlay', () => {
  beforeEach(() => {
    useUiStore.getState().resetUi();
    usePaletteStore.getState().setLocal(DEFAULT_THEME_ID);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('returns null when show is false or type is null', () => {
    const { container, rerender } = render(
      <Celebration
        show={false}
        type="allistyttava"
        score={70}
        maxScore={100}
        onClose={vi.fn()}
        onShare={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();

    rerender(
      <Celebration
        show={true}
        type={null}
        score={70}
        maxScore={100}
        onClose={vi.fn()}
        onShare={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('opens as a native <dialog> with aria-labelledby/describedby, handles Escape and backdrop click, ignores drag-out and card-body clicks, and restores opener focus on close', () => {
    const opener = document.createElement('button');
    opener.textContent = 'Lähetä';
    document.body.appendChild(opener);
    opener.focus();
    expect(document.activeElement).toBe(opener);

    const onClose = vi.fn();
    const { rerender } = render(
      <Celebration
        show={true}
        type="nohint-allistyttava"
        score={140}
        maxScore={200}
        onClose={onClose}
        onShare={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog', {
      name: 'Ällistyttävä ilman apuja!',
    }) as HTMLDialogElement;
    expect(dialog.tagName).toBe('DIALOG');
    expect(dialog).toHaveAttribute('open');
    expect(document.activeElement).toBe(dialog);
    expect(screen.getByText('Saavutit 70 % kennon pisteistä avaamatta apuja.')).toHaveAttribute(
      'id',
      dialog.getAttribute('aria-describedby'),
    );
    expect(screen.getByText('140/200 pistettä')).toBeInTheDocument();

    // Clicking inside the card body or heading does not trigger backdrop dismiss
    fireEvent.click(screen.getByText('140/200 pistettä'));
    expect(onClose).not.toHaveBeenCalled();

    // Drag selection starting inside the card and releasing on the <dialog> backdrop must NOT dismiss
    fireEvent.pointerDown(screen.getByRole('heading', { name: 'Ällistyttävä ilman apuja!' }));
    fireEvent.click(dialog);
    expect(onClose).not.toHaveBeenCalled();

    // Direct backdrop click (pointerDown + click on <dialog>) invokes onClose
    fireEvent.pointerDown(dialog);
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Pressing Escape dispatches native cancel on <dialog> and invokes onClose
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);

    // Unmounting / closing restores focus to the opener button
    rerender(
      <Celebration
        show={false}
        type={null}
        score={140}
        maxScore={200}
        onClose={onClose}
        onShare={vi.fn()}
      />,
    );
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('keeps 5s and 8s auto-close timers and focus stable across parent re-renders passing new onClose callbacks', () => {
    vi.useFakeTimers();
    const firstOnClose = vi.fn();
    const latestOnClose = vi.fn();

    const { rerender } = render(
      <Celebration
        show={true}
        type="allistyttava"
        score={75}
        maxScore={100}
        onClose={firstOnClose}
        onShare={vi.fn()}
      />,
    );

    // Focus internal "Jaa tulos" button, then simulate 1s timer-tick parent re-renders with new onClose arrows
    const shareBtn = screen.getByRole('button', { name: 'Jaa tulos' });
    shareBtn.focus();
    expect(document.activeElement).toBe(shareBtn);

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    rerender(
      <Celebration
        show={true}
        type="allistyttava"
        score={75}
        maxScore={100}
        onClose={latestOnClose}
        onShare={vi.fn()}
      />,
    );

    // Focus must not be stolen by re-render, and remaining 2s (total 5s) fires latestOnClose without resetting to +5s
    expect(document.activeElement).toBe(shareBtn);
    expect(firstOnClose).not.toHaveBeenCalled();
    expect(latestOnClose).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(firstOnClose).not.toHaveBeenCalled();
    expect(latestOnClose).toHaveBeenCalledTimes(1);

    // taysikenno uses an 8s auto-close window and renders "OK" as the dismiss action
    const taysiOnClose = vi.fn();
    rerender(
      <Celebration
        show={true}
        type="taysikenno"
        score={100}
        maxScore={100}
        onClose={taysiOnClose}
        onShare={vi.fn()}
      />,
    );
    expect(screen.getByRole('dialog', { name: 'Täysi kenno!' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'OK' })).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(7999);
    });
    expect(taysiOnClose).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(taysiOnClose).toHaveBeenCalledTimes(1);
  });

  it('invokes onShare then onClose on "Jaa tulos" and only onClose on "Jatka pelaamista"', () => {
    const onShare = vi.fn();
    const onClose = vi.fn();

    render(
      <Celebration
        show={true}
        type="allistyttava"
        score={70}
        maxScore={100}
        onClose={onClose}
        onShare={onShare}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Jatka pelaamista' }));
    expect(onShare).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Jaa tulos' }));
    expect(onShare).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('registers window.sanakennoCelebrate on GameplayModals mount and cleans up on unmount', () => {
    useGameStore.setState({
      score: 0,
      puzzle: {
        puzzle_number: 1,
        display_number: 1,
        date: '2026-12-25',
        center: 'a',
        letters: ['e', 'i', 'k', 'l', 'n', 's'],
        max_score: 200,
        hashes: [],
        pangram_hashes: [],
        hint_data: {
          word_count: 10,
          pangram_count: 1,
          lengths: [],
          matrix: {},
          two_letter_list: {},
          pangram_clues: [],
          top_pairs: [],
          top_suffixes: [],
        },
      } as unknown as ReturnType<typeof useGameStore.getState>['puzzle'],
    });

    const { unmount } = render(
      <GameplayModals
        currentPuzzleNumber={1}
        connectToken={null}
        onClearConnectToken={vi.fn()}
        revealPuzzle={null}
        onSetRevealPuzzle={vi.fn()}
        onShare={vi.fn()}
      />,
    );

    expect(typeof window.sanakennoCelebrate).toBe('function');
    act(() => {
      window.sanakennoCelebrate?.('nohint-allistyttava', 'meri');
    });
    expect(useUiStore.getState().celebration).toBe('nohint-allistyttava');
    expect(usePaletteStore.getState().themeId).toBe('meri');
    expect(useGameStore.getState().score).toBe(140);

    unmount();
    expect(window.sanakennoCelebrate).toBeUndefined();
  });
});
