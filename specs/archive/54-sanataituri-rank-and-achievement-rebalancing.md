# Spec 54: Intermediate Rank (`Sanataituri` 55%) & Achievement Tier Rebalancing

Status: shipped
Branch: spec/54-sanataituri-rank-and-achievement-rebalancing

## 1. Objective

Break up the 30-percentage-point progression desert between `Sanavalmis` (40%) and `Ällistyttävä` (70%)—where 34.9% of all played puzzles currently stall—by adding an intermediate rank **`Sanataituri` at 55%**, and rebalance the three empirically miscalibrated long-term achievement categories (`unassisted_master`, `pangrams`, `long_word`) based on 10 months of live Turso player data.

## 2. Invariants & Non-Goals

- **Preserved Invariants:**
  - **Rank Ordering & Threshold Math:** `RANKS` remains descending by `pct`, `RANK_NAMES` remains ascending, and point thresholds use `Math.ceil((pct * maxScore) / 100)`.
  - **No-Hint Milestones Unchanged:** `NO_HINT_MILESTONES` stays strictly at `25%` (`Omin avuin`), `50%` (`Avuitta taitava`), and `70%` (`Ällistyttävä ilman apuja`).
  - **Celebration & Telemetry Semantics:** Only `Ällistyttävä` (70%) and `Täysi kenno` (100%) trigger full-screen celebrations; reaching `Sanataituri` (55%) records a normal rank transition via `POST /api/achievement` and updates the rank pill with pulse animation.
  - **Turso Backwards Compatibility:** Existing `achievements` rows and `frozen_stats_json` records in Turso remain valid with zero schema migration; `rankIndex()` handles all 8 rank names monotonically (`Sanavalmis` < `Sanataituri` < `Ällistyttävä`).
  - **Design Tokens & File Size:** No hardcoded hex colors in `.tsx` files; all files remain under 500 lines (`StatsModal.tsx` is 468 lines—avoid bloating it).
- **Explicit Non-Goals:**
  - Changing the `total_words` (`[100, 500, 1000, 2500, 5000]`), `full_board` (`[2, 5, 10, 20, 50]`), or `streak` (`[7, 30, 60, 120, 365]`) achievement tier targets.
  - Backfilling historical `achievements` table rows in Turso with synthetic `Sanataituri` events.

## 3. Contract & Architecture

### 3.1 Shared Scoring & Achievements (`@sanakenno/shared`)

- **`packages/shared/src/scoring.ts`:**
  - Insert `'Sanataituri'` into `RANK_NAMES` between `'Sanavalmis'` and `'Ällistyttävä'` (8 ranks total):
    `['Etsi sanoja!', 'Hyvä alku', 'Nyt mennään!', 'Onnistuja', 'Sanavalmis', 'Sanataituri', 'Ällistyttävä', 'Täysi kenno']`.
  - Insert `{ pct: 55, name: 'Sanataituri' }` into `RANKS` between `{ pct: 70, name: 'Ällistyttävä' }` and `{ pct: 40, name: 'Sanavalmis' }`.
  - `AchievementPayloadSchema` (`z.enum(RANK_NAMES)`), `rankForScore()`, `rankThresholds()`, `progressToNextRank()`, `rankIndex()`, and `admin-analytics.queries.ts` automatically adopt the 8th rank.
- **`packages/shared/src/achievements.ts`:**
  - Rebalance the three miscalibrated tier ladders in `ACHIEVEMENT_DEFINITIONS` based on deduplicated production player curves:
    - `unassisted_master` (`Omin siivin`): `[1, 3, 8, 15, 25]` → **`[1, 5, 15, 35, 75]`** *(previously cleared by 7 players with top player at 78)*.
    - `pangrams` (`Taitava #7`): `[7, 17, 77, 177, 777]` → **`[7, 17, 47, 117, 377]`** *(preserves `#7` theme while making Timantti/Mestari attainable within ~6–12 months)*.
    - `long_word` (`Sanahirviö`): `[5, 20, 50, 100, 500]` → **`[5, 20, 50, 125, 300]`** *(smooths the steep `100 → 500` jump)*.

### 3.2 Frontend & Admin UI Adjustments (`@sanakenno/web`, `@sanakenno/admin`)

- **`packages/web/src/features/gameplay/RankProgress.tsx`:**
  - Automatically renders the new 55% notch (`data-testid="rank-notch-55"`, `data-rank="Sanataituri"`) and threshold row from `RANKS`. Verify notch visibility and dropdown spacing across mobile (390px) and desktop (1280px).
- **`packages/web/src/features/modals/StatsModal.tsx`:**
  - Automatically renders all 8 rank distribution bars from `RANKS`. Verify vertical rhythm fits cleanly on mobile without awkward clipping.
- **`packages/admin/src/Stats.tsx`:**
  - Update the summary grid from `lg:grid-cols-7` to `lg:grid-cols-4` (clean 2×4 grid for 8 rank cards on desktop) so cards remain readable without horizontal cramping.

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [ ] **Shared Domain (`tests/unit/shared-domain.test.ts`, `tests/unit/achievements.test.ts`):**
  - Verify `rankForScore`, `rankThresholds`, `progressToNextRank`, and `rankIndex` across exact 40%, 54%, 55%, 69%, and 70% boundaries (confirming `'Sanataituri'` at 55% and monotonic ordering with `'Sanavalmis'` and `'Ällistyttävä'`).
  - Verify rebalanced tier evaluations for `unassisted_master`, `pangrams`, and `long_word`.
- [ ] **UI & Integration (`tests/unit/RankProgress.test.tsx`, `tests/integration/telemetry.test.ts`, `tests/integration/admin-analytics.test.ts`):**
  - Update `RankProgress` notch assertions to verify all 6 intermediate notches (`2, 10, 20, 40, 55, 70`) including `rank-notch-55` (`Sanataituri`).
  - Verify `POST /api/achievement` accepts `rank: 'Sanataituri'` and `GET /api/admin/achievements` includes `'Sanataituri'` in `totals` and `daily[].counts`.

### Visual & Mechanical Gate

- [ ] **Visual Inspection (`pnpm run screenshot gameplay stats`):** Inspect 390px mobile and 1280px desktop screenshots of `RankProgress` (bar notch at 55% + expanded rank thresholds dropdown) and `StatsModal` (8-rank distribution + rebalanced achievements tab).
- [ ] **Mechanical Gate:** `pnpm run check:agent` passes 100%.
- [ ] **Docs:** Update `PROJECT_MAP.md` if any rank/achievement summary needs alignment.
