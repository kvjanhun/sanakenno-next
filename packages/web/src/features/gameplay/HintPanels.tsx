import { useEffect, useState } from 'react';
import { HintMatrixTable } from './HintMatrixTable.js';
import { LevelPips, LockedHintCard, WordClues } from './HintParts.js';
import { useHintData, type DerivedHintData } from './hints.js';
import { BulbIcon, ChevronDownIcon, CloseIcon } from './icons.js';
import { useUiStore } from './useUiStore.js';

export interface HintPanelsProps {
  hintsUnlocked: Set<string>;
  onUnlock: (id: string) => void;
  hintData?: DerivedHintData | null;
}

export type HintTabType = 'matrix' | 'hints';

/** Fixed deck height so the honeycomb never moves when levels open. */
const DECK_HEIGHT = '172px';

export function HintPanels({
  hintsUnlocked,
  onUnlock,
  hintData: propHintData,
}: HintPanelsProps): React.JSX.Element | null {
  const storeHintData = useHintData();
  const data = propHintData ?? storeHintData;
  const [activeTab, setActiveTab] = useState<HintTabType>('matrix');
  const hidden = useUiStore((s) => s.hintsHidden);
  const setHidden = useUiStore((s) => s.setHintsHidden);
  const hintNudgeVisible = useUiStore((s) => s.hintNudgeVisible);
  const showHintNudge = useUiStore((s) => s.showHintNudge);
  const dismissHintNudge = useUiStore((s) => s.dismissHintNudge);
  const dismissHintNudgeForever = useUiStore((s) => s.dismissHintNudgeForever);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const previewNudge = () => showHintNudge();
    window.sanakennoShowHintNudge = previewNudge;
    return () => {
      if (window.sanakennoShowHintNudge === previewNudge) {
        delete window.sanakennoShowHintNudge;
      }
    };
  }, [showHintNudge]);

  if (!data) return null;

  // Only lengths / letters that have words in this puzzle
  const activeLengths = data.matrix.lengths.filter((len) =>
    data.matrix.letters.some((letter) => (data.matrix.cells[letter]?.[len]?.total ?? 0) > 0),
  );
  const activeLetters = data.matrix.letters.filter((letter) =>
    data.letterMap.some((item) => item.letter === letter && item.total > 0),
  );

  // Independent unlocks (legacy IDs map onto the same levels).
  const has = (...ids: string[]) => ids.some((id) => hintsUnlocked.has(id));
  const matrixLevel: 0 | 1 | 2 = has('tier3', 'distribution') ? 2 : has('tier1', 'summary') ? 1 : 0;

  const hasPangrams = has('tier2', 'pangrams');
  const hasPairs = has('pairs');
  const hasSuffixes = has('tier4', 'suffixes');
  const unlockedCluesCount = (hasPangrams ? 1 : 0) + (hasPairs ? 1 : 0) + (hasSuffixes ? 1 : 0);

  const counter = (
    <span
      className="text-[12px] font-semibold whitespace-nowrap"
      style={{ color: 'var(--color-text-primary)', fontVariantNumeric: 'tabular-nums' }}
      data-testid="hint-words-counter"
    >
      {data.wordsRemaining}/{data.wordCount}{' '}
      <span className="font-normal" style={{ color: 'var(--color-text-secondary)' }}>
        sanaa jäljellä
      </span>
    </span>
  );

  if (hidden) {
    return (
      <div
        data-testid="hint-deck"
        className="w-full flex flex-col select-none relative"
        style={{
          height: DECK_HEIGHT,
          minHeight: DECK_HEIGHT,
          maxHeight: DECK_HEIGHT,
          overflow: 'visible',
          fontFamily: 'var(--font-sans)',
          marginTop: '4px',
          marginBottom: '0.5rem',
        }}
      >
        <div
          className="flex items-center justify-between shrink-0 mb-1.5"
          style={{ height: '30px' }}
        >
          <div className="flex items-center">{counter}</div>
          <button
            type="button"
            data-testid="show-hints-button"
            aria-label="Näytä avut"
            title="Näytä avut"
            onClick={() => setHidden(false)}
            className="cursor-pointer border-none bg-transparent rounded-md pl-2 pr-1 h-7 -mr-1 inline-flex items-center gap-1 text-[12px] font-semibold transition-colors hover:bg-[var(--color-bg-secondary)]"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            <span>Näytä avut</span>
            <span className="w-5 h-7 inline-flex items-center justify-center">
              <ChevronDownIcon size={16} strokeWidth={2.5} />
            </span>
          </button>
        </div>

        {hintNudgeVisible && (
          <div className="flex justify-end pt-1 relative z-10">
            <div
              role="status"
              aria-live="polite"
              data-testid="hint-nudge-bubble"
              className="animate-announcement-in relative w-full max-w-[316px] rounded-xl px-3 py-2.5 flex flex-col gap-2"
              style={{
                backgroundColor: 'var(--color-bg-surface)',
                border:
                  'var(--border-width-strong) solid color-mix(in srgb, var(--color-accent) 48%, var(--color-border))',
                boxShadow: '0 6px 18px var(--color-button-shadow)',
              }}
            >
              <span
                aria-hidden="true"
                className="w-2.5 h-2.5 rotate-45 pointer-events-none"
                style={{
                  position: 'absolute',
                  top: '-6px',
                  right: '36px',
                  backgroundColor: 'var(--color-bg-surface)',
                  borderTop:
                    'var(--border-width-strong) solid color-mix(in srgb, var(--color-accent) 48%, var(--color-border))',
                  borderLeft:
                    'var(--border-width-strong) solid color-mix(in srgb, var(--color-accent) 48%, var(--color-border))',
                }}
              />

              <div className="flex items-start gap-2.5 pr-5">
                <div
                  className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5"
                  style={{
                    backgroundColor:
                      'color-mix(in srgb, var(--color-accent) 16%, var(--color-bg-primary))',
                    color: 'var(--color-accent)',
                  }}
                >
                  <BulbIcon size={15} style={{ marginLeft: 0 }} />
                </div>

                <div className="min-w-0 flex-1">
                  <div
                    className="text-xs font-bold leading-snug"
                    style={{ color: 'var(--color-text-primary)' }}
                  >
                    Jumissa?
                  </div>
                  <p
                    className="text-xs leading-snug m-0 mt-0.5"
                    style={{ color: 'var(--color-text-secondary)' }}
                  >
                    Kokeile Avut-valikkoa — saat vihjeitä sanoihin.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1.5">
                <button
                  type="button"
                  onClick={() => setHidden(false)}
                  className="h-7 px-2.5 rounded-lg border-none text-xs font-semibold cursor-pointer transition-opacity hover:opacity-90 active:scale-95 shrink-0"
                  style={{
                    backgroundColor: 'var(--color-accent)',
                    color: 'var(--color-on-accent)',
                  }}
                >
                  Avaa avut
                </button>

                <label
                  className="inline-flex items-center gap-1.5 min-h-[28px] text-[11px] leading-tight cursor-pointer select-none"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  <input
                    type="checkbox"
                    data-testid="hint-nudge-opt-out"
                    checked={false}
                    onChange={(e) => {
                      if (e.target.checked) dismissHintNudgeForever();
                    }}
                    className="w-3.5 h-3.5 rounded shrink-0 cursor-pointer"
                    style={{ accentColor: 'var(--color-accent)' }}
                  />
                  <span>Selvä, älä näytä uudelleen.</span>
                </label>
              </div>

              <button
                type="button"
                aria-label="Sulje vinkki"
                onClick={dismissHintNudge}
                className="absolute top-2 right-2 w-6 h-6 rounded-md border-none bg-transparent inline-flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--color-bg-secondary)]"
                style={{ color: 'var(--color-text-tertiary)' }}
              >
                <CloseIcon size={14} />
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  const tabButton = (
    tab: HintTabType,
    label: string,
    level: number,
    testId: string,
    maxPips = 2,
  ) => {
    const active = activeTab === tab;
    return (
      <button
        type="button"
        data-testid={testId}
        aria-pressed={active}
        onClick={() => setActiveTab(tab)}
        className="cursor-pointer border-none rounded-md px-2.5 py-1 text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors duration-150 shrink-0"
        style={{
          backgroundColor: active ? 'var(--color-bg-primary)' : 'transparent',
          color: active ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
          boxShadow: active ? '0 1px 2px var(--color-button-shadow)' : 'none',
        }}
      >
        {label}
        <LevelPips level={level} max={maxPips} />
      </button>
    );
  };

  return (
    <div
      data-testid="hint-deck"
      className="w-full flex flex-col select-none"
      style={{
        height: DECK_HEIGHT,
        minHeight: DECK_HEIGHT,
        maxHeight: DECK_HEIGHT,
        overflow: 'hidden',
        fontFamily: 'var(--font-sans)',
        marginTop: '4px',
        marginBottom: '0.5rem',
      }}
    >
      {/* Toolbar: words remaining on left · tab selector & collapse button on right */}
      <div className="flex items-center justify-between shrink-0 mb-1.5" style={{ height: '30px' }}>
        <div className="flex items-center">{counter}</div>

        <div className="flex items-center gap-1 shrink-0">
          <div
            className="inline-flex rounded-lg p-0.5 shrink-0"
            style={{ backgroundColor: 'var(--color-bg-secondary)' }}
          >
            {tabButton('matrix', 'Matriisi', matrixLevel, 'tier-tab-1', 2)}
            {tabButton('hints', 'Vihjeet', unlockedCluesCount, 'tier-tab-2', 3)}
          </div>

          <button
            type="button"
            data-testid="hide-hints-button"
            aria-label="Piilota avut"
            title="Piilota avut"
            onClick={() => setHidden(true)}
            className="cursor-pointer border-none bg-transparent rounded-md w-7 h-7 -mr-1 inline-flex items-center justify-center transition-colors hover:bg-[var(--color-bg-secondary)]"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            <ChevronDownIcon size={16} strokeWidth={2.5} style={{ transform: 'rotate(180deg)' }} />
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {activeTab === 'matrix' &&
          (matrixLevel === 0 ? (
            <LockedHintCard
              title="Kirjainmatriisi"
              description="Montako sanaa alkaa kullakin kirjaimella. Seuraava taso lisää sanojen pituudet."
              buttonLabel="Avaa matriisi"
              onUnlock={() => onUnlock('tier1')}
            />
          ) : (
            <div
              data-testid={matrixLevel === 2 ? 'hint-content-tier3' : 'hint-content-tier1'}
              className="w-full h-full flex flex-col justify-start"
            >
              <HintMatrixTable
                data={data}
                activeLengths={activeLengths}
                activeLetters={activeLetters}
                isRevealed={matrixLevel === 2}
                onUpgrade={matrixLevel === 1 ? () => onUnlock('tier3') : undefined}
              />
            </div>
          ))}

        {activeTab === 'hints' && (
          <div className="w-full h-full flex flex-col justify-start">
            <WordClues
              data={data}
              hasPangrams={hasPangrams}
              hasPairs={hasPairs}
              hasSuffixes={hasSuffixes}
              onUnlockPangrams={() => onUnlock('tier2')}
              onUnlockPairs={() => onUnlock('pairs')}
              onUnlockSuffixes={() => onUnlock('tier4')}
            />
          </div>
        )}
      </div>
    </div>
  );
}

export { HintPanels as HintDeck };
