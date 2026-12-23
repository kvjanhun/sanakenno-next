# Spec 69: Sync, Pairing, Monotonic Timer & PWA Continuity

Status: approved
Branch: spec/69-sync-pairing-monotonic-timer-and-pwa-continuity

## 1. Objective

Fix and simplify the entire player pairing, cross-device sync, active timer, and installed-PWA continuity subsystem in one cohesive pass: surface pairing/email failures accurately, eliminate orphan player/ticket churn, replace wall-clock timer subtraction with a monotonic `elapsedMs` counter, reconcile exact server-computed union scores reactively without DOM custom events, and add foreground/online PWA sync plus midnight date/cache integrity.

## 2. Invariants & Non-Goals

- **`localStorage` backward compatibility:** Existing keys (`sanakenno_player_stats`, `sanakenno_state_<slot>`, `revealed_<slot>`, `sanakenno_player_token`, `sanakenno_player_key`) remain intact so existing players lose zero historical stats, streaks, or revealed-puzzle frozen records.
- **Wire & DB backward compatibility:** Keep `started_at` and `total_paused_ms` columns in `player_puzzle_states` and accept them as optional wire fields for cached older PWAs during rollout; never destructively drop columns.
- **500-line file cap:** `useAuthStore.ts` (`493` LOC) and `GameplayView.tsx` (`485` LOC) are near the ceiling; extract foreground/online sync listeners into `useForegroundSync.ts` and keep helper modules focused so every `.ts`/`.tsx` file stays `< 500` lines.
- **Monotonic timer migration safety:** When reading a legacy `PersistedPuzzleState` without `elapsedMs`, initialize `elapsedMs` from `Math.max(existingStats?.elapsed_ms ?? 0, lastActiveAt ? Math.max(0, lastActiveAt - startedAt - totalPausedMs) : 0)` — never from raw `Date.now() - startedAt`.
- **Non-Goals:** No admin puzzle/freeze/suggestion changes (Spec 70), no `WordInput` changes (Spec 68), and no custom-word dictionary links (deferred to `## Future Ideas`).

## 3. Contract & Architecture

- **Shared Schemas / Logic (`@sanakenno/shared`):**
  - Update `SyncPuzzleStateSchema` & `SyncProgressPayloadSchema` (`packages/shared/src/schemas/player-sync.ts`): accept optional `elapsed_ms` (defaulting `started_at` / `total_paused_ms` cleanly), and add response schema for `POST /api/player/sync/progress` returning `{ status: 'synced', state?: SyncPuzzleState, stats_record?: StatsRecord }`.
  - Update `mergePuzzleState` (`packages/shared/src/sync-merge.ts`): merge `elapsed_ms` monotonically via `Math.max(local.elapsed_ms ?? 0, server.elapsed_ms ?? 0)` instead of wall-clock `min(started_at)` + `max(total_paused_ms)`.
- **Kysely Queries & Hono RPC Routes (`@sanakenno/server`):**
  - `packages/server/src/features/player-auth/player-auth.middleware.ts` & `player-auth.routes.ts`:
    - Split `checkEmailRateLimit` into read-only check (`isEmailRateLimited`) + explicit commit (`recordEmailRateLimit`) called **only after** `sendTransferLink` succeeds.
    - Await `sendTransferLink` in `POST /api/player/auth/transfer/create`: on delivery failure, log error and return `502` with Finnish message (`'Sähköpostin lähetys epäonnistui. Yritä hetken kuluttua uudelleen.'`) without locking out retries for 10 minutes.
  - `packages/server/src/features/player-sync/player-sync.queries.ts`, `player-sync-bulk.queries.ts`, & `player-sync.routes.ts`:
    - Filter incoming `hints_unlocked` against the allowed hint ID set (current + legacy IDs) inside `sanitizeAndMergePuzzleState`.
    - In `upsertCanonicalPuzzleProgress`, treat `elapsed_ms` as monotonic `Math.max(existing.elapsed_ms, incoming.elapsed_ms)` (never inflating via `Date.now() - started_at - total_paused_ms`), and return the authoritative merged `SyncPuzzleState` and derived `StatsRecord` from `POST /api/player/sync/progress`.
    - In `preloadBulkPuzzleMeta` (`player-sync-bulk.queries.ts`), remove `.where('is_active', '=', 1)` so soft-deleted slots retain letter metadata, and pass `extraWords` to any fallback `computePuzzle` call.
    - In `fetchPlayerData` (`player-sync.queries.ts`), select `word_count` and `pangram_count` alongside `max_score` and include `elapsed_ms` on returned `puzzle_states`.
  - `packages/server/src/features/puzzle/puzzle.routes.ts`:
    - Populate `date` in `toPuzzleResponse(data, date)` (`targetDate` on `GET /api/puzzle`, `airDateIfReached ?? undefined` on `GET /api/puzzle/:number`).
- **Frontend Slice (`@sanakenno/web`):**
  - **Monotonic `elapsedMs` timer:**
    - Rewrite `packages/web/src/features/gameplay/useGameTimer.ts` to track active visible/focused milliseconds via a single `elapsedMs` accumulator (starting a segment on visible/active, flushing delta on blur/hidden/interval, and resetting segment start on `restore(elapsedMs)` so double-pause wipeout is impossible).
    - Replace `totalPausedMs`, `lastActiveAt`, and `rebasedPausedMs` across `storage.ts`, `useGameStore.ts`, `gameplay-effects.ts`, and `sync-reconcile.ts` with `elapsedMs` (with safe one-time migration for legacy `localStorage` entries).
  - **Reactive sync & exact cross-device scores:**
    - Add `syncRevision: number` (and `bumpSyncRevision()`) to `useAuthStore` and remove all `window.dispatchEvent(new CustomEvent('sanakenno:sync-reload'))` emitters and listeners.
    - Subscribe `useGameStore` (reloading active puzzle state when `syncRevision` increments), `ArchiveModal`, `ArchiveCalendar`, and `StatsModal` to `syncRevision` (resolving live `StatsModal` refresh and eliminating both ESLint `exhaustive-deps` warnings in `ArchiveModal.tsx:65` and `ArchiveCalendar.tsx:54`).
    - Update `pushLocalDataAheadOfServer` (`sync-reconcile.ts`) to persist the authoritative `state` and `stats_record` returned by `POST /api/player/sync/progress` into local storage before bumping `syncRevision`, ensuring non-open merged puzzles immediately show exact union `score` and `best_rank`.
  - **Pairing, lazy tickets & word-#1 init de-churn:**
    - Migrate `ConnectBanner.tsx` onto `ModalShell`, inspect `useAuthStore.getState().error` after `await useTransfer(token)` (rendering error inline instead of closing silently), and drop its duplicate sync-reload dispatch.
    - In `SyncModal.tsx`, auto-request a pairing ticket on open **only** when `isLoggedIn === true`; for uninitialized guests, show an explicit `"Luo yhdistämiskoodi"` button before calling `requestTransferTicket()` so entering another device's 6-digit PIN never mints an orphan player/ticket in Turso. Drop `SyncModal`'s duplicate sync-reload dispatches.
    - In `player-init.ts` / `useAuthStore.ts`, avoid the 3-transaction churn on word #1: when `flushPendingSync` triggers lazy `ensurePlayerInitialized()`, pass pending slot numbers (or skip redundant `postPlayerTransferUse` when every local slot is already in `pendingSyncQueue`), so word #1 completes in `init` + `sync/progress` (2 requests, zero wasted `transferUseRateLimit` or token rotation) while preserving bulk upload for multi-puzzle pre-existing offline progress.
  - **Installed-PWA continuity, rollover & `SettingsModal`:**
    - Add `packages/web/src/features/player-sync/useForegroundSync.ts` (mounted in `GameplayView.tsx`): triggers a throttled (`>= 60s`) `pullAndMerge` when `document.visibilityState === 'visible'` and flushes `pendingSyncQueue` on `window` `'online'`.
    - Update `useMidnightRollover.ts` & `GameplayView.tsx` so midnight rollover always invalidates `['archive']` and `['puzzle', 'today']` in TanStack Query (even when `viewingPuzzleDate !== null`) and triggers a foreground pull, while only auto-refetching the active view when `viewingPuzzleDate === null`.
    - Update `SettingsModal.tsx`: show 3 distinct cloud states — offline (`!isOnline` → amber `'Ei yhteyttä — tallennettu tälle laitteelle'`), online guest (`isOnline && !isLoggedIn` → neutral `'Pilvitallennus valmiina'`), online active (`isOnline && isLoggedIn` → green `'Pilvitallennus aktiivinen'`) — and convert `"Lisenssit"` from `useState` button disclosure to native `<details><summary>` matching `PrivacySection.tsx`.
- **Version History (`packages/shared/src/version-history.json`):** `Player-facing (Finnish bullets):`
  - Parannettu synkronointia PWA-tilassa
  - Korjauksia laiteyhdistämiseen ja sähköpostilinkkiin
  - Korjauksia peliajan laskentaan ja pisteiden yhdistämiseen

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [ ] **Integration (`tests/integration/player-transfer-tickets.test.ts`, `tests/integration/player-sync-canonical.test.ts`, `tests/integration/puzzle-rpc.test.ts`):**
  - Resend failure in `POST /api/player/auth/transfer/create` returns `502` and does **not** consume the 10-minute email cooldown (immediate retry succeeds).
  - `POST /api/player/sync/progress` returns server-recalculated union `state` & `stats_record`, rejects unknown hint IDs via allowlist sanitization, and preserves monotonic `elapsed_ms` without wall-clock inflation.
  - `GET /api/puzzle` (with and without `?date=`) and `GET /api/puzzle/:number` return accurate `date` (`YYYY-MM-DD`).
- [ ] **Unit / Sync & Timer (`tests/unit/sync-reconcile.test.ts`, `tests/unit/player-sync-lazy-init.test.ts`, `tests/unit/player-sync-store.test.ts`, `tests/unit/gameplay-store.test.ts`, `tests/unit/archive-parity.test.tsx`):**
  - Multi-device merge across a 12-hour gap preserves monotonic `elapsedMs` (no hours inflation); legacy `localStorage` state migrates without inflation; `useGameTimer.restore()` clears pending hidden state (no double-pause to `0`).
  - Non-open puzzle word-union merge applies the returned server `stats_record` so `score` and `best_rank` upgrade immediately.
  - Word #1 lazy init performs `init` + `sync/progress` without calling `/auth/transfer/use`, while multi-puzzle pre-existing offline progress still bulk-uploads cleanly.
  - Throttled foreground `visibilitychange` triggers `pullAndMerge` once per `>= 60s`; `window` `'online'` flushes queued sync; midnight rollover invalidates `['archive']` and `['puzzle', 'today']` even while viewing an archive date.
- [ ] **UI Interaction (`tests/unit/player-sync-components.test.tsx`, `tests/unit/SettingsModal.test.tsx` or `tests/unit/modals.test.tsx`):**
  - `ConnectBanner` stays open and renders error text when `useAuthStore.useTransfer` sets store `error` without throwing (matching real store behavior, not `mockRejectedValue`), and closes on `Escape` via `ModalShell`.
  - `SyncModal` does not call `ensurePlayerInitialized()` on open for a fresh guest until `"Luo yhdistämiskoodi"` is clicked.
  - `SettingsModal` renders distinct online-guest vs offline vs synced cloud status and toggles `"Lisenssit"` via native `<details>`.

### Visual & Mechanical Gate

- [ ] **Visual Inspection (`pnpm run screenshot settings sync archive stats`):** Inspect `390px` and `1280px` screenshots confirming `SettingsModal` (3-state status + `<details>` licenses), `SyncModal` (lazy CTA for guests & paired view), `ArchiveModal`, and `StatsModal` render cleanly in light & dark themes.
- [ ] **Mechanical Gate:** `pnpm run check:agent` passes 100% with zero ESLint warnings.
