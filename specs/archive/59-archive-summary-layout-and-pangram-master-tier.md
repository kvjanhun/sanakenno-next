# Spec 59: Two-Row Archive Progress Summary & Pangram Master Tier (777)

Status: shipped
Branch: spec/59-archive-summary-layout-and-pangram-master-tier

## 1. Objective

Prevent the Archive modal's `"täyttä kennoa"` progress text from truncating beside the `"Seuraava pelaamaton"` button by moving it onto its own second row, and restore the `pangrams` (`Taitava #7`) Mestari achievement tier target from `377` back to `777`.

## 2. Invariants & Non-Goals

- **Preserved Invariants:**
  - **Design Tokens & File Size:** Use `var(--color-*)` tokens only (no hardcoded hex colours in `.tsx` files); all touched files stay strictly under the 500-line ceiling.
  - **Finnish Pluralization & Layout Parity:** Keep singular (`1 täysi kenno`) and plural (`0 täyttä kennoa`, `2 täyttä kennoa`) Finnish grammar intact across both dark and light themes on mobile (390px) and desktop (1280px).
  - **Achievement Catalog Stability:** Keep all 6 achievement categories with 5 strictly increasing tiers each (`Pronssi`, `Hopea`, `Kulta`, `Timantti`, `Mestari`), keeping `pangrams` tiers 1–4 at `[7, 17, 47, 117]` and restoring only tier 5 to `777`.
- **Explicit Non-Goals:**
  - Changing any other achievement tier targets (`streak`, `total_words`, `long_word`, `full_board`, `unassisted_master`).
  - Modifying `ArchiveCalendar`, `ArchiveDayPanel`, or server archive endpoints.
  - Editing historical archived specs in `specs/archive/` (newer specs and `main` supersede archived specs).

## 3. Contract & Architecture

- **Shared Domain (`@sanakenno/shared`):**
  - `packages/shared/src/achievements.ts`: Update `ACHIEVEMENT_DEFINITIONS` entry `id: 'pangrams'` (`Taitava #7`) from `makeTiers([7, 17, 47, 117, 377])` to `makeTiers([7, 17, 47, 117, 777])`.
- **Web Frontend (`@sanakenno/web`):**
  - `packages/web/src/features/modals/ArchiveModal.tsx`: Replace the single truncated inline `<span>` in the `archiveProgress` header with a stacked two-row flex column (`flex flex-col leading-tight min-w-0 tabular-nums`) next to the `"Seuraava pelaamaton"` button:
    - Row 1 (`var(--color-text-secondary)`): `Pelattu {playedCount} / {totalCount}`
    - Row 2 (`var(--color-text-tertiary)`): `{fullBoardCount} {fullBoardCount === 1 ? 'täysi kenno' : 'täyttä kennoa'}`

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [x] **Unit / Domain (`tests/unit/achievements.test.ts`):** Verify `pangrams` evaluates tiers at `7, 17, 47, 117, 777`, including the exact boundary `776` (tier 4) vs `777` (tier 5).
- [x] **UI Interaction (`tests/unit/archive-modals.test.tsx`):** Verify `ArchiveModal` renders `Pelattu X / Y` and `1 täysi kenno` / `0 täyttä kennoa` as distinct text rows alongside the `"Seuraava pelaamaton"` flow.

### Visual & Mechanical Gate

- [x] **Visual Inspection (`pnpm run screenshot archive stats-achievements`):** Verified desktop (1280px) and mobile (390px, dark & light) screenshots of `ArchiveModal` (two-row progress header) and `StatsModal` (`Taitava #7` showing `777` Mestari tier).
- [x] **Mechanical Gate:** `pnpm run check:agent` passes 100%.
