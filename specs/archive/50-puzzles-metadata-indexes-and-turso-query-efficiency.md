# Spec 50: Puzzle Metadata Columns, Covering Indexes & Turso Query Efficiency

Status: shipped
Branch: spec/50-puzzles-metadata-indexes-and-turso-query-efficiency

## 1. Objective

Eliminate warm-instance archive spikes (7.77 s in production logs), redundant `computed_data` JSON scans and multi-megabyte Turso transfers inside admin write locks, missing covering/analytics indexes, sequential multi-RTT read waves, and 3-RTT interactive write transactions on single-statement writes—while preserving exact API parity across local SQLite and Turso.

## 2. Invariants & Non-Goals

- **Preserved Invariants:**
  - Exact API JSON response shapes and error contracts for `/api/puzzle*`, `/api/archive`, `/api/player/*`, `/api/achievement`, `/api/failed-guess`, `/api/word-find`, `/api/auth/*`, and `/api/admin/*`.
  - Immediate multi-instance consistency across Cloud Run containers (no stale in-memory puzzle cache; `puzzles.word_count`, `puzzles.pangram_count`, `puzzles.max_score`, and `puzzles.computed_data` stay atomically updated in Turso on every write).
  - Dual-engine parity: both `kysely-sqlite` (local dev/Vitest) and `kysely-libsql` (Turso) run identical migrations and query behavior.
  - Preserve `julianday(expires_at)` session expiry comparisons on `player_sessions` (`player-auth.queries.ts`) and `sessions` (`admin-auth.queries.ts`) for legacy space-formatted 90-day session compatibility (Spec 39).
  - All source, script, and test files stay strictly under the 500-line ceiling enforced by `tests/architecture.test.ts` (extract helpers if `puzzle.queries.ts` approaches the cap, and place new projection tests in a dedicated integration test file rather than the 496-line `tests/integration/admin-puzzles.test.ts`).
- **Explicit Non-Goals:**
  - Frontend changes (`packages/web` and `packages/admin` are untouched).
  - Re-introducing an in-memory puzzle or `activeSlots` TTL cache.
  - Adding a composite index on `combinations` (leading range predicate `total_pangrams BETWEEN 1 AND 5` defeats trailing-column seeks and `ORDER BY` elimination).
  - Changing `julianday(expires_at)` queries on `player_sessions` or `sessions`.
  - Cloud Run `--cpu-boost`, bitmask wordlist indexing / `suggestPuzzle` optimization, or `db_retry` structured logging (covered in Spec 51).

## 3. Contract & Architecture

### 3.1 Schema & Migration `0010` (`packages/server/src/db/`)

- **`schema.ts` & `baseline-sql.ts`:**
  - Add nullable integer columns `word_count: Generated<number | null>` and `pangram_count: Generated<number | null>` to `PuzzlesTable`, declared *before* `computed_data` in `baseline-sql.ts` so fresh databases store all scalar columns ahead of ~20 KB JSON payloads.
  - Add `CREATE INDEX IF NOT EXISTS idx_achievements_achieved_at ON achievements(achieved_at)` to `baseline-sql.ts` (while `idx_puzzles_active_meta` is created in migration `0010` after `ensureColumnAsync` so existing pre-`0010` databases never reference `word_count`/`pangram_count` before `ALTER TABLE`).
- **`async-migrations.ts`:**
  - Support an optional `postUp?: (db: Kysely<Database>) => Promise<void>` hook on `AsyncMigration`, executed after the migration's `BEGIN IMMEDIATE` transaction commits so CPU/multi-RTT backfills never hold a remote Turso write lock.
  - Append `0010-puzzle-metadata-columns-and-indexes`:
    - **`up(trx)` (fast atomic DDL + single-SQL backfill before index build):**
      1. `ensureColumnAsync(trx, 'puzzles', 'word_count', 'INTEGER DEFAULT NULL')` and `ensureColumnAsync(trx, 'puzzles', 'pangram_count', 'INTEGER DEFAULT NULL')`.
      2. Backfill `word_count` and `pangram_count` in a single SQL `UPDATE` *before* creating `idx_puzzles_active_meta` (avoiding double index-entry churn) for all rows where `computed_data IS NOT NULL AND (word_count IS NULL OR pangram_count IS NULL) AND json_valid(computed_data) AND json_type(computed_data, '$.hint_data.word_count') = 'integer' AND json_type(computed_data, '$.hint_data.pangram_count') = 'integer'`.
      3. Create `idx_puzzles_active_meta` and `idx_achievements_achieved_at` (`CREATE INDEX IF NOT EXISTS ...`).
    - **`postUp(db)` (lock-free active `NULL` backfill):**
      4. Query `SELECT slot, letters, center FROM puzzles WHERE is_active = 1 AND computed_data IS NULL`. If rows exist, ensure a wordlist is loaded (`if (getWordlist().size === 0) loadWordlist()`—never overwriting custom `setWordlist()` state in tests), and if non-empty, load `blocked_words` once, compute missing active rows in memory via `computePuzzle()`, and persist `max_score`, `word_count`, `pangram_count`, and `computed_data` using standalone `runSingleWriteWithRetry` updates guarded by `WHERE slot = ? AND computed_data IS NULL` (bounded concurrency, chunks of 5).
- **`seed.ts`:**
  - Persist `word_count` and `pangram_count` alongside `max_score` and `computed_data` when seeding sample puzzles.

### 3.2 Eliminate `computed_data` Scans, Redundant Reads & Sequential RTTs (`packages/server/src/features/`)

- **`puzzle.queries.ts` (extract `puzzle-rotation.ts` helper module to stay well below 500 lines):**
  - Update `getArchiveMetadata()` to select `['slot', 'letters', 'center', 'max_score', 'word_count']` directly from `puzzles`—removing `json_valid`, `json_type`, and `json_extract` completely so SQLite serves the query from `idx_puzzles_active_meta` with zero overflow-page reads. On lazy fallback (`max_score === null || word_count === null`), write back all four columns (`max_score`, `word_count`, `pangram_count`, `computed_data`) via `runSingleWriteWithRetry` guarded by `WHERE slot = ? AND (computed_data IS NULL OR word_count IS NULL OR max_score IS NULL)`.
  - Update `getFullPuzzleBySlot()` write-through fallback to persist all four columns via `runSingleWriteWithRetry` with the same `NULL` guard.
  - Add `getPuzzleForSync(db, slot)` returning `SyncPuzzleData | null` for a single active slot (`WHERE slot = ? AND is_active = 1`) without querying all active slots.
- **`player-sync.routes.ts`, `player-sync.queries.ts` & `player-sync-bulk.queries.ts`:**
  - Widen `puzzleDataToMeta()` and `upsertCanonicalPuzzleProgress()`'s `preloadedPuzzle` parameter to accept `SyncPuzzleData | null`, and use `getPuzzleForSync(db, payload.puzzle_number)` in `POST /api/player/sync/progress` (and as the fallback in `upsertCanonicalPuzzleProgress`), eliminating 327 redundant row reads per sync.
- **`admin-puzzles.queries.ts` & `admin-puzzles.routes.ts`:**
  - Replace `getAllActivePuzzles()` with narrow projections covered by `idx_puzzles_active_meta`:
    - `findDuplicateConflicts()` and `recomputeAffectedPuzzlesForWord()` select only `['slot', 'letters', 'center']`.
    - `buildAdminSchedule()` selects `['slot', 'letters', 'center', 'max_score', 'word_count', 'pangram_count']` (checking `!== null && !== undefined` so legitimate `0` counts are preserved), falling back to `getBlockedWords` + `computePuzzle` only for rows with `NULL` counts and lazily writing back all four columns via `runSingleWriteWithRetry` with a `NULL` guard.
  - Persist/swap `word_count` and `pangram_count` in `insertOrUpdatePuzzle()` (using single-statement `ON CONFLICT(slot) DO UPDATE` instead of `SELECT` + `INSERT`/`UPDATE`), `updatePuzzleCenter()`, `swapPuzzles()`, and `recomputeAffectedPuzzlesForWord()`.
  - Reuse `activeSlots` in `GET /api/admin/puzzle/slots` (`Promise.all([getActiveSlots, getEpochDate])` + `computePuzzleSlotForDate`), `GET /api/admin/puzzle/variations` (deriving `prev_slot` / `next_slot` via `< slot` / `> slot` comparisons so soft-deleted slots preserve exact neighbour behavior), and `POST /api/admin/puzzle`.
- **`admin-analytics.routes.ts`:**
  - In `GET /api/admin/word-finds`, reuse `activeSlots` across `display_number` resolution and parallelize `getFullPuzzleBySlot(db, slot, activeSlots)` with `getWordFindRows(db, slot)` via `Promise.all()`.
- **`player-auth.queries.ts`:**
  - Use `.returning('id')` in `createPlayerIdentity()` instead of `INSERT` + separate `SELECT id` inside the write transaction.
  - Use indexed `.where('expires_at', '<=', nowIso)` instead of `julianday(expires_at) <= julianday(...)` when pruning expired `player_transfer_tickets` in `createTransferTicket()` (`player_transfer_tickets.expires_at` is strictly ISO-8601 UTC).

### 3.3 Single-Statement Retried Writes (`db/retry.ts`, `db/connection.ts`, `telemetry.routes.ts`, `player-auth.routes.ts`, `admin-auth.routes.ts`)

- **`db/retry.ts` & `db/connection.ts`:**
  - Add `runSingleWriteWithRetry<T>(work: () => Promise<T>, options?: SingleWriteOptions)` (re-exported with `SingleWriteOptions` from `connection.ts`) that retries definite pre-commit transient errors (`isSqliteBusyError`) on a standalone statement **without** opening an interactive `BEGIN IMMEDIATE` / `COMMIT` transaction.
- **`telemetry.routes.ts`, `player-auth.routes.ts` & `admin-auth.routes.ts`:**
  - Switch single-statement telemetry writes (`insertAchievement`, `upsertFailedGuess`, `upsertWordFind`) from `runImmediateTransactionWithRetry` to `runSingleWriteWithRetry` (cutting each write from 3 Turso HTTP RTTs holding a remote write lock to 1 pipelined HTTP request).
  - Wrap standalone session deletes (`deletePlayerSession` in `POST /api/player/auth/logout` and `deleteAdminSession` in `POST /api/auth/logout`) in `runSingleWriteWithRetry`.

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [x] **Migrations & Query Plans (`tests/integration/db-migrations.test.ts`):**
  - Verify migration `0010` adds `word_count` and `pangram_count`, creates `idx_puzzles_active_meta` and `idx_achievements_achieved_at`, backfills `word_count`/`pangram_count` from valid `computed_data` (ignoring malformed JSON shapes), and backfills active `computed_data IS NULL` rows via `postUp` without touching soft-deleted (`is_active = 0`) rows or clobbering `setWordlist()`.
  - Verify `EXPLAIN QUERY PLAN` confirms `USING COVERING INDEX idx_puzzles_active_meta` for `getActiveSlots()`, `getArchiveMetadata()`'s `puzzles` query, and `buildAdminSchedule()`'s `puzzles` query, and `USING INDEX idx_achievements_achieved_at` for `getAchievementRows()`.
- [x] **Archive & Admin Metadata Projections (`tests/integration/puzzle-metadata-projections.test.ts`):**
  - Verify `GET /api/archive?all=true` and `GET /api/admin/schedule` return exact `word_count`, `max_score`, and `pangram_count` directly from scalar columns even when `computed_data` contains minimal/dummy JSON or the wordlist is cleared after write, while lazily backfilling all four columns when `word_count` is `NULL`.
  - Verify puzzle create, update, center-change, swap, block-word, and unblock-word atomically keep `word_count` and `pangram_count` in sync with `computed_data`, and `GET /api/admin/puzzle/variations` preserves `prev_slot`/`next_slot` for both active and soft-deleted slots.
- [x] **Sync & Single-Write Retry (`tests/integration/libsql-dialect.test.ts`, `tests/integration/puzzle-metadata-projections.test.ts`, `tests/integration/telemetry.test.ts`):**
  - Verify `runSingleWriteWithRetry()` retries on `SQLITE_BUSY` / `HRANA_STREAM_EXPIRED` without opening a transaction and does not retry `HRANA_CLOSED_ERROR`.
  - Verify `POST /api/word-find`, `POST /api/failed-guess`, `POST /api/achievement`, `POST /api/player/sync/progress`, and logout routes preserve exact status codes, spoiler locks, payloads, and sanitization behavior.

### Mechanical Gate

- [x] **Mechanical Gate:** `pnpm run check:agent` passes 100%.
- [x] **Docs:** Update `PROJECT_MAP.md` migration range (`0001–0010`), precomputed scalar puzzle metadata columns + covering index, and single-statement retry policy.
