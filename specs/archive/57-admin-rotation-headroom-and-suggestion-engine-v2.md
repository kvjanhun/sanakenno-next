# Spec 57: Admin Rotation Headroom Alerts, Whole-Set Rejections & Balanced Suggestion Scoring

Status: shipped
Branch: spec/57-admin-rotation-headroom-and-suggestion-engine-v2

## 1. Objective

Prevent surprise puzzle-cycle wrap-arounds (currently only 30 days remaining until `2027-01-19`), eliminate the 35% repeated admin suggestion rejections caused by center-only rejection keys (`ehimnov` rejected 5×), and counter the 2.6× `ö`/`d`/`y` letter-frequency skew in the active puzzle rotation—all with zero database schema migrations and zero extra Turso round-trips.

## 2. Invariants & Non-Goals

- **Preserved Invariants:**
  - **Zero Schema Migration on Turso:** Whole-set rejections reuse `suggestion_rejections(letters_key, center)` with sentinel `center = '*'` (`UNIQUE(letters_key, center)` already supports it cleanly on both SQLite and Turso).
  - **Single-Wave Suggestion Latency:** `GET /api/admin/suggestion` remains a **single parallel `Promise.all()` DB wave** (Spec 51) and stays fast (<50 ms warm on Cloud Run) by computing global letter balance from `allPuzzles` (already loaded in that wave!).
  - **Backwards-Compatible Rejections:** Existing single-center rows (`ehimnov:e`) continue to work identically, can be restored individually, and now also apply a sibling-center penalty to other centers of `ehimnov`.
  - **Deterministic Scoring & Exported API Parity:** `recentPenalty()` and `recentPenaltyFromStats()` retain their existing signatures and behavior; new global-balance and sibling-rejection penalties are additive pure functions in `suggestion-scorer.ts`.
  - **File-Size Cap:** Keep all server and admin files strictly under 500 lines (`suggestion-scorer.ts` is 287 lines, `suggestion-engine.ts` is 241 lines, `SuggestionPanel.tsx` is 263 lines).
- **Explicit Non-Goals:**
  - Automatically inserting puzzles into rotation without human admin review.
  - Re-grading or modifying existing `assets/pangram-quality.json`.
  - Changing the daily rotation schedule math (`computePuzzleSlotForDate`).

## 3. Contract & Architecture

### 3.1 Whole 7-Letter-Set Rejections & Sibling-Center Penalty (`@sanakenno/shared`, `@sanakenno/server`, `@sanakenno/admin`)

- **Shared Schema (`packages/shared/src/schemas/admin.ts`):**
  - Update `AdminSuggestionRejectionPayloadSchema` to accept either a single Finnish letter (`/^[a-zåäö]$/i`) OR `'*'` (meaning all centers for that `letters_key`), or an optional `reject_all_centers?: boolean` flag mapped to `center = '*'` server-side.
- **Suggestion Scorer (`packages/server/src/features/admin-suggestions/suggestion-scorer.ts`):**
  - Export `SIBLING_CENTER_REJECTION_PENALTY = 45`.
  - Add `buildGlobalLetterBalanceStats(allActivePuzzles, combinationBaseline?)` and `globalLetterBalancePenalty(letters, center, stats)`:
    - Computes each letter's and center letter's share across all active puzzles (`allPuzzles.filter(p => p.is_active === 1)`), comparing against natural Finnish target shares (`ö`, `d`, `y`, `g`, `b`, `j` vs `a`, `i`, `k`, `s`, `t`, `e`, `n`).
    - Applies a gentle bounded penalty (up to `+30` penalty points) for heavily over-represented letters/centers (e.g., `>1.4×` expected share, such as `ö` at `2.6×` and `d` at `1.87×`) and a small bonus (up to `-15` penalty / `+15` score) for under-represented letters/centers (`a`, `i`, `k`, `s`), improving variety without forcing out-of-band word counts.
  - Add `siblingRejectionPenalty(lettersKey: string, rejectedLetterKeys: ReadonlySet<string>): number` returning `45` when another center of the same `lettersKey` was previously rejected.
- **Suggestion Engine (`packages/server/src/features/admin-suggestions/suggestion-engine.ts`):**
  - Parse `declined` keys to build:
    - `rejectedWholeSets: Set<string>` (entries ending in `:*`), skipping **all** centers of any `lettersKey` in `rejectedWholeSets`.
    - `rejectedSiblingKeys: Set<string>` (all `lettersKey` prefixes present in `declined`), applying `-siblingRejectionPenalty(...)` to other centers of partially rejected sets.
  - Compute `globalBalanceStats` from `activePuzzles` (already loaded in the single parallel wave—**zero extra Turso queries!**) and subtract `globalLetterBalancePenalty(letters, variation.center, globalBalanceStats)` from each candidate's preliminary score.
  - Append a concise Finnish reason in `candidateReasons()` when global balance actively boosts an under-represented letter/center (`tasapainottaa harvinaisten kirjainten jakaumaa`).
- **Admin Suggestions Route (`packages/server/src/features/admin-suggestions/admin-suggestions.routes.ts`):**
  - Accept `center: '*'` (or `reject_all_centers: true` → `center = '*'`) in `POST /api/admin/suggestion-rejections` and log `suggestion_reject` as `${lettersKey}:*`.

### 3.2 Admin Rotation Headroom Alerts & Rapid Queue Workflow (`@sanakenno/admin`)

- **Rotation Headroom Banner (`packages/admin/src/AdminLayout.tsx`, `Schedule.tsx`):**
  - Query existing `GET /api/health` (using React Query, `staleTime: 60_000`) inside `AdminLayout` to obtain `days_remaining` and `total_puzzles`.
  - Compute the wrap-around date (`todayHelsinki + days_remaining` days) and render a compact status badge in the admin header (`X pv kierrossa`), escalating to a prominent alert banner when `days_remaining <= 45` (warning) or `<= 14` (error/urgent) with a 1-click button switching to the `Puzzlet` tab (`Peliavustaja`) to add fresh puzzles.
  - Invalidate `['health']` whenever a puzzle is added or soft-deleted in `PuzzleEditor` / `SuggestionPanel` so `days_remaining` updates live.
- **Dual Reject Actions & Rapid `"Lisää ja ehdota seuraava"` (`packages/admin/src/SuggestionPanel.tsx`, `SuggestionRejections.tsx`):**
  - In `SuggestionPanel.tsx`:
    - Add a **"Lisää ja seuraava"** button (adds the suggested puzzle and immediately fetches the next suggestion in one click so extending headroom by 30+ days is effortless).
    - Offer both **"Hylkää keskuskirjain"** (`center`) and **"Hylkää koko yhdistelmä"** (`center: '*'`), clearly labeled.
  - In `SuggestionRejections.tsx`:
    - Render a `"Kaikki"` badge instead of a single `LetterTile` when `r.center === '*'`, with the same 1-click `"Palauta jonoon"` restore button.

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [ ] **Scorer & Engine (`tests/unit/suggestion-scorer.test.ts`, `tests/integration/admin-suggestions.test.ts`):**
  - Verify `center = '*'` in `suggestion_rejections` excludes all 7 centers of `letters_key` from `GET /api/admin/suggestion`, while a single-center rejection (`ehimnov:e`) excludes `e` and penalizes sibling centers (`ehimnov:h`) by `-45`.
  - Verify `globalLetterBalancePenalty` penalizes over-represented letters/centers (`ö`/`d`) and favors under-represented ones (`a`/`s`/`k`) when candidate quality and band match.
  - Verify `POST /api/admin/suggestion-rejections` accepts `center: '*'` (and rejects malformed multi-char centers), persists `letters_key + '*'`, and restores cleanly via `DELETE /api/admin/suggestion-rejections/:id`.
- [ ] **Admin UI (`tests/unit/admin-components.test.tsx`):**
  - Verify `AdminLayout` displays the rotation headroom warning banner when `GET /api/health` reports `days_remaining <= 45`, and omits the warning banner when `days_remaining > 45`.
  - Verify `SuggestionPanel` supports `"Hylkää koko yhdistelmä"` (`center: '*'`) and `"Lisää ja seuraava"`, and `SuggestionRejections` renders `"Kaikki"` for wildcard rejections.

### Visual & Mechanical Gate

- [ ] **Visual Inspection:** Inspect affected `#/admin` header banner and `SuggestionPanel` controls for contrast tokens and responsive mobile/desktop layout.
- [ ] **Mechanical Gate:** `pnpm run check:agent` passes 100%.
- [ ] **Docs:** Update `PROJECT_MAP.md` with whole-set rejections (`center = '*'`), global letter-balance scoring, and admin rotation headroom alerts.
