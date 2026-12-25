import { useEffect } from 'react';
import type { ThemeId } from '@sanakenno/shared';
import { ArchiveModal } from '../modals/ArchiveModal.js';
import { PuzzleWordsModal } from '../modals/PuzzleWordsModal.js';
import { RulesModal } from '../modals/RulesModal.js';
import { SettingsModal } from '../modals/SettingsModal.js';
import { StatsModal } from '../modals/StatsModal.js';
import { VersionHistoryModal } from '../modals/VersionHistoryModal.js';
import { ConnectBanner } from '../player-sync/ConnectBanner.js';
import { SyncModal } from '../player-sync/SyncModal.js';
import { useAuthStore } from '../player-sync/useAuthStore.js';
import { usePaletteStore } from '../theme/usePaletteStore.js';
import type { CelebrationOverlayType } from './Celebration.js';
import { useGameStore } from './useGameStore.js';
import { useUiStore } from './useUiStore.js';

export interface RevealPuzzleTarget {
  puzzleNumber: number;
  displayNumber: number;
}

export interface GameplayModalsProps {
  currentPuzzleNumber: number | null;
  connectToken: string | null;
  onClearConnectToken: () => void;
  revealPuzzle: RevealPuzzleTarget | null;
  onSetRevealPuzzle: (target: RevealPuzzleTarget | null) => void;
  onShare: () => void;
}

export function GameplayModals({
  currentPuzzleNumber,
  connectToken,
  onClearConnectToken,
  revealPuzzle,
  onSetRevealPuzzle,
  onShare,
}: GameplayModalsProps): React.JSX.Element {
  const showRules = useUiStore((s) => s.showRules);
  const showArchive = useUiStore((s) => s.showArchive);
  const showStats = useUiStore((s) => s.showStats);
  const showSettings = useUiStore((s) => s.showSettings);
  const showVersionHistory = useUiStore((s) => s.showVersionHistory);
  const showAuth = useUiStore((s) => s.showAuth);
  const shareCopied = useUiStore((s) => s.shareCopied);
  const sessionCount = useAuthStore((s) => s.sessionCount);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const previewCelebration = (
      type: CelebrationOverlayType = 'nohint-allistyttava',
      palette?: ThemeId,
    ) => {
      if (palette) {
        usePaletteStore.getState().setLocal(palette);
      }
      const gameState = useGameStore.getState();
      if (gameState.puzzle && gameState.score === 0) {
        const previewScore =
          type === 'taysikenno'
            ? gameState.puzzle.max_score
            : Math.ceil(gameState.puzzle.max_score * 0.7);
        useGameStore.setState({ score: previewScore });
      }
      useUiStore.getState().setCelebration(type);
    };
    window.sanakennoCelebrate = previewCelebration;
    return () => {
      if (window.sanakennoCelebrate === previewCelebration) {
        delete window.sanakennoCelebrate;
      }
    };
  }, []);

  return (
    <>
      {showRules && (
        <RulesModal show={showRules} onClose={() => useUiStore.getState().setShowRules(false)} />
      )}
      {showSettings && (
        <SettingsModal
          show={showSettings}
          onClose={() => useUiStore.getState().setShowSettings(false)}
          onOpenSync={() => {
            useUiStore.getState().setShowSettings(false);
            useUiStore.getState().setShowAuth(true);
          }}
          onOpenVersionHistory={() => {
            useUiStore.getState().setShowSettings(false);
            useUiStore.getState().setShowVersionHistory(true);
          }}
          sessionCount={sessionCount}
        />
      )}
      {showVersionHistory && (
        <VersionHistoryModal
          show={showVersionHistory}
          onClose={() => useUiStore.getState().setShowVersionHistory(false)}
          onBack={() => {
            useUiStore.getState().setShowVersionHistory(false);
            useUiStore.getState().setShowSettings(true);
          }}
        />
      )}
      {showAuth && (
        <SyncModal
          show={showAuth}
          onClose={() => useUiStore.getState().setShowAuth(false)}
          onBack={() => {
            useUiStore.getState().setShowAuth(false);
            useUiStore.getState().setShowSettings(true);
          }}
        />
      )}
      {showArchive && (
        <ArchiveModal
          show={showArchive}
          onClose={() => useUiStore.getState().setShowArchive(false)}
          onSelectPuzzle={(_puzzleNumber, date) => {
            useUiStore.getState().setViewingPuzzleDate(date);
            useUiStore.getState().setShowArchive(false);
          }}
          onRevealAnswers={(puzzleNumber, displayNumber) => {
            useUiStore.getState().setShowArchive(false);
            onSetRevealPuzzle({ puzzleNumber, displayNumber });
          }}
          currentPuzzleNumber={currentPuzzleNumber}
        />
      )}
      {revealPuzzle !== null && (
        <PuzzleWordsModal
          show={revealPuzzle !== null}
          onClose={() => onSetRevealPuzzle(null)}
          onBack={() => {
            onSetRevealPuzzle(null);
            useUiStore.getState().setShowArchive(true);
          }}
          puzzleNumber={revealPuzzle?.puzzleNumber ?? null}
          displayNumber={revealPuzzle?.displayNumber}
        />
      )}
      {showStats && (
        <StatsModal
          show={showStats}
          onClose={() => useUiStore.getState().setShowStats(false)}
          onShare={onShare}
          shareCopied={shareCopied}
        />
      )}
      <ConnectBanner token={connectToken} onClose={onClearConnectToken} />
    </>
  );
}
