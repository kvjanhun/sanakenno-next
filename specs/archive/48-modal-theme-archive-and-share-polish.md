# Spec 48: Modal Polish, Theme Controls, Archive Word Count & Share Header

Status: shipped
Branch: spec/48-modal-theme-archive-and-share-polish
Reference (2.0): `SettingsModal.tsx`, `ThemeSelector.tsx`, `PrivacySection.tsx`, `RulesModal.tsx`, `ArchiveDayPanel.tsx`, `puzzle.queries.ts`, `share-text.ts`

## 1. Objective

Streamline `SettingsModal` appearance and footer disclosures, display the live `Seuraava kenno` countdown in both `SettingsModal` and `RulesModal`, show found-out-of-total words (`n/N sanaa`) in `ArchiveModal` day details, and simplify the share text header to `Sanakenno #N`.

## 2. Invariants & Non-Goals

- **Domain Invariants Preserved:** Puzzle `slot` (`puzzle_number`) vs `display_number` separation, `Europe/Helsinki` midnight countdowns, and precomputed `puzzles.computed_data` invariants remain intact.
- **Accessible Palette & Theme Controls:** Removing visible palette labels from UI must preserve accessible names (`aria-label` with Finnish palette names on radio/menuitemradio controls) and `:focus-visible` outlines.
- **Single-Query Archive Performance:** `GET /api/archive` must extract `word_count` directly via SQLite/libSQL `json_extract(computed_data, '$.hint_data.word_count')` (falling back to lazy write-through computation only when missing) without transferring full `computed_data` blobs over the network or adding a schema migration.
- **Zero Hardcoded Hex Colours & <500 Lines:** All styling uses CSS custom properties (`var(--color-*)`), and every file stays strictly under 500 lines.
- **Non-Goal:** No database schema migrations or changes to gameplay scoring, hints, or sync protocols.

## 3. Contract & Architecture

- **Shared Schemas / Logic (`@sanakenno/shared`):**
  - `packages/shared/src/schemas/puzzle.ts`: Add `word_count: z.number().int().nonnegative()` to `ArchiveEntrySchema`.
  - `packages/shared/src/share-text.ts`: Change the first line of `buildShareText` from `Sanakenno — Kenno #${input.displayNumber}` to `Sanakenno #${input.displayNumber}`.
- **Kysely Queries & Hono RPC Routes (`@sanakenno/server`):**
  - `packages/server/src/features/puzzle/puzzle.queries.ts`: Select `json_extract(computed_data, '$.hint_data.word_count')` (guarded by `json_valid(computed_data)`) in `getArchiveMetadata`, lazily computing and persisting `computed_data` + `max_score` when either `max_score` or `word_count` is `null`, and return `word_count` on each `ArchiveEntry`.
- **Frontend Slice (`@sanakenno/web`):**
  - `packages/web/src/features/theme/ThemeSelector.tsx`: Render `PaletteSwatches` as larger, tightly spaced rounded rectangles (`rounded-lg`, filling the 6-column container width in compact mode) with no visible palette name labels while keeping `aria-label={PALETTE_LABELS[id]}` and `:focus-visible` outlines.
  - `packages/web/src/features/modals/SettingsModal.tsx` & `PrivacySection.tsx`:
    - Remove the divider/spacer between `PaletteSwatches` (`Väriteema`) and the scheme mode buttons (`Teematila`).
    - Rename the `system` scheme option from `"Laite"` to `"Automaattinen"`, giving its button wider flex allocation (`shrink-0 whitespace-nowrap`) than `"Vaalea"` and `"Tumma"` so `"Automaattinen"` fits cleanly without truncation.
    - Consolidate `PrivacySection` (`Tietosuoja ja evästeet`), `Lisenssit`, and the external footer links (`erez.ac` with `user-round-pen` icon, `GitHub` with official GitHub mark SVG) into a single headless `var(--color-bg-secondary)` card containing peer sentence-case `var(--color-bg-primary)` action tiles (two full-width disclosure tiles that expand inline to full height so only `ModalShell` scrolls, above a 2-column external links row, with no section heading or divider spacer), using `<h3>` inside `PrivacySection` details body to preserve sequential dialog heading hierarchy under `<h2>`.
  - `packages/web/src/features/modals/NextPuzzleCountdown.tsx`, `SettingsModal.tsx`, & `RulesModal.tsx`: Extract the `Seuraava kenno: HH:MM:SS` header badge into `NextPuzzleCountdown` and render it in `ModalShell`'s `headerMeta` for both `SettingsModal` and `RulesModal`.
  - `packages/web/src/features/modals/ArchiveDayPanel.tsx` & `ArchiveCalendar.tsx`: Format played day word counts as `${status.wordsFound}/${entry.word_count} sanaa` (`n/N sanaa`) in the visible day summary, tooltip, and calendar button `aria-label`.

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [x] **Unit / Domain (`tests/unit/shared-domain.test.ts`):** Verify `buildShareText` outputs `Sanakenno #42` on the first line without `— Kenno`.
- [x] **Integration (`tests/integration/puzzle-archive.test.ts`):** Verify `GET /api/archive` returns accurate `word_count` alongside `max_score` for each entry, including lazy backfill when `computed_data` is initially `NULL` while `max_score` is present or absent.
- [x] **UI Interaction (`tests/unit/modals-theme-rollover.test.tsx`, `tests/unit/Modals.test.tsx`):** Verify `PaletteSwatches` exposes accessible radio names without rendering visible palette labels, `SettingsModal` switches system mode via `"Automaattinen"` and houses `PrivacySection` + footer links + `Lisenssit` in the same container, `RulesModal` renders the live `Seuraava kenno:` countdown in its modal header, and `ArchiveModal` displays `n/N sanaa` for played days.

### Visual & Mechanical Gate

- [x] **Visual Inspection (`pnpm run screenshot settings rules archive`):** Mobile (390px) and desktop (1280px) screenshots of `SettingsModal` (dark & light), `RulesModal` (dark & light), `ArchiveModal` (dark & light, with played state), and baseline gameplay views inspected via `read_file`.
- [x] **Mechanical Gate:** `pnpm run check:agent` passes 100%.
