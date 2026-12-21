# Spec 62: Freeze Scheduled & Past Puzzles Against Dictionary Changes

Status: shipped
Branch: spec/62-freeze-scheduled-puzzles

## 1. Objective

Permanently freeze every puzzle once its scheduled `Europe/Helsinki` day arrives (`today` and `past`) so future dictionary additions (`word_decisions`), word blocks/unblocks (`blocked_words`), and dictionary migrations only recompute strictly future unfrozen puzzles—and retroactively roll back post-freeze Spec 58 custom words from already-scheduled puzzles via a lock-free migration.

## 2. Invariants & Non-Goals

- **Preserved Invariants:**
  - **`Europe/Helsinki` Midnight Boundary (Zero Cron):** Freeze eligibility takes effect immediately at `00:00:00 Europe/Helsinki` on a puzzle's scheduled day via pure schedule math (`getScheduledAirDateIfReached`), backed by a durable `puzzles.frozen_at` (`YYYY-MM-DD`) stamp so frozen puzzles remain frozen permanently even if rotation changes later.
  - **`slot` vs `display_number` & Precomputed Payload Purity:** Frozen puzzles serve their persisted `puzzles.computed_data`, `max_score`, `word_count`, and `pangram_count` verbatim on all player, archive, and sync reads.
  - **Turso Lock-Free Migrations & Low RTTs:** Migration `0014` runs schema DDL inside the short transaction and performs `frozen_at` batch stamping + surgical post-freeze custom-word rollback lock-free in `postUp`. Serving today's puzzle writes `frozen_at` at most once per puzzle lifetime (`WHERE frozen_at IS NULL`).
  - **Freeze Covers Both Additions and Blocks Going Forward:** Once a puzzle is frozen (`frozen_at IS NOT NULL` or scheduled day reached), neither newly accepted/reverted custom words (`word_decisions`) nor newly blocked/unblocked words (`blocked_words`) may alter that puzzle—even if a newly blocked word appeared in past puzzles.
  - **Existing Past Blocks Stay As-Is:** Retroactive migration `0014` only strips post-freeze `word_decisions` (`decision = 'accepted'`). Existing `blocked_words` already applied to past puzzles remain **as is** (never retroactively unblocked, preserving slur/artifact cleanup and never downgrading earned `Täysi kenno` ranks).
  - **500-Line File Cap & Finnish UI / English Code:** Extract freeze/recompute DB queries into `packages/server/src/features/puzzle/puzzle-freeze.queries.ts` so `puzzle.queries.ts` (495 LOC), `admin-puzzles.queries.ts`, and `migration-helpers.ts` stay strictly below 500 lines.
- **Explicit Non-Goals:**
  - Blocking explicit admin Puzzle Editor slot operations (`POST /api/admin/puzzle`, `swap`, `center`, `DELETE /api/admin/puzzle/:slot`)—the editor surfaces a clear `"Jäädytetty"` badge and renders the actual frozen word list instead.
  - Adding a puzzle version-history table or background midnight cron job.
  - Retroactively rolling back `blocked_words` on historical puzzles.

## 3. Contract & Architecture

### 3.1 Pure Rotation & Freeze Helpers (`@sanakenno/server`)

- **`packages/server/src/features/puzzle/puzzle-rotation.ts`:**
  - Export `getScheduledAirDateIfReached(activeSlots: number[], epochDateStr: string, slot: number, todayHelsinki?: string | Date): string | null`:
    - Computes `daysSinceEpoch` and O(1) `cycleOffset = (((slotIndex - startIndex) % totalActive) + totalActive) % totalActive` using `getCycleStartIndex(activeSlots)`.
    - Returns `addDaysToIsoDate(epochDateStr, cycleOffset)` iff `daysSinceEpoch >= 0 && cycleOffset <= daysSinceEpoch` (matching `getSlotScheduleInfo` `'today'` and `'past'`, including wrap-around), or `null` for strictly future/inactive slots.
  - Export `isPuzzleFrozen(frozenAt: string | null | undefined, airDateIfReached: string | null): boolean` (`Boolean(frozenAt) || airDateIfReached !== null`).
  - Export `resolveEffectiveFrozenAt(frozenAt: string | null | undefined, airDateIfReached: string | null): string | null` (`frozenAt ?? airDateIfReached ?? null`).
- **`packages/server/src/features/puzzle/wordlist-helpers.ts` & `wordlist.ts`:**
  - Extract pure `buildPuzzleDataFromWords(letters: string | string[], words: string[]): PuzzleData` and have `computePuzzle()` delegate to it so migration `0014` can rebuild `word_hashes`, `max_score`, and `hint_data` directly from a puzzle's existing `computed_data.words` minus post-freeze custom words without touching Kotus or `blocked_words`.

### 3.2 Schema, Migration `0014` & Single-Source Freeze Queries (`@sanakenno/server`)

- **Schema (`packages/server/src/db/schema.ts`, `baseline-sql.ts`):**
  - Add `frozen_at: Generated<string | null>` (`frozen_at TEXT DEFAULT NULL`) to `puzzles`.
- **New Focused Query Module (`packages/server/src/features/puzzle/puzzle-freeze.queries.ts`):**
  - `stampPuzzleFrozenIfReached(db, slot, airDate)`: single-write conditional `UPDATE puzzles SET frozen_at = ? WHERE slot = ? AND frozen_at IS NULL` via `runSingleWriteWithRetry`.
  - `listUnfrozenActivePuzzles(db, todayHelsinki?)`: loads active puzzles (`slot`, `letters`, `center`, `frozen_at`) + `epoch_date` in 1 parallel wave and returns only rows where `!isPuzzleFrozen(row.frozen_at, getScheduledAirDateIfReached(...))`.
  - `recomputeActivePuzzlesAffectedByWordsAsync(db, words, options?: { skipFrozen?: boolean; todayHelsinki?: string })`: single source of truth (default `skipFrozen: true`, skipping frozen puzzles; historical migration `0012` keeps `{ skipFrozen: false }`). Deletes the duplicated `recomputeAffectedPuzzlesForWord` from `admin-puzzles.queries.ts`.
  - `freezeReachedPuzzlesAndRollbackPostFreezeCustomWordsAsync(db, todayHelsinki?)`: lock-free `postUp` helper for migration `0014`:
    1. Reads active puzzles (`slot`, `letters`, `center`, `frozen_at`, `computed_data`), `epoch_date`, and accepted `word_decisions` (`word`, `decided_at`).
    2. For each active puzzle where `airDate = getScheduledAirDateIfReached(...)` is non-null:
       - Converts each accepted word's SQLite UTC `decided_at` (`YYYY-MM-DD HH:MM:SS`) to its `Europe/Helsinki` calendar date (`decidedHelsinkiDate`).
       - Identifies post-freeze accepted words where `decidedHelsinkiDate >= airDate` (accepted on or after midnight of the puzzle's scheduled day).
       - If `parseComputedPuzzleData(row.computed_data)` contains any such post-freeze word, strips only those words, rebuilds via `buildPuzzleDataFromWords`, and updates `computed_data`, `max_score`, `word_count`, `pangram_count`, and `frozen_at = row.frozen_at ?? airDate` via `runSingleWriteWithRetry` (chunks of 5).
       - Collects remaining reached slots with `row.frozen_at === null` and batch-stamps `frozen_at = airDate` via chunked `CASE slot WHEN ... END` updates (chunks of 50, `WHERE frozen_at IS NULL`).
- **Migration `0014-freeze-scheduled-puzzles` (`packages/server/src/db/async-migrations.ts`):**
  - `up(trx)`: `await ensureColumnAsync(trx, 'puzzles', 'frozen_at', 'TEXT DEFAULT NULL');`
  - `postUp(db)`: `await freezeReachedPuzzlesAndRollbackPostFreezeCustomWordsAsync(db);`
- **Lazy Freeze Stamp on Serve (`packages/server/src/features/puzzle/puzzle.queries.ts`):**
  - Include `frozen_at` in `getPuzzleRowBySlot` / `PuzzleRow`.
  - When `getFullPuzzleBySlot` resolves an active puzzle whose `airDate = getScheduledAirDateIfReached(activeSlots, epochDate, slot)` is non-null and `row.frozen_at === null`, lazily stamp `frozen_at = airDate` (piggybacked into the same `UPDATE` if `computed_data` was also missing, or via `stampPuzzleFrozenIfReached`).

### 3.3 Admin Routes & UI Parity (`@sanakenno/server`, `@sanakenno/admin`)

- **Blocked Words (`admin-puzzles.routes.ts`):**
  - `POST /api/admin/block` and `DELETE /api/admin/block/:id` run `recomputeActivePuzzlesAffectedByWordsAsync(db, [word])` lock-free after the short `blocked_words` + `admin_log` transaction (skipping all frozen puzzles) and return `affected_puzzles: number` in the JSON response.
- **Word Review (`admin-word-review.queries.ts`, `admin-word-review.routes.ts`):**
  - `GET /api/admin/word-review/next` counts `affected_puzzles` across **unfrozen future active puzzles only**, matching the exact count updated by `POST /api/admin/word-review` and `DELETE /api/admin/word-review/decisions/:word`.
- **Hardest Words Audit (`admin-analytics.queries.ts`):**
  - `getHardestWordsAcrossPuzzles` fetches `blocked_words` in its existing parallel wave and excludes already-blocked words from the returned list so clicking `"Estä sana"` removes the word from `"Vaikeimmat sanat"` even though past puzzles remain frozen.
- **Puzzle Editor Variations (`admin-puzzles.routes.ts`):**
  - `GET /api/admin/puzzle/variations` fetches `frozen_at`, `max_score`, `word_count`, `pangram_count`, `computed_data`, and `epoch_date`, returning `is_frozen: boolean`, `frozen_at: string | null`, and (when frozen and precomputed) `frozen_words: string[]` + `frozen_max_score: number` while reflecting the frozen snapshot's `word_count` / `max_score` / `pangram_count` on the active center's variation card.
- **Admin UI (`packages/admin/src/`):**
  - `PuzzleEditor.tsx` + `PuzzleSlotControls.tsx` + `api/admin-client.ts`: Display a `"Jäädytetty (YYYY-MM-DD)"` badge on frozen puzzles and render `frozen_words` / `frozen_max_score` in `AdminWordListPanel` when viewing an unmodified frozen puzzle (`!isDirty`).
  - `WordReview.tsx`: Label candidate impact as `"<N> tulevaan peliin"` and status message as `"Sana \"...\" hyväksytty sanastoon (<N> tulevaa peliä päivitetty)."`.
  - `BlockedWords.tsx` & `HardestWords.tsx`: Clarify in status text that blocking updates future puzzles while frozen puzzles remain unchanged.

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [ ] **Unit / Domain (`tests/unit/puzzle-rotation.test.ts` or `tests/unit/wordlist.test.ts`):**
  - Verify `getScheduledAirDateIfReached` across pre-epoch, epoch day (`today`), `past`, `future`, slot `0` wrap position, and full-cycle wrap-around, matching `getSlotScheduleInfo` parity.
  - Verify `buildPuzzleDataFromWords` matches `computePuzzle` output identically for a given word list.
- [ ] **Integration — Freezing & Retroactive Rollback (`tests/integration/puzzle-freeze.test.ts`):**
  - Verify migration `0014` adds `frozen_at`, stamps all `past` and `today` active puzzles with their exact Helsinki scheduled air dates, leaves `future` puzzles with `frozen_at = NULL`, retroactively strips accepted `word_decisions` where `decidedHelsinkiDate >= airDate` while preserving pre-freeze custom words (`decidedHelsinkiDate < airDate`) and leaving `blocked_words` untouched, and is idempotent on re-run.
  - Verify lazy freeze stamping on `GET /api/puzzle` stamps `frozen_at` once on a newly reached day's puzzle and stays frozen afterward.
  - Verify `POST /api/admin/word-review` (accept / flip to reject), `DELETE /api/admin/word-review/decisions/:word`, `POST /api/admin/block`, and `DELETE /api/admin/block/:id` ONLY recompute unfrozen `future` active puzzles and NEVER mutate `computed_data` or `max_score` on `past` or `today` frozen puzzles.
  - Verify `GET /api/admin/word-review/next` reports `affected_puzzles` counting only unfrozen future puzzles, `GET /api/admin/word-finds/hardest` excludes already-blocked words even when frozen past puzzles retain them, and `GET /api/admin/puzzle/variations` returns `is_frozen: true`, `frozen_at`, and `frozen_words` matching the frozen snapshot rather than the live dictionary.
- [ ] **Updated Integration Tests (`tests/integration/admin-puzzles.test.ts`, `tests/integration/admin-word-review.test.ts`):**
  - Update test `epoch_date` / slot fixtures so recompute assertions exercise future unfrozen puzzles and verify frozen puzzles remain unchanged.

### Visual & Mechanical Gate

- [ ] **Visual Inspection (`pnpm run screenshot admin`):** Inspect 390px mobile and 1280px desktop screenshots of `#/admin` (`PuzzleEditor` frozen badge + word list, `WordReview` `"tulevaan peliin"` impact card).
- [ ] **Mechanical Gate:** `pnpm run check:agent` passes 100%.
- [ ] **Docs:** Update `PROJECT_MAP.md` for `puzzles.frozen_at`, migration `0014`, and `puzzle-freeze.queries.ts`.
