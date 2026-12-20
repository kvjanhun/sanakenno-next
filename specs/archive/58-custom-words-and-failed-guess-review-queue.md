# Spec 58: Custom Words & Failed-Guess Review Queue

Status: shipped
Branch: spec/58-custom-words-and-failed-guess-review-queue

## 1. Objective

Enable the admin to expand Sanakenno's accepted dictionary from recurring player `failed_guesses` via a one-word-at-a-time review queue in `#/admin` (accept or reject each candidate with total guesses, distinct days guessed, date range, affected active puzzle count, and inflection hint), backed by a Turso-persisted `word_decisions` table (`migration 0013`) and multi-instance-safe `extraWords` puzzle computation.

## 2. Invariants & Non-Goals

- **Preserved Invariants:**
  - **Multi-Instance Turso Safety:** Never mutate process-local `_allWords` for DB custom words. Load accepted custom words from Turso via `getAcceptedCustomWords(db)` in parallel with `getBlockedWords(db)` and pass `extraWords: string[] = []` into `puzzleWords`, `computePuzzle`, and `computeVariations`.
  - **Atomic Precomputed Updates:** Accepting a word or deleting an accepted decision recomputes affected active puzzles (`max_score`, `word_count`, `pangram_count`, `computed_data`) in Turso immediately so all Cloud Run instances stay consistent.
  - **Reversible Decisions:** Accepted and rejected words live in `word_decisions` and can be reversed at any time via `DELETE /api/admin/word-review/decisions/:word`.
  - **Dual-Engine Parity & <500-Line Cap:** Runs identically on local SQLite and Turso libSQL; all files stay strictly under 500 lines (`wordlist.ts` extracts `parseComputedPuzzleData` into `wordlist-helpers.ts`, `puzzle.queries.ts` delegates custom words query to `custom-words.queries.ts`).
- **Explicit Non-Goals:**
  - Modifying static `kotus_words.txt` or `scripts/filter-kotus-wordlist.ts`.
  - Automatically accepting words without explicit admin approval.
  - Backfilling historical player scores on already-played puzzles.

## 3. Contract & Architecture

### 3.1 Schema & Migration `0013` (`packages/server/src/db/`)

- **`schema.ts`, `baseline-sql.ts`, `async-migrations.ts`:**
  - Add `WordDecisionsTable`: `word: string` (PRIMARY KEY), `decision: 'accepted' | 'rejected'`, `decided_at: Generated<string>`.
  - Add `CREATE TABLE IF NOT EXISTS word_decisions` + `CREATE INDEX IF NOT EXISTS idx_word_decisions_decision ON word_decisions(decision)` in `baseline-sql.ts` and `0013-add-word-decisions-table` in `async-migrations.ts`.

### 3.2 Multi-Instance-Safe `extraWords` (`packages/server/src/features/puzzle/`)

- **`wordlist-helpers.ts` & `wordlist.ts`:**
  - Extract `parseComputedPuzzleData` into `wordlist-helpers.ts` so `wordlist.ts` stays well under 500 lines.
  - Add optional `extraWords: string[] = []` parameter to `puzzleWords`, `computePuzzle`, and `computeVariations` (filtering matching `extraWords` by letter set, center, length, `pangramOnly`, and `blockedSet`, deduplicating against Kotus matches, and keeping output sorted).
- **`custom-words.queries.ts`:**
  - Add `getAcceptedCustomWords(db): Promise<string[]>` returning `word` rows where `decision = 'accepted'`.
- **Callers:** Pass `extraWords` (loaded in parallel with `getBlockedWords(db)`) in `puzzle.queries.ts`, `admin-puzzles.queries.ts`, `admin-puzzles.routes.ts`, `suggestion-engine.ts`, and `migration-helpers.ts` (`0010`/`0012` `postUp`).

### 3.3 Admin Word Review Feature Slice (`@sanakenno/shared`, `@sanakenno/server`)

- **Shared Schemas (`packages/shared/src/schemas/admin-word-review.ts`, re-exported from `@sanakenno/shared`):**
  - `WordDecisionSchema` (`'accepted' | 'rejected'`), `AdminWordReviewNextQuerySchema` (`sort: 'count' | 'days'`, `skip`), `AdminWordReviewCandidateSchema`, `AdminWordReviewNextResponseSchema`, `AdminWordReviewDecisionPayloadSchema`, `AdminWordReviewDecisionResponseSchema`, `AdminWordReviewListQuerySchema`, `AdminWordReviewListResponseSchema`.
- **Server Module (`packages/server/src/features/admin-word-review/`), mounted at `/api/admin` in `app.ts`:**
  - `GET /api/admin/word-review/next?sort=count|days&skip=w1,w2` — returns `{ candidate: { word, total_count, days_count, first_seen, last_seen, affected_puzzles, is_likely_inflection } | null, remaining_count }` excluding words in `word_decisions`, `blocked_words`, `getWordlist()`, invalid/short (<4) words, and `skip`.
  - `POST /api/admin/word-review` (CSRF) — `{ word, decision: 'accepted' | 'rejected' }`: validates ≥4 Finnish letters, rejects if already in Kotus (when `decision === 'accepted'`), upserts `word_decisions`, logs `admin_log` (`word_accept` / `word_reject`), and if `accepted` recomputes affected active puzzles using both `blockedWords` and `extraWords`. Returns `{ word, decision, affected_puzzles }`.
  - `GET /api/admin/word-review/decisions?decision=accepted|rejected` — lists saved decisions ordered by `decided_at DESC`.
  - `DELETE /api/admin/word-review/decisions/:word` (CSRF) — deletes decision, logs `word_decision_delete`, and if deleted row was `'accepted'`, recomputes affected active puzzles.

### 3.4 Admin UI (`@sanakenno/admin`)

- **`api/admin-client.ts`:** Add `adminGetNextWordReview`, `adminSubmitWordDecision`, `adminGetWordDecisions`, `adminDeleteWordDecision`.
- **`WordReview.tsx` (mounted as `'review'` / `'Sanatarkistus'` tab in `WordData.tsx`):**
  - One-word-at-a-time card displaying word, optional `"Mahdollinen taivutusmuoto"` badge, total guesses (`X kertaa`), distinct days (`Y eri päivänä`), date range (`first_seen – last_seen`), affected active puzzles count, sort toggle (`Eniten arvauksia` / `Eniten päiviä`), remaining count, and actions: `Hyväksy sanastoon` (primary), `Hylkää` (danger), `Ohita` (secondary, appends to local `skip` list and fetches next).
  - Below card: toggleable list of `Hyväksytyt lisäsanat` and `Hylätyt ehdotukset` with 1-click `Kumoa` (`DELETE`).

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [ ] **Unit (`tests/unit/wordlist.test.ts`):** Verify `extraWords` in `puzzleWords`, `computePuzzle`, and `computeVariations` filters by letter set, center, length, `pangramOnly`, and `blockedWords`, deduplicates against Kotus words, and stays sorted without mutating global `_allWords`.
- [ ] **Integration (`tests/integration/admin-word-review.test.ts`):** Verify queue ordering (`count` vs `days`), `days_count` / `total_count` aggregation, exclusion of Kotus/blocked/decided/skipped words, accepting a word immediately includes it in `GET /api/puzzle/:slot` & `computed_data`, rejecting excludes it from next queue, deleting an accepted decision removes it from affected active puzzles, and auth/CSRF enforcement.
- [ ] **UI Interaction (`tests/unit/admin-components.test.tsx`):** Verify `WordReview` renders candidate stats, handles `Hyväksy sanastoon`, `Hylkää`, `Ohita` auto-advancing to the next candidate, and supports `Kumoa` on saved decisions.

### Mechanical Gate

- [ ] **Mechanical Gate:** `pnpm run check:agent` passes 100%.
- [ ] **Docs:** Update `PROJECT_MAP.md` with `word_decisions` (migration `0013`), `extraWords`, and `admin-word-review` endpoints/UI.
