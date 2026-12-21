# Spec 63: Archive & Achievements `Täysi kenno` Parity and Score Integrity

Status: shipped
Branch: spec/63-archive-achievements-full-board-parity

## 1. Objective

Eliminate all client and sync divergences between Archive (`täyttä kennoa`), Stats (`Saavutetut tasot`), and Achievements (`Täysi kenno`)—fixing stale merged puzzle scores, inconsistent `getArchivePlayStatus` state/record/reveal handling, stale client `max_score` sync loops, and Archive sync reactivity.

## 2. Invariants & Non-Goals

- **Preserved Invariants:**
  - **Single Definition of `Täysi kenno`:** For every active puzzle in the Archive, `ArchiveModal` summary counts (`täyttä kennoa`), `ArchiveCalendar` accent dots, `ArchiveDayPanel` rank text, `StatsModal` rank distribution, and `AchievementsList` (`full_board`) agree on whether a puzzle achieved `Täysi kenno`.
  - **Revealed Puzzle Integrity:** Revealing answers freezes stats at pre-reveal progress (`frozen_stats`). Post-reveal words typed into the grid never inflate `ArchiveModal`'s `täyttä kennoa` count or calendar full-board dots beyond Stats/Achievements; conversely, puzzles revealed *after* earning `Täysi kenno` retain their pre-reveal `Täysi kenno` status.
  - **Zero Player Progress Loss:** Reconciling authoritative server `max_score` never drops found words, reduces player points, or downgrades earned ranks; soft-deleted (`is_active = 0`) puzzles remain preserved in lifetime `stats.records` even though they no longer appear in the active archive calendar.
  - **Finnish UI / English Code & <500-Line Cap.**
- **Explicit Non-Goals:**
  - Adding soft-deleted (`is_active = 0`) puzzles back into `GET /api/archive`.
  - Changing achievement tier targets or `StatsModal` visual layout.

## 3. Contract & Architecture

### 3.1 Shared Sync-Merge Contract (`@sanakenno/shared`)

- **`packages/shared/src/sync-merge.ts`:**
  - In `isStatsRecordBetterThanServer(local, server)`: remove `if (local.max_score > server.max_score) return true;`—puzzle `max_score` is owned by the server's `puzzles` table, never by client progress, so a decreased server `max_score` (from Spec 56 blocks or Spec 62 retroactive rollback) must never cause an infinite boot-time sync push loop.

### 3.2 Client Sync Reconciliation & Score Integrity (`@sanakenno/web`)

- **`packages/web/src/features/gameplay/useGameStore.ts` (`loadState`):**
  - Always recompute `const score = recalcScore(validWords, allLetters)` from validated `foundWords` rather than only when `validWords.length !== saved.foundWords.length`, and persist the healed `PersistedPuzzleState` whenever `score !== saved.score` or invalid words were stripped. This guarantees `mergePuzzleState`'s `Math.max(local.score, server.score)` can never leave a stale lower `score` after unioning disjoint `found_words` across devices.
- **`packages/web/src/features/player-sync/sync-reconcile.ts` (`pullAndMergeData`):**
  - When merging `serverRecord` into `localStats.records`, adopt the authoritative server `max_score` whenever `serverRecord.max_score > 0` (`max_score: serverRecord.max_score`) while keeping monotonic player progress fields from `mergeStatsRecord`.
  - When `serverState` and `localState` merge, also ensure `localStats` reflects any higher synced `score` immediately before dispatching `sanakenno:sync-reload`.

### 3.3 Archive Status Parity & Reactivity (`@sanakenno/web`)

- **`packages/web/src/features/modals/archiveStatus.ts` (`getArchivePlayStatus`):**
  - Load both `state = readSavedPuzzleState(puzzleNumber)` and `record = stats?.records.find((r) => r.puzzle_number === puzzleNumber)`.
  - **When `isRevealed` is `true`:**
    - Use only the frozen pre-reveal `record` (`record && record.words_found > 0`) for `played`, `rank`, `wordsFound`, and `isFullBoard` (`rank === 'Täysi kenno' || (maxScore > 0 && record.best_score >= maxScore)`). If revealed before finding any words (`!record` or `record.words_found === 0`), return `{ played: false, rank: null, wordsFound: 0, isFullBoard: false, isRevealed: true }`.
  - **When `isRevealed` is `false`:**
    - Reconcile both sources: `wordsFound = Math.max(stateWords, recordWords)`, `score = Math.max(stateScore, recordScore)`.
    - If `wordsFound === 0`, return unplayed.
    - Compute `derivedRank = rankForScore(score, maxScore)`, promote `rank = record && rankIndex(record.best_rank) > rankIndex(derivedRank) ? record.best_rank : derivedRank`, and set `isFullBoard = rank === 'Täysi kenno' || (maxScore > 0 && score >= maxScore)`.
    - This guarantees `rank === 'Täysi kenno'` and `isFullBoard === true` can never contradict each other in either branch and always match `evaluateAchievements`'s `full_board` predicate for active archive puzzles.
- **`packages/web/src/features/modals/ArchiveModal.tsx`, `ArchiveCalendar.tsx`, `ArchiveDayPanel.tsx`:**
  - Listen for `'sanakenno:sync-reload'` in `ArchiveModal` (incrementing a lightweight `syncRevision` state) and pass the single `playerStats` snapshot (`useMemo(..., [show, entries, syncRevision])`) to `summarizeArchiveProgress`, `ArchiveCalendar`, and `ArchiveDayPanel` so header counts, calendar indicators, and the selected day panel stay strictly synchronized even if background sync finishes while the modal is open.

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [ ] **Unit / Domain (`tests/unit/shared-domain.test.ts`):**
  - Verify `isStatsRecordBetterThanServer` returns `false` when only `local.max_score > server.max_score` (all player progress fields equal or lower).
- [ ] **UI / Store Interaction (`tests/unit/archive-modals.test.tsx`):**
  - Verify Archive summary (`täyttä kennoa`), calendar dot, and `ArchiveDayPanel` stay in 100% parity with `evaluateAchievements` (`full_board`) across:
    1. A puzzle whose `sanakenno_state_<slot>` has a stale lower `score` while `sanakenno_player_stats` holds `best_rank: 'Täysi kenno'` / higher `best_score`.
    2. A `StatsRecord`-only puzzle (no `sanakenno_state_<slot>`) with `best_rank: 'Täysi kenno'` where `record.best_score < entry.max_score`.
    3. A puzzle revealed before completion where additional words were entered afterward (`isFullBoard` stays `false`, matching frozen pre-reveal stats), vs a puzzle revealed *after* earning `Täysi kenno` (`isFullBoard` stays `true`).
    4. A `sanakenno:sync-reload` event updating `localStorage` while `ArchiveModal` is open immediately refreshes the progress summary and day status.
- [ ] **Store / Sync Regression (`tests/unit/gameplay-store.test.ts` or `tests/unit/player-sync.test.ts`):**
  - Verify `useGameStore.loadState()` recalculates and persists the true `score` when saved `foundWords` are all valid but `saved.score` is stale (simulating cross-device `mergePuzzleState` union).
  - Verify `pullAndMergeData` adopts a lowered authoritative `serverRecord.max_score` without downgrading `best_rank` or `best_score` and stops re-pushing on `pushLocalDataAheadOfServer`.

### Visual & Mechanical Gate

- [ ] **Visual Inspection (`pnpm run screenshot archive`):** Inspect 390px mobile and 1280px desktop screenshots of `ArchiveModal` to confirm no visual regressions.
- [ ] **Mechanical Gate:** `pnpm run check:agent` passes 100%.
- [ ] **Docs:** Update `PROJECT_MAP.md` if any sync or archive invariant descriptions need refinement.
