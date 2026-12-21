# Spec 60: Hint Discovery Nudge Auto-Dismiss, Daily Cap & Player-Synced Opt-Out

Status: shipped
Branch: spec/60-hint-nudge-cooldown-and-opt-out

## 1. Objective

Prevent the 3-failed-guess hint discovery pop-up (`hint-nudge-bubble`) from nagging returning and PWA players by auto-dismissing it after 8 seconds, persisting a max-once-per-day (`Europe/Helsinki`) cooldown across PWA restarts and puzzle switches, and adding a `"Selvä, älä näytä uudelleen."` opt-out checkbox synced to the player's `player_id` via `players.preferences`.

## 2. Invariants & Non-Goals

- **Preserved Invariants:**
  - **Existing Trigger Conditions Preserved:** The nudge still requires 3 consecutive failed dictionary guesses in the current puzzle, hints deck collapsed (`hintsHidden`), at least 1 found word (`foundWords.size >= 1`), zero hints unlocked, and score strictly below 40% (`score * 100 < 40 * max_score`).
  - **Timezone Alignment:** Daily cooldown strictly uses `getHelsinkiDateString()` (`Europe/Helsinki`), matching daily puzzle rotation and streak boundaries.
  - **Zero DB Migrations & Zero Extra Impression Writes:** Reuse the existing `players.preferences` JSON column for `hintNudgeDismissed`. Daily cooldown stays local in `localStorage` so showing the nudge never generates extra Turso writes; only checking the permanent opt-out syncs to the server.
  - **Monotonic Cross-Device Opt-Out:** Once `hintNudgeDismissed: true` is recorded for a `player_id`, a theme/palette update from another device (or an older cached PWA tab) must never overwrite it back to `false`/`undefined`.
  - **Layout & Design Token Guardrails:** Keep the bubble strictly inside the reserved `136px` space beneath the collapsed `HintPanels` toolbar (`DECK_HEIGHT = 172px`) so `WordInput` and `Honeycomb` never shift or overlap. Use `var(--color-*)` CSS custom properties only (no hardcoded hex colours in `.tsx`), Finnish UI copy, English code/tests, and <500 lines per file (`useAuthStore.ts` is currently 487 lines).
- **Explicit Non-Goals:**
  - Adding a "Re-enable hint suggestions" toggle in `SettingsModal`.
  - Syncing the daily cooldown date (`sanakenno_hint_nudge_last_shown_date`) to the server.
  - Changing telemetry `session_id` (`sanakenno_telemetry_session_id`) or player auth session persistence (both already persist in `localStorage` across PWA restarts).
  - Modifying the hint deck unlock mechanics or inflection rejection copy.

## 3. Contract & Architecture

### 3.1 Shared Types & Schema (`@sanakenno/shared`)

- **`packages/shared/src/auth-types.ts`:**
  - Extend `PlayerPreferences` with optional `hintNudgeDismissed?: boolean`.
- **`packages/shared/src/schemas/domain.ts`:**
  - Extend `PlayerPreferencesSchema` with `hintNudgeDismissed: z.boolean().optional().catch(undefined)` (automatically picked up by `SyncPreferencesPayloadSchema` and `SyncPayloadSchema`).

### 3.2 Server Monotonic Preference Merge (`@sanakenno/server`)

- **`packages/server/src/features/player-sync/player-sync.queries.ts`:**
  - Update `upsertPlayerPreferences(db, playerId, incoming)` so `hintNudgeDismissed` merges monotonically:
    - Compute `mergedDismissed = Boolean(existing?.hintNudgeDismissed) || Boolean(incoming.hintNudgeDismissed)`.
    - If `existing` has a newer `updated_at` than `incoming`, keep `existing`'s theme fields; if `mergedDismissed && !existing.hintNudgeDismissed`, persist `{ ...existing, hintNudgeDismissed: true }` and return `{ status: 'synced', preferences: merged }` instead of dropping the opt-out.
    - Otherwise persist `{ ...incoming, ...(mergedDismissed ? { hintNudgeDismissed: true } : {}) }` so stale or pre-Spec-60 clients updating theme/palette never clear `hintNudgeDismissed: true`.
  - Existing routes (`GET /api/player/sync`, `POST /api/player/sync/preferences`, `POST /api/player/auth/transfer/use`) require no route signature changes because `fetchPlayerData` and `upsertPlayerPreferences` already serve and update `players.preferences`.

### 3.3 Client Persistence, Auto-Dismiss & Sync Reconciliation (`@sanakenno/web`)

- **Storage Keys (`packages/web/src/features/gameplay/storage.ts`):**
  - Export `HINT_NUDGE_DISMISSED_KEY = 'sanakenno_hint_nudge_dismissed'` and `HINT_NUDGE_LAST_SHOWN_DATE_KEY = 'sanakenno_hint_nudge_last_shown_date'`.
- **UI Store (`packages/web/src/features/gameplay/useUiStore.ts`):**
  - Export `HINT_NUDGE_AUTO_DISMISS_MS = 8000` and manage a module-level `hintNudgeTimer` (cleared on any dismiss, hint-deck open, accepted word, puzzle switch, `resetUi`, or re-show).
  - Replace transient `hintNudgeShown` with persisted-backed `hintNudgeDismissed: boolean` and `hintNudgeLastShownDate: string | null` (hydrated from `localStorage`, with in-memory fallback if storage is unavailable/full).
  - Add `canShowHintNudge(todayHelsinki: string): boolean` checking both in-memory state and `localStorage` so neither dismissed players nor players who already saw the nudge today (even in another tab or prior PWA launch) see it again.
  - Update `showHintNudge(options?: { recordDate?: string }): void` to show the bubble, start the 8-second auto-dismiss timer, and persist `recordDate` to `HINT_NUDGE_LAST_SHOWN_DATE_KEY` only when supplied (keeping `window.sanakennoShowHintNudge()` a pure preview helper for screenshots).
  - Add `dismissHintNudgeForever(): void` to clear the timer, persist `HINT_NUDGE_DISMISSED_KEY = true` and `PREFERENCES_UPDATED_AT_KEY = new Date().toISOString()`, set `hintNudgeDismissed: true, hintNudgeVisible: false`, and call `notifyPreferenceChanged()` (pushing to `POST /api/player/sync/preferences` tied to `player_id`).
  - Add `setHintNudgeDismissedLocal(dismissed: boolean): void` for non-echoing server hydration (also hiding any visible bubble when `dismissed` becomes `true`).
  - Keep `resetGuessNudge()` resetting `consecutiveFailedGuesses` and hiding any visible bubble on puzzle switch **without** clearing `hintNudgeLastShownDate` or `hintNudgeDismissed`.
  - Have `resetUi()` clear `hintNudgeTimer` and re-hydrate `hintNudgeDismissed` and `hintNudgeLastShownDate` from `localStorage`.
- **Gameplay Trigger (`packages/web/src/features/gameplay/useGameStore.ts`):**
  - In `submitWord()`, gate the nudge on `ui.canShowHintNudge(todayHelsinki)` (alongside the existing 5 conditions) and trigger `ui.showHintNudge({ recordDate: todayHelsinki })`.
- **Sync Reconciliation & Device Reset (`packages/web/src/features/player-sync/`):**
  - `sync-reconcile.ts`:
    - Include `...(hintNudgeDismissed ? { hintNudgeDismissed: true } : {})` in `buildLocalPreferences()`.
    - In `applyServerPreferences(server, syncPush)`, apply `server.hintNudgeDismissed === true` locally via `setHintNudgeDismissedLocal(true)` regardless of `updated_at` ordering, and trigger `syncPush()` whenever local `hintNudgeDismissed` is `true` while server lacks it.
    - Export `clearLocalHintNudgeState()` to remove both nudge storage keys and reset in-memory store flags.
  - `player-init.ts`:
    - When `createOrGetPlayerIdentity` mints a new identity for a previously offline player who already has pending local preferences (`Date.parse(localTs) > 0` or `hintNudgeDismissed`), invoke `onPushPreferences()` after saving the token.
  - `useAuthStore.ts`:
    - Call `clearLocalHintNudgeState()` inside `logout({ clearLocalProgress: true })` (keeping `useAuthStore.ts` <500 lines), leaving opt-out/cooldown intact when unlinking without clearing local progress.

### 3.4 Hint Nudge Bubble UI (`packages/web/src/features/gameplay/HintPanels.tsx`)

- Keep `hint-nudge-bubble` positioned beneath `"Näytä avut"` inside the fixed-height collapsed `hint-deck`, widening `max-w-[280px]` to `max-w-[316px]` so the compact footer row fits neatly on 390px mobile without exceeding the `136px` vertical budget.
- Layout inside `hint-nudge-bubble`:
  - Top row: `BulbIcon` + `"Jumissa?"` / `"Kokeile Avut-valikkoa — saat vihjeitä sanoihin."` + top-right `"Sulje vinkki"` (`×`) button.
  - Bottom action row (`flex flex-wrap items-center justify-between gap-2`):
    - `"Avaa avut"` primary button (`onClick={() => setHidden(false)}`) — opens hints deck without unlocking hints or setting permanent opt-out.
    - Native `<label>` wrapping `<input type="checkbox" data-testid="hint-nudge-opt-out" />` (styled with `accentColor: 'var(--color-accent)'`, text `var(--color-text-secondary)`, `min-h-[28px]` tap target) reading `"Selvä, älä näytä uudelleen."`. Checking it immediately calls `dismissHintNudgeForever()`.

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [x] **Integration (`tests/integration/hint-nudge-preferences.test.ts`):** Using real Hono + Zod + in-memory Kysely SQLite, verify `POST /api/player/sync/preferences` persists `hintNudgeDismissed: true` per `player_id`, returns it via `GET /api/player/sync` and `POST /api/player/auth/transfer/use`, and merges monotonically (newer theme update omitting `hintNudgeDismissed` preserves `true`; older-timestamp `hintNudgeDismissed: true` still flips the flag without reverting a newer theme).
- [x] **UI & Gameplay Flow (`tests/unit/gameplay-guidance.test.tsx`):**
  - Verify 8-second auto-dismiss (`7999ms` still visible, `8000ms` hidden) and timer cancellation on manual close, `"Avaa avut"`, or valid word acceptance.
  - Verify daily cooldown persists across simulated PWA reopen (`useGameStore.getState().reset()` with `localStorage` intact) and puzzle switches on the same `Europe/Helsinki` day, then becomes eligible again on the next Helsinki day when not permanently opted out.
  - Verify checking `"Selvä, älä näytä uudelleen."` persists `sanakenno_hint_nudge_dismissed`, updates `sanakenno_preferences_updated_at`, invokes `syncPreferences`, dismisses the bubble immediately, and suppresses future days even after reload.
  - Verify `applyServerPreferences` monotonic merge in both directions and `logout({ clearLocalProgress: true })` vs `logout()` cleanup behavior.

### Visual & Mechanical Gate

- [x] **Visual Inspection (`pnpm run screenshot hint-nudge`):** Inspect desktop (1280px) and mobile (390px, dark & light) screenshots of `hint-nudge` confirming `"Selvä, älä näytä uudelleen."` sits cleanly beside `"Avaa avut"` inside the collapsed deck area with zero overlap against `WordInput`.
- [x] **Mechanical Gate:** `pnpm run check:agent` passes 100%.
- [x] **Docs:** Update `PROJECT_MAP.md` gameplay and player-sync descriptions for the 8-second auto-dismiss, daily cooldown, and synced hint-nudge opt-out.
