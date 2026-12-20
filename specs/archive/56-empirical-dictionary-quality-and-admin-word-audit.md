# Spec 56: Empirical Dictionary Quality Pass & Admin Low-Find Word Audit

Status: shipped
Branch: spec/56-empirical-dictionary-quality-and-admin-word-audit

## 1. Objective

Eliminate empirically unfindable Kotus edge-case words and acronyms (`adhd`, `sora-r`, `suhu-s`, `pöytye`, `lues`, etc.) that cause unfair `Täysi kenno` dead-ends in live Turso puzzles via a lock-free Turso migration (`0012`), and add a cross-puzzle **"Vaikeimmat sanat"** low-find audit endpoint and Admin panel so ongoing dictionary curation stays data-driven and self-service.

## 2. Invariants & Non-Goals

- **Preserved Invariants:**
  - **Strict Kotus Purity Preserved:** Only removes/blocks words via `blocked_words` (standard admin-reversible mechanism); never invents non-Kotus answers.
  - **Admin Reversibility:** All newly blocked words are stored in `blocked_words`, so the admin can inspect or unblock any individual entry in `#/admin` → `Estetyt sanat` at any time.
  - **Turso-Safe Lock-Free Recompute (`0012`):** Migration `0012` inserts words into `blocked_words` inside `up(trx)` (`ON CONFLICT DO NOTHING`) and recomputes ONLY affected active puzzles in `postUp(db)`—deduplicating affected slots across the batch so each affected puzzle is recomputed and persisted **at most once** via `runSingleWriteWithRetry` in bounded chunks of 5.
  - **No Breaking Changes to `GET /api/admin/word-finds`:** Existing per-puzzle word-find endpoint and `WordFinds` tab keep identical contracts.
  - **File-Size Cap:** Keep all files under 500 lines (`admin-analytics.queries.ts` is 213 lines, `WordData.tsx` / `WordFinds.tsx` stay concise).
- **Explicit Non-Goals:**
  - Adding a non-Kotus `extra_words` / colloquial whitelist in this slice (admin-accepted custom words from `failed_guesses` are implemented in Spec 58).
  - Modifying `kotus_words.txt` or `scripts/filter-kotus-wordlist.ts` (blocking via `blocked_words` keeps dictionary diffs minimal, reversible, and consistent with existing admin tooling).
  - Altering historical `player_puzzle_states.found_words` or lowering existing players' stored `score` on already-played puzzles.

## 3. Contract & Architecture

### 3.1 Curated Empirical Blocklist & Turso Migration `0012` (`packages/server/src/db/`)

- **`baseline-sql.ts`:**
  - Append `'mulkku'` to `CURATED_BLOCKED_WORDS` (offensive consistency catch from `failed_guesses`: 16× across 8 days).
  - Export a separate constant `EMPIRICAL_UNFINDABLE_BLOCKED_WORDS: readonly string[]` documenting the data-backed `Täysi kenno` killers observed across 142,415 player-word observations and 301 `word_finds` puzzles:
    - Acronyms & single-letter hyphen artifacts: `'adhd'`, `'sorar'`, `'suhus'`, `'yhisä'`, `'blisssymboli'`.
    - Archaic / ultra-obscure / non-lemma entries (~0%–6% find rate across ≥30 synced players or 0 telemetry finds across ≥2 puzzles): `'pöytye'`, `'suuluukku'`, `'selys'`, `'väive'`, `'annatto'`, `'jamaan'`, `'ulolle'`, `'lues'`, `'jute'`, `'huuri'`, `'aijai'`, `'hihhei'`, `'elje'`, `'dari'`, `'reesus'`.
- **`async-migrations.ts` — Migration `0012-curated-unfindable-words-and-recompute`:**
  - **`up(trx)`:** Insert `['mulkku', ...EMPIRICAL_UNFINDABLE_BLOCKED_WORDS]` into `blocked_words` with `.onConflict((oc) => oc.column('word').doNothing())`, returning or recording only the words actually inserted (or recomputing all active puzzles matching any word in the list inside `postUp`).
  - **`postUp(db)`:**
    1. Ensure wordlist is loaded (`if (getWordlist().size === 0) loadWordlist()`—never clobbering `setWordlist()` in tests).
    2. Query active `puzzles` (`slot, letters, center`), find the deduplicated union of active slots whose `(letters, center)` can form at least one word from the newly seeded batch.
    3. Load `blocked_words` once, recompute each affected active slot via `computePuzzle()`, and update `max_score`, `word_count`, `pangram_count`, `computed_data`, and `updated_at` in chunks of 5 via `runSingleWriteWithRetry`.

### 3.2 Cross-Puzzle Hardest / Low-Find Words Audit (`@sanakenno/shared`, `@sanakenno/server`, `@sanakenno/admin`)

- **Shared Schema (`packages/shared/src/schemas/admin.ts`):**
  - Add `AdminHardestWordsQuerySchema` (`min_puzzles` default `2`, `max_find_rate` default `0.15`, `limit` default `50`) and `AdminHardestWordsResponseSchema` returning `{ puzzles_analyzed: number; words: Array<{ word: string; puzzles_appeared: number; total_finds: number; estimated_players: number; find_rate: number }> }`.
- **Kysely Query (`packages/server/src/features/admin-analytics/admin-analytics.queries.ts`):**
  - Add `getHardestWordsAcrossPuzzles(db, options)`:
    - In 2 parallel queries, fetch `word_finds` (`puzzle_number, word, count`) and active `puzzles` (`slot, computed_data`) for slots that have `MAX(word_finds.count) >= 5` (ensuring statistically meaningful denominators without scanning empty/unplayed future slots).
    - Compute per-puzzle player proxy `puzMax = MAX(count)` for each eligible slot, aggregate `total_finds` and `estimated_players` (sum of `puzMax`) for every valid puzzle word (including `0`-find words!), filter to words appearing in `>= min_puzzles` puzzles with `find_rate <= max_find_rate`, and sort ascending by `find_rate`, then descending by `puzzles_appeared`.
- **Hono RPC Route (`packages/server/src/features/admin-analytics/admin-analytics.routes.ts`):**
  - Add `GET /api/admin/word-finds/hardest` (behind `requireAdminAuth`) returning `AdminHardestWordsResponseSchema`.
- **Admin UI (`packages/admin/src/WordData.tsx` / `WordFinds.tsx` + `api/admin-client.ts`):**
  - Add a **"Vaikeimmat sanat"** section/tab in `WordData` displaying the cross-puzzle lowest-find-rate words (`word`, `puzzles_appeared`, `total_finds / estimated_players`, `%`) with a 1-click **"Estä sana"** button calling existing `POST /api/admin/block` (`adminBlockWord`, reusing CSRF token + invalidating `['admin', 'blocked']` and `['admin', 'hardest-words']`).

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [ ] **Migration `0012` & Turso Lock-Free Recompute (`tests/integration/blocked-words-migration.test.ts`):**
  - Verify migration `0012` seeds `EMPIRICAL_UNFINDABLE_BLOCKED_WORDS` + `mulkku` idempotently (`ON CONFLICT DO NOTHING`), recomputes affected active puzzles (`max_score`, `word_count`, `pangram_count`, `computed_data` drop the blocked word), and leaves unaffected and inactive (`is_active = 0`) puzzles untouched.
- [ ] **Hardest Words Endpoint (`tests/integration/admin-analytics.test.ts`):**
  - Verify `GET /api/admin/word-finds/hardest` computes accurate cross-puzzle find rates including `0`-find valid words, excludes low-traffic slots (`max_finds < 5`), enforces admin auth, and stops reporting a word once blocked via `POST /api/admin/block`.
- [ ] **Admin UI Interaction (`tests/unit/admin-components.test.tsx`):**
  - Verify the `"Vaikeimmat sanat"` view renders low-find words and that clicking `"Estä sana"` invokes `adminAddBlockedWord` and updates the list.

### Visual & Mechanical Gate

- [ ] **Visual Inspection (`pnpm run screenshot admin` or targeted admin verification):** Verify `#/admin` → `Sanadata` renders cleanly at 390px & 1280px if admin screenshot target is available (otherwise verify layout & contrast tokens).
- [ ] **Mechanical Gate:** `pnpm run check:agent` passes 100%.
- [ ] **Docs:** Update `PROJECT_MAP.md` with migration `0012` and `GET /api/admin/word-finds/hardest`.
