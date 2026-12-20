# Spec 53: Player Session Continuity, Lazy Provisioning & Telemetry Integrity

Status: shipped
Branch: spec/53-player-session-continuity-and-telemetry-integrity

## 1. Objective

Eliminate all four production data-integrity bugs uncovered in the live Turso database—90-day session expiry identity cloning (46.3% duplicate `player_puzzle_states` rows), eager empty-player creation on bounce (75.2% empty `players` rows), missing `achievements.session_id` (zeroing Admin Stats `Pelaajat` mode since v2.0), server-side `elapsed_ms` inflation (433h–6,367h), and stale `combinations.in_rotation` flags—and ship a Turso-safe async migration (`0011`) plus a dry-run-by-default Turso deduplication CLI.

## 2. Invariants & Non-Goals

- **Preserved Invariants:**
  - **Turso / libSQL First:** Every migration step runs identically over `kysely-sqlite` and `kysely-libsql` (Turso). Fast atomic DDL/deletes live in `up(trx)`; multi-row data repairs run lock-free in `postUp(db)` using bounded chunks and `runSingleWriteWithRetry` so remote Turso write locks are never held across multi-RTT loops.
  - **Non-Destructive Boot Migration:** Migration `0011` never deletes or merges non-empty `player_puzzle_states` rows automatically; historical identity-clone deduplication is strictly opt-in via a dry-run CLI (`scripts/dedup-cloned-players.ts`).
  - **Session Expiry Compatibility:** Preserve `julianday(expires_at)` comparisons on `player_sessions` for legacy space-formatted timestamps (Spec 39).
  - **Zero-PII Anonymous Telemetry:** `achievements.session_id` is a random anonymous 32-hex browser identifier stored separately from `player_key` and bearer auth tokens.
  - **File-Size Cap:** Keep all source, script, and test files strictly under 500 lines (`useAuthStore.ts` is currently 452 lines and `admin-puzzles.queries.ts` is 451 lines—extract focused helpers into sibling modules rather than breaching 500 lines).
- **Explicit Non-Goals:**
  - Ranking changes (`Sanataituri`), achievement tier rebalancing, gameplay guidance, dictionary pruning, or suggestion scoring (covered in Specs 54–57).
  - Automatic cross-player merging inside `runMigrationsAsync()`.
  - Changing the 6-digit pairing PIN or email transfer link UX.

## 3. Contract & Architecture

### 3.1 Session Continuity & Non-Destructive Recovery (`@sanakenno/server`, `@sanakenno/web`)

- **Sliding Session Renewal (`packages/server/src/features/player-auth/player-auth.queries.ts`, `player-auth.routes.ts`):**
  - Add `extendPlayerSessionIfExpiring(db, token, ttlMs = 90d, renewThresholdMs = 45d)` that performs a single conditional `UPDATE player_sessions SET expires_at = ? WHERE id = ? AND julianday(expires_at) <= julianday(?)` (only writing when less than 45 days remain, avoiding unnecessary Turso writes on every request).
  - Call `runSingleWriteWithRetry(() => extendPlayerSessionIfExpiring(db, currentToken))` inside `GET /api/player/me` (which runs once per app load), so returning players never silently hit Day-91 expiration.
- **Canonical + Legacy Raw-String Token Reader (`packages/web/src/features/gameplay/storage.ts`, `packages/web/src/api/client.ts`, `packages/web/src/features/player-sync/useAuthStore.ts`):**
  - Add `loadStoredToken(key: string): string | null` in `storage.ts`: attempts `JSON.parse(raw)` first; if parsing throws on an unquoted raw non-empty string (legacy v1.0 token format), returns `raw.trim()` and rewrites it via `saveToStorage(key, value)` so remaining v1.0 clients never drop their valid session token on upgrade.
  - Use `loadStoredToken` in `useAuthStore.ts` (for `AUTH_TOKEN_STORAGE_KEY` and `PLAYER_KEY_STORAGE_KEY`) and in `optionalAuthHeaders()` in `client.ts`.
- **Re-Authenticate via `storedPlayerKey` Before Minting a New Player (`packages/web/src/features/player-sync/useAuthStore.ts`):**
  - When `GET /api/player/me` returns `null` (expired/invalid session) and `storedPlayerKey` exists in `localStorage`, call existing `POST /api/player/auth/transfer/use` with `{ token: storedPlayerKey, stats, puzzle_states }` to mint a fresh session on the **existing `player_id`** and preserve multi-device pairing.
  - Only fall back to clearing stale credentials and lazily re-initializing if `storedPlayerKey` is missing or rejected by the server (`400`).

### 3.2 Lazy Anonymous Player Provisioning (`packages/web/src/features/player-sync/`)

- **Eliminate Empty Bounce Rows (`useAuthStore.ts` + extracted `player-init.ts` helper to stay <500 lines):**
  - On `initialize()`:
    - If `storedToken` exists → validate via `GET /api/player/me` and pull/merge as before (falling back to `storedPlayerKey` recovery on `401`).
    - If no `storedToken` exists, check `storedPlayerKey` first (recover via `/auth/transfer/use` if present).
    - If neither `storedToken` nor `storedPlayerKey` exists AND local gameplay storage is empty (`local.puzzle_states.length === 0 && local.stats.records.length === 0`), **do NOT call `POST /api/player/auth/init`**—set `isLoading: false` and remain in local guest state with zero server writes.
    - If local gameplay data already exists without a token (e.g., offline play before first network connection), call `ensurePlayerInitialized()` to upload it once online.
  - Add deduplicated `ensurePlayerInitialized(): Promise<string | null>` (sharing one in-flight promise so React StrictMode or rapid consecutive actions never create duplicate `players` rows).
  - Trigger `ensurePlayerInitialized()` lazily on the first real user mutation:
    - First accepted word or hint unlock (`syncProgress` / `syncProgressDebounced`),
    - Theme preference change (`syncPreferences`),
    - Opening `SyncModal` / requesting pairing code or transfer link (`generateTransferTicket`, `sendTransferEmail`).

### 3.3 Restore `achievements.session_id` & Fix `elapsed_ms` Inflation (`@sanakenno/shared`, `@sanakenno/server`, `@sanakenno/web`)

- **Anonymous Telemetry Session ID (`packages/web/src/features/gameplay/storage.ts`, `gameplay-effects.ts`):**
  - Add `getOrCreateTelemetrySessionId(): string` persisted under `sanakenno_telemetry_session_id` in `localStorage` (32 lowercase hex chars generated via `crypto.getRandomValues`, with fallback for non-browser tests).
  - Include `session_id: getOrCreateTelemetrySessionId()` in `postAchievement(...)` inside `gameplay-effects.ts`, restoring Admin Stats `Pelaajat` (`mode === 'users'`) DAU/unique-player analytics.
- **Client-Driven Active `elapsed_ms` (`packages/shared/src/schemas/player-sync.ts`, `packages/server/src/features/player-sync/player-sync.queries.ts`, `packages/web/src/features/gameplay/gameplay-effects.ts`, `packages/web/src/features/player-sync/sync-reconcile.ts`):**
  - Add optional `elapsed_ms: z.number().int().nonnegative().optional()` to `SyncProgressPayloadSchema`.
  - Pass computed active `elapsed_ms` in `gameplay-effects.ts` (`syncProgressDebounced` payloads) and in `sync-reconcile.ts` (`pushLocalDataAheadOfServer`, using `localRecord?.elapsed_ms`).
  - In `upsertCanonicalPuzzleProgress()` (`player-sync.queries.ts`):
    - When `typeof payload.elapsed_ms === 'number'`, set `elapsedMs = Math.max(existing?.elapsed_ms ?? 0, payload.elapsed_ms)`.
    - When `payload.elapsed_ms === undefined` and `existing` already exists, preserve `existing.elapsed_ms` (never recomputing wall-clock `Date.now() - mergedState.started_at` on older synced puzzles).
    - Only compute `Math.max(0, Date.now() - mergedState.started_at - mergedState.total_paused_ms)` as a fallback when creating a brand-new row without `payload.elapsed_ms`.

### 3.4 Keep `combinations.in_rotation` Synchronized (`packages/server/src/features/admin-puzzles/`)

- Extract a small helper `syncCombinationRotationFlag(db, lettersKey)` (in `admin-puzzles.queries.ts` or a sibling `combination-rotation.queries.ts` to keep files <500 lines):
  - Called inside `insertOrUpdatePuzzle` (sets `in_rotation = 1` for the new/updated puzzle's normalized `letters_key`, and if replacing a slot whose previous `letters_key` changed, recalculates the old key's flag) and inside `softDeletePuzzle` (sets `in_rotation = 0` only when no other active puzzle shares that `letters_key`).

### 3.5 Turso-Safe Migration `0011` & Opt-In Deduplication CLI (`packages/server/src/db/`, `scripts/`)

- **Migration `0011-turso-hygiene-and-data-repair` (`packages/server/src/db/async-migrations.ts`):**
  - **`up(trx)` (fast atomic cleanup):**
    1. `DROP TABLE IF EXISTS _litestream_lock` and `DROP TABLE IF EXISTS _litestream_seq`.
    2. `DELETE FROM config WHERE key = 'puzzle_cache_generation'`.
    3. Delete expired `player_sessions` (`julianday(expires_at) <= julianday(nowIso)`) and expired `player_transfer_tickets` (`expires_at <= nowIso`).
    4. Delete stale empty orphan `players` (`preferences IS NULL`, no `player_puzzle_states`, and no remaining `player_sessions`).
  - **`postUp(db)` (lock-free Turso-safe backfills via `runSingleWriteWithRetry` in chunks of 10):**
    1. **Sync `combinations.in_rotation`:** Query active `puzzles.letters`, compute the set of normalized 7-char `letters_key`s, set `in_rotation = 1` for active keys currently `0`, and set `in_rotation = 0` for any `in_rotation = 1` rows no longer active.
    2. **Repair `player_puzzle_states.is_daily` & `played_at_date`:** Query rows where `is_daily = 0 AND date IS NOT NULL AND started_at > 0 AND found_words != '[]'`. For each row where `getHelsinkiDateString(new Date(started_at)) === date`, update `is_daily = 1` and normalize `played_at_date = date` (fixing both cloned re-uploads and the historical v1.0 UTC-midnight bug).
- **Standalone Deduplication CLI (`scripts/dedup-cloned-players.ts`):**
  - Connects to local SQLite (`SQLITE_DB_PATH` / `sanakenno.db`) or Turso (`TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`) using the existing `@sanakenno/server` dialect.
  - Clusters `player_id`s strictly by exact 13-digit millisecond `(puzzle_number, started_at)` matches (zero word-set heuristic merges).
  - **Dry-run by default:** prints cluster chains, canonical surviving `player_id` (most recent active session / highest puzzle count), duplicate row counts, and sessions to repoint.
  - With `--apply`: merges puzzle states monotonically into the canonical `player_id`, repoints any live `player_sessions` to the canonical `player_id`, and deletes the obsolete duplicate `players` rows inside per-cluster `BEGIN IMMEDIATE` transactions.

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [ ] **Session Continuity & Lazy Init (`tests/integration/player-sync.test.ts`, `tests/unit/player-sync-store.test.ts`):**
  - Verify `GET /api/player/me` extends `player_sessions.expires_at` when `<45d` remain and leaves it untouched when `>=45d` remain.
  - Verify `useAuthStore.initialize()` does **not** call `POST /api/player/auth/init` on an empty fresh browser, lazily initializes once (deduplicated under concurrent calls) on first word/hint/preference/sync action, reads legacy unquoted tokens via `loadStoredToken()`, and recovers an expired session via `storedPlayerKey` (`/auth/transfer/use`) without creating a new `player_id`.
- [ ] **Telemetry & `elapsed_ms` Regression (`tests/unit/gameplay-store.test.ts`, `tests/integration/player-sync-hardening.test.ts`, `tests/integration/telemetry.test.ts`):**
  - Verify `postAchievement` includes a persistent 32-hex `session_id` and that Admin Analytics `mode=users` counts those events accurately.
  - Verify `POST /api/player/sync/progress` uses client `elapsed_ms` monotonically and re-syncing an old puzzle (with `started_at` days earlier) never inflates `elapsed_ms` to wall-clock age.
- [ ] **Rotation Sync & Migration `0011` (`tests/integration/db-migrations.test.ts`, `tests/integration/admin-puzzles.test.ts`):**
  - Verify creating, updating (changing letters), and soft-deleting a puzzle keeps `combinations.in_rotation` accurate (including when two active slots share a 7-letter set).
  - Verify migration `0011` drops `_litestream_*`, removes `puzzle_cache_generation`, prunes expired sessions/tickets and empty orphan players (preserving active/non-empty players), syncs stale `combinations.in_rotation`, and repairs `is_daily = 1` where Helsinki `started_at` matches `date` without modifying true archive plays.
  - Verify `scripts/dedup-cloned-players.ts` dry-run and `--apply` mode on an in-memory/temp SQLite fixture with cloned exact-ms chains and active sessions.

### Mechanical Gate

- [ ] **Mechanical Gate:** `pnpm run check:agent` passes 100%.
- [ ] **Docs:** Update `PROJECT_MAP.md` with migration `0011`, sliding session renewal, lazy player init, and telemetry session ID.
