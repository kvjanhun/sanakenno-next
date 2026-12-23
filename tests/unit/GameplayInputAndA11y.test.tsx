// @vitest-environment jsdom
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FoundWords } from '../../packages/web/src/features/gameplay/FoundWords.js';
import { GameControls } from '../../packages/web/src/features/gameplay/GameControls.js';
import { Honeycomb } from '../../packages/web/src/features/gameplay/Honeycomb.js';
import { useKeyboard } from '../../packages/web/src/features/gameplay/useKeyboard.js';
import { WordInput } from '../../packages/web/src/features/gameplay/WordInput.js';
import { RulesModal } from '../../packages/web/src/features/modals/RulesModal.js';

describe('Gameplay Input, Lemmas & Honeycomb A11y', () => {
  it('FoundWords renders canonical hyphenated lemmas in collapsed and expanded views while preserving highlight', () => {
    const allLetters = new Set(['a', 'm', 'u', 'n', 'i', 'e', 's']);
    const { rerender } = render(
      <FoundWords
        foundWords={['aamuuninen']}
        recentWords={['aamuuninen']}
        showAll={false}
        allLetters={allLetters}
        onToggleShowAll={vi.fn()}
        lastResubmittedWord="aamuuninen"
      />,
    );

    const collapsedLink = screen.getByRole('link', { name: /aamu-uninen/i });
    expect(collapsedLink).toHaveTextContent('aamu-uninen');
    expect(collapsedLink).toHaveAttribute('href', expect.stringContaining('aamu-uninen'));
    expect(collapsedLink).toHaveStyle({ backgroundColor: 'var(--color-accent)' });

    rerender(
      <FoundWords
        foundWords={['aamuuninen']}
        recentWords={['aamuuninen']}
        showAll={true}
        allLetters={allLetters}
        onToggleShowAll={vi.fn()}
        lastResubmittedWord="aamuuninen"
      />,
    );

    const expandedLink = screen.getByRole('link', { name: /aamu-uninen/i });
    expect(expandedLink).toHaveTextContent('aamu-uninen');
    expect(expandedLink.closest('li')).toHaveStyle({ color: 'var(--color-accent)' });
  });

  it('WordInput keeps constant 30px / 38px sizing and marks data-overflow only when track exceeds viewport', () => {
    const allLetters = new Set(['a', 'e', 'i', 'k', 'l', 'n', 's', 't', 'ä']);
    const { rerender } = render(
      <WordInput
        currentWord="kansa"
        center="a"
        allLetters={allLetters}
        shake={false}
        allFound={false}
      />,
    );

    const viewport = screen.getByTestId('word-input');
    const track = screen.getByTestId('word-input-track');
    expect(viewport).toHaveStyle({ fontSize: '30px', height: '38px' });
    expect(viewport).not.toHaveAttribute('data-overflow');

    let viewportWidth = 360;
    let trackWidth = 140;
    Object.defineProperty(viewport, 'clientWidth', {
      configurable: true,
      get: () => viewportWidth,
    });
    Object.defineProperty(track, 'scrollWidth', {
      configurable: true,
      get: () => trackWidth,
    });

    // Exact fit (within 1px tolerance) must not set data-overflow
    trackWidth = 361;
    rerender(
      <WordInput
        currentWord="kansallisaikakausi"
        center="a"
        allLetters={allLetters}
        shake={false}
        allFound={false}
      />,
    );
    expect(viewport).toHaveStyle({ fontSize: '30px', height: '38px' });
    expect(viewport).not.toHaveAttribute('data-overflow');

    // True overflow on 22-char Finnish word sets data-overflow="true" while keeping 30px / 38px
    trackWidth = 480;
    rerender(
      <WordInput
        currentWord="eläinlääketieteellinen"
        center="a"
        allLetters={allLetters}
        shake={false}
        allFound={false}
      />,
    );
    expect(viewport).toHaveStyle({ fontSize: '30px', height: '38px' });
    expect(viewport).toHaveAttribute('data-overflow', 'true');

    // Shrinking back below viewport clears data-overflow
    viewportWidth = 360;
    trackWidth = 120;
    rerender(
      <WordInput
        currentWord="kansa"
        center="a"
        allLetters={allLetters}
        shake={false}
        allFound={false}
      />,
    );
    expect(viewport).not.toHaveAttribute('data-overflow');
  });

  it('WordInput renders the aria-hidden cursor only when idle and not allFound', () => {
    const allLetters = new Set(['a', 'e', 'i', 'k', 'l', 'n', 's']);
    const { rerender } = render(
      <WordInput
        currentWord=""
        center="a"
        allLetters={allLetters}
        shake={false}
        allFound={false}
      />,
    );
    const cursor = screen.getByTestId('word-cursor');
    expect(cursor).toBeInTheDocument();
    expect(cursor).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByTestId('word-input')).toHaveTextContent('');

    rerender(
      <WordInput
        currentWord="kansa"
        center="a"
        allLetters={allLetters}
        shake={false}
        allFound={false}
      />,
    );
    expect(screen.queryByTestId('word-cursor')).not.toBeInTheDocument();

    rerender(
      <WordInput
        currentWord=""
        center="a"
        allLetters={allLetters}
        shake={false}
        allFound
        wordCount={2}
      />,
    );
    expect(screen.queryByTestId('word-cursor')).not.toBeInTheDocument();
  });

  it('useKeyboard accepts å and ignores Enter/Space when an interactive button has focus', () => {
    const onLetter = vi.fn();
    const onEnter = vi.fn();
    const onShuffle = vi.fn();

    renderHook(() =>
      useKeyboard({
        onLetter,
        onBackspace: vi.fn(),
        onEnter,
        onShuffle,
        onEscape: vi.fn(),
        enabled: true,
      }),
    );

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'å' }));
    expect(onLetter).toHaveBeenCalledWith('å');

    const btn = document.createElement('button');
    document.body.appendChild(btn);
    btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    btn.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(onEnter).not.toHaveBeenCalled();
    expect(onShuffle).not.toHaveBeenCalled();
    btn.remove();
  });

  it('Honeycomb exposes 7 focusable role="button" cells and activates via Enter/Space', () => {
    const onLetterPress = vi.fn();
    const onHexDown = vi.fn();
    const onHexUp = vi.fn();

    render(
      <Honeycomb
        center="a"
        outerLetters={['e', 'i', 'k', 'l', 'n', 's']}
        pressedHexIndex={null}
        onLetterPress={onLetterPress}
        onHexDown={onHexDown}
        onHexUp={onHexUp}
      />,
    );

    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(7);

    const centerCell = screen.getByRole('button', { name: 'Keskuskirjain A' });
    expect(centerCell).toHaveAttribute('tabindex', '0');
    fireEvent.keyDown(centerCell, { key: 'Enter' });
    expect(onLetterPress).toHaveBeenCalledWith('a');

    const outerCell = screen.getByRole('button', { name: 'Kirjain K' });
    fireEvent.keyDown(outerCell, { key: ' ' });
    expect(onLetterPress).toHaveBeenCalledWith('k');
  });

  it('useKeyboard invokes onClearWord on Ctrl+Backspace and Meta+Backspace while guarding inputs and other modifiers', () => {
    const onLetter = vi.fn();
    const onBackspace = vi.fn();
    const onClearWord = vi.fn();

    renderHook(() =>
      useKeyboard({
        onLetter,
        onBackspace,
        onClearWord,
        onEnter: vi.fn(),
        onEscape: vi.fn(),
        enabled: true,
      }),
    );

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', ctrlKey: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', metaKey: true }));
    expect(onClearWord).toHaveBeenCalledTimes(2);
    expect(onBackspace).not.toHaveBeenCalled();

    // Other modified combos remain ignored
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', altKey: true }));
    expect(onLetter).not.toHaveBeenCalled();
    expect(onBackspace).not.toHaveBeenCalled();
    expect(onClearWord).toHaveBeenCalledTimes(2);

    // INPUT / TEXTAREA targets must not trigger clear
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Backspace', ctrlKey: true, bubbles: true }),
    );
    expect(onClearWord).toHaveBeenCalledTimes(2);
    input.remove();
  });

  it('GameControls Poista deletes immediately on tap, clears on >=400ms hold, and cancels on early release/cancel/leave', () => {
    vi.useFakeTimers();
    try {
      const onDelete = vi.fn();
      const onClear = vi.fn();

      render(
        <GameControls
          onDelete={onDelete}
          onClear={onClear}
          onShuffle={vi.fn()}
          onShare={vi.fn()}
          shareCopied={false}
          onSubmit={vi.fn()}
        />,
      );

      const deleteBtn = screen.getByRole('button', { name: 'Poista' });

      // Short tap: immediate delete, release at 150ms cancels clear, trailing click is deduped
      fireEvent.pointerDown(deleteBtn);
      expect(onDelete).toHaveBeenCalledTimes(1);
      act(() => {
        vi.advanceTimersByTime(150);
      });
      fireEvent.pointerUp(deleteBtn);
      fireEvent.click(deleteBtn);
      act(() => {
        vi.advanceTimersByTime(400);
      });
      expect(onDelete).toHaveBeenCalledTimes(1);
      expect(onClear).not.toHaveBeenCalled();

      // Long press >=400ms: triggers onClear once, release + click does not double-delete
      fireEvent.pointerDown(deleteBtn);
      expect(onDelete).toHaveBeenCalledTimes(2);
      act(() => {
        vi.advanceTimersByTime(400);
      });
      expect(onClear).toHaveBeenCalledTimes(1);
      fireEvent.pointerUp(deleteBtn);
      fireEvent.click(deleteBtn);
      expect(onDelete).toHaveBeenCalledTimes(2);
      expect(onClear).toHaveBeenCalledTimes(1);

      // Cancel via pointerCancel and pointerLeave before 400ms
      fireEvent.pointerDown(deleteBtn);
      act(() => {
        vi.advanceTimersByTime(200);
      });
      fireEvent.pointerCancel(deleteBtn);
      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(onClear).toHaveBeenCalledTimes(1);

      fireEvent.pointerDown(deleteBtn);
      act(() => {
        vi.advanceTimersByTime(200);
      });
      fireEvent.pointerLeave(deleteBtn);
      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(onClear).toHaveBeenCalledTimes(1);

      // Keyboard click fallback still works after pointerLeave
      fireEvent.click(deleteBtn);
      expect(onDelete).toHaveBeenCalledTimes(5);
    } finally {
      vi.useRealTimers();
    }
  });

  it('RulesModal documents keyboard symbols and long-press shortcuts in the Pelaa näppäimistöllä card', () => {
    const { container } = render(<RulesModal show={true} onClose={vi.fn()} />);
    expect(screen.getByText('Pelaa näppäimistöllä')).toBeInTheDocument();
    expect(screen.queryByText('Pikanäppäimet')).not.toBeInTheDocument();

    const kbds = Array.from(container.querySelectorAll('kbd'));
    expect(kbds.map((el) => el.textContent)).toEqual(['↵', '␣', '⌫', 'Ctrl', '⌘', '⌫']);
    expect(screen.getByLabelText('Enter')).toHaveTextContent('↵');
    expect(screen.getByLabelText('Välilyönti')).toHaveTextContent('␣');
    expect(screen.getAllByLabelText('Askelpalautin').map((el) => el.textContent)).toEqual([
      '⌫',
      '⌫',
    ]);
    expect(screen.getByLabelText('Command')).toHaveTextContent('⌘');
    expect(screen.getByText(/pitkä Poista-painallus tyhjentää koko sanan/i)).toBeInTheDocument();
  });
});
