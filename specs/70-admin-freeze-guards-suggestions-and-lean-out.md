# Spec 70: Frozen Schedule Enforcement, Suggestion Accuracy & Admin Lean-Out

Status: approved
Branch: spec/70-admin-freeze-guards-suggestions-and-lean-out

## 1. Objective

Enforce Spec 62's schedule freeze across every admin puzzle mutation and `#/admin` editor control, harden wrap-around headroom reporting and post-wrap append safety, fix `suggestPuzzle` post-block filtering and `POST /api/admin/block` cross-table consistency, push Turso filtering into SQL for Word Review and Hardest Words, and lean out `PuzzleEditor` state and `admin-client.ts` RPC typing in one cohesive admin/backend pass.

## 2. Invariants & Non-Goals

- **Frozen puzzles are immutable in-place:** Any puzzle where `isPuzzleFrozen(row.frozen_at, airDateIfReached)` is true (`past` or `today`) cannot be soft-deleted, swapped, overwritten in-place, or have its center changed (`409 Conflict` with Finnish message).
- **No index shifts before frozen slots:** Reactivating a soft-deleted slot (`POST /api/admin/puzzle` with `slot` targeting an `is_active = 0` row) is rejected with `409 Conflict` if `slot < maxFrozenSlot`, guaranteeing `activeSlots` indices for all frozen puzzles stay 100% invariant.
- **Read-only variation preview preserved on frozen puzzles:** In `#/admin` `PuzzleEditor`, admins may still click alternate center letters on a frozen puzzle to inspect live word lists and clone the configuration into a new future slot (`"Luo uutena pelinä"`), while in-place Save/Delete/Swap/Center-save controls are disabled.
- **Accurate wrap-around headroom:** Once `daysSinceEpoch >= totalActive`, `computeDaysRemainingInCycle` returns `0` (instead of resetting to `totalActive`), keeping Admin's critical headroom banner visible until new puzzles are added.
- **500-line file cap:** `admin-puzzles.routes.ts` (`485` LOC) and `puzzle.queries.ts` (`493` LOC) are near the limit; extract blocked-word + schedule routes into `admin-blocked.routes.ts` (mounted cleanly under `/api/admin` so RPC paths are unchanged) and keep schedule helpers in `puzzle-rotation.ts`.
- **Non-Goals:** No full multi-cycle `puzzle_schedule` history table (Cycle 1 freeze immutability + `days_remaining = 0` wrap alert is sufficient unless multi-cycle repeats are later requested), no player-facing gameplay changes, and no external Kotus/Wiktionary lookup links in `WordReview` (deferred to `## Future Ideas`).

## 3. Contract & Architecture

- **Kysely Queries & Rotation (`@sanakenno/server`):**
  - `packages/server/src/features/puzzle/puzzle-rotation.ts`:
    - Update `computeDaysRemainingInCycle`: when `daysSinceEpoch >= totalActive`, return `0`; when `0 <= daysSinceEpoch < totalActive`, return `totalActive - daysSinceEpoch`; when `daysSinceEpoch < 0`, return `totalActive`.
    - Update `getScheduledAirDateIfReached` / `isPuzzleFrozen` call sites for newly appended slots after wrap-around: if `daysSinceEpoch >= totalActive` and a puzzle row has `frozen_at === null` AND was created after wrap (unfrozen), treat explicit `frozen_at` safely so newly appended puzzles do not falsely freeze as `'past'` before airing.
  - `packages/server/src/features/admin-puzzles/admin-puzzles.queries.ts`:
    - Add `assertSlotMutable(trx, slot)` helper checking `isPuzzleFrozen` (and `slot < maxFrozenSlot` for inactive reactivation) inside the `BEGIN IMMEDIATE` write transaction so TOCTOU races cannot bypass the guard.
    - Update `insertBlockedWord` to use shared `normalizeWord(word)` and, within the same transaction, remove any conflicting `'accepted'` row in `word_decisions` for that normalized word.
  - `packages/server/src/features/admin-suggestions/suggestion-engine.ts`:
    - Build `usedKeys` and `recentRows` from `activePuzzles` (`is_active === 1`), not `allPuzzles`.
    - Sort `scoredCandidates` descending and validate top candidates sequentially via `computePuzzle(letters, center, blockedWords, extraWords)` until one passes `word_count >= minWords && word_count <= maxWords && pangram_count >= 1 && pangram_count <= MAX_PANGRAMS`; recompute `variations` via `computeVariations` for the winning letter set so returned counts reflect current `blocked_words` and `word_decisions`.
  - `packages/server/src/features/admin-word-review/admin-word-review.queries.ts`:
    - Push `WHERE word NOT IN (SELECT word FROM word_decisions) AND word NOT IN (SELECT word FROM blocked_words)` into the SQL query in `getNextWordReviewCandidate` (keeping JS normalization fallback only for legacy unnormalized rows).
  - `packages/server/src/features/admin-analytics/admin-analytics.queries.ts`:
    - In `getHardestWordsAcrossPuzzles`, query qualifying puzzle slots first (`SELECT puzzle_number FROM word_finds GROUP BY puzzle_number HAVING MAX(count) >= 5`), then fetch `puzzles.computed_data` and `word_finds` strictly `WHERE slot IN (...)` instead of downloading all unplayed future puzzles from Turso.
- **Hono RPC Routes (`@sanakenno/server`):**
  - `packages/server/src/features/admin-puzzles/admin-puzzles.routes.ts` (extracting `/blocked`, `/block`, `/block/:id`, `/schedule` into `admin-blocked.routes.ts` mounted via `.route('/', createAdminBlockedRoutes(db))` to preserve exact RPC types and stay `< 380` LOC):
    - Enforce `assertSlotMutable` on `POST /api/admin/puzzle` (when `body.slot !== undefined`), `DELETE /api/admin/puzzle/:slot`, `POST /api/admin/puzzle/swap` (both `slotA` and `slotB`), and `POST /api/admin/puzzle/center`, returning `409` with clear Finnish error text when frozen.
    - Normalize `body.word` via shared `normalizeWord` in `POST /api/admin/block`.
    - On `GET /api/admin/puzzle/variations` for any saved slot (frozen or unfrozen), return `saved_words` and `saved_max_score` directly from `puzzles.computed_data` (retaining `frozen_words` / `frozen_max_score` for backward compatibility or unifying cleanly) so switching slots in `#/admin` requires zero extra `POST /api/admin/preview` round-trips.
- **Admin Frontend (`@sanakenno/admin`):**
  - `packages/admin/src/api/admin-client.ts`:
    - Upgrade `unwrapRpcJson` with `OkJson<R>` (`Extract<R, { status: 200 | 201 }>`) so Hono RPC success payloads are inferred directly without widening to error unions, replacing manual `unwrapJson<{...}>` response re-declarations across the client.
  - `packages/admin/src/PuzzleEditor.tsx` & `packages/admin/src/PuzzleSlotControls.tsx`:
    - Remove the ~14 `useState` mirrors synced from `puzzleQuery.data` via `useEffect`; derive loaded puzzle fields directly from `puzzleQuery.data` and keep minimal draft state (`draftLetters`, `draftCenter`) only while editing.
    - Use `saved_words` / `saved_max_score` from `puzzleQuery.data` when the loaded slot is unmodified, calling `POST /api/admin/preview` only when letters/center differ from the saved slot or creating a new puzzle.
    - Disable destructive in-place actions (`Tallenna` overwrite, `Poista`, `Vaihda`, center-save) when `is_frozen` is true, showing a clear disabled tooltip/label while keeping variation click-to-preview and `"Luo uutena pelinä"` cloning enabled.
- **Version History (`packages/shared/src/version-history.json`):** `Skip (internal / admin / backend)` — admin schedule guards, suggestion accuracy, Turso SQL pushdown, and admin UI/client lean-out.

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [ ] **Integration (`tests/integration/admin-puzzles.test.ts`, `tests/integration/health.test.ts`):**
  - Update valid delete/swap/center tests in `admin-puzzles.test.ts` to operate on unfrozen future slots, and add explicit `409 Conflict` regression tests for deleting, swapping, overwriting, changing center on a frozen puzzle, and reactivating a soft-deleted slot earlier than a frozen slot.
  - Verify `POST /api/admin/block` normalizes hyphenated input (`'palo-ovi'` → `'paloovi'`) and clears any conflicting `'accepted'` row in `word_decisions`.
  - Verify `GET /api/admin/puzzle/variations?slot=...` returns precomputed `words` / `max_score` for both frozen and unfrozen saved puzzles.
  - Update `health.test.ts` and add a wrap-around test verifying `computeDaysRemainingInCycle` returns `0` once `daysSinceEpoch >= totalActive`.
- [ ] **Integration (`tests/integration/admin-suggestions.test.ts` & `tests/integration/admin-word-review.test.ts` & `tests/integration/admin-analytics.test.ts`):**
  - Verify `suggestPuzzle` skips a top candidate whose only pangram (or min word count) was invalidated by `blocked_words` and falls back to the next valid candidate, and allows re-suggesting a soft-deleted (`is_active = 0`) letter set.
  - Verify `getNextWordReviewCandidate` excludes `word_decisions` and `blocked_words` via SQL pushdown and `getHardestWordsAcrossPuzzles` ignores unplayed future slots while returning identical rankings for qualifying played puzzles.
- [ ] **UI Interaction (`tests/unit/admin-puzzle-freeze-ui.test.tsx`):**
  - Verify frozen puzzles render disabled Delete/Swap/in-place-Save controls, skip `adminPreview` on unmodified slot load (both frozen and unfrozen), still preview alternate centers on click, and allow cloning a modified frozen board as a new future puzzle.

### Visual & Mechanical Gate

- [ ] **Mechanical Gate:** `pnpm run check:agent` passes 100%.
