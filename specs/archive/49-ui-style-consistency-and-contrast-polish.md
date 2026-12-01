# Spec 49: UI Style Consistency, Hint Buttons & Contrast Polish

Status: shipped
Branch: spec/49-ui-style-consistency-and-contrast-polish
Reference (2.0): `HintParts.tsx`, `RankProgress.tsx`, `ArchiveModal.tsx`, `AnnouncementBanner.tsx`, `StatsModal.tsx`, `AchievementsList.tsx`, `SettingsModal.tsx`, `RulesModal.tsx`, `ArchiveDayPanel.tsx`, `SyncModal.tsx`, `ConnectBanner.tsx`, `ThemeSelector.tsx`, `tokens.css`

## 1. Objective

Establish a consistent concentric shape language across player buttons, badges, and cards—converting hint activation buttons and other pill action controls/structured badges to rounded rectangles—while fixing broken/low-contrast Sync and Achievement tokens and unifying keyboard focus rings.

## 2. Invariants & Non-Goals

- **Concentric Radius Ladder:**
  - `rounded-2xl` (16px): Modal `<dialog>` shells (`ModalShell`).
  - `rounded-xl` (12px): Section cards across modals (`SettingsModal`, `RulesModal`, `ArchiveDayPanel`, `SyncModal`, `StatsModal`, `AchievementsList`), `LockedHintCard`, and `AnnouncementBanner`.
  - `rounded-lg` (8px): Standard action buttons, inputs, code display boxes, nested tiles/subcards (`StatsModal` metric groups, `SettingsModal` appearance/footer controls), `ClueLockedRow`, `RankProgress` rank trigger, `LockedHintCard` `"Avaa matriisi"`, and `UpgradeButton` `"Näytä pituudet kirjaimittain →"`.
  - `rounded-md` (6px): Compact inline controls and structured badges (`ClueLockedRow` `"Avaa"`, `ArchiveModal` `"Tänään"` header button, `NextPuzzleCountdown`, `PuzzleWordsModal` counter, `AchievementsList` overall `%` & tier badges, `AnnouncementBanner` meta & tier badges, `HintParts` clue chips).
- **Intentional Pills Preserved:** Ephemeral/inline gameplay chips (`FoundWords` recent words, `MessageBar` status chips), progress bar tracks/fills, and circular indicators/pips remain `rounded-full`.
- **Card Borders Preserved by Role:** `StatsModal` and `AchievementsList` retain subtle `1px` borders (and tier-tinted borders on unlocked achievements); utility section cards (`SettingsModal`, `RulesModal`, `ArchiveDayPanel`, `SyncModal`, `HintDeck`) remain borderless `var(--color-bg-secondary)`.
- **Zero Hardcoded Hex Colours in `.tsx` & <500 Lines:** All component styling uses CSS custom properties (`var(--color-*)`) defined in `packages/web/src/styles/tokens.css`, and every `.ts`/`.tsx` file stays under 500 lines.
- **Non-Goals:**
  - Do not migrate `ConnectBanner` or `Celebration` from `div` backdrops to native `<dialog>` / `ModalShell` in this spec.
  - Do not add hover tooltips or hover states to `PaletteSwatches` or change gameplay logic, backend APIs, or DB schemas.

## 3. Contract & Architecture

- **Design Tokens & Global Focus (`packages/web/src/styles/tokens.css`):**
  - Add semantic `--color-on-error` (`#ffffff` light / `#1a1a1a` dark) for destructive red buttons and `--color-on-tier` (`#ffffff` light / `#1a1a1a` dark) for checkmarks inside colored achievement tier pips.
  - Add a unified `:is(button, a, summary, input):focus-visible` rule (`outline: 2px solid var(--color-accent); outline-offset: 2px;`) so every interactive control exposes a consistent keyboard focus ring without per-button boilerplate.
- **Hint Deck, Rank Trigger & Announcements (`packages/web/src/features/gameplay/`):**
  - `HintParts.tsx`:
    - `LockedHintCard` (`"Avaa matriisi"`): replace `rounded-full` with `rounded-lg` (`px-3.5 py-1.5 text-xs font-semibold`).
    - `UpgradeButton` (`"Näytä pituudet kirjaimittain →"`): replace `rounded-full` with `rounded-lg` (`px-3 py-1`).
    - `ClueLockedRow` (`"Avaa"`): replace `rounded-full` with `rounded-md` (`px-2.5 py-1 text-[11px] font-semibold`), concentric with its `rounded-lg` row.
  - `RankProgress.tsx`: Replace `rounded-full` on the rank dropdown trigger with `rounded-lg` and balanced horizontal padding (`px-3 py-1`).
  - `AnnouncementBanner.tsx`: Replace `rounded-full` on the gameplay `metaPill` with `rounded-md` to match the achievement `tierPill`.
- **Sync & Connect UI (`packages/web/src/features/player-sync/`):**
  - `SyncModal.tsx`:
    - Replace undefined `var(--color-bg-tertiary)` on `"Kopioi linkki"` and `"Lähetä sähköpostitse"` with styled equal-height `flex-wrap` full-width-row tiles (`flex-1 whitespace-nowrap rounded-lg border` using `var(--color-bg-primary)`, `var(--color-border)`, `var(--color-text-primary)`).
    - Standardize section cards to `rounded-xl`, and all buttons, text inputs, and the pairing code display box from `rounded` (`4px`) to `rounded-lg`.
    - Style cancel/back secondary buttons (`"Takaisin"`, `"Peruuta"`) on the `bg-primary` modal surface with `var(--color-bg-secondary)`, `1px solid var(--color-border)`, `var(--color-text-primary)`, and `rounded-lg`.
    - Replace `color: 'var(--color-bg-primary)'` with `var(--color-on-accent)` on accent CTAs (`"Lähetä linkki"`, `"Valmis"`) and `var(--color-on-error)` on `"Nollaa pelitiedot"`.
    - Remove bare `outline-none` from text inputs so the unified `:focus-visible` ring (plus accent border focus) remains visible for keyboard users.
  - `ConnectBanner.tsx`: Update buttons from `rounded` to `rounded-lg`, style `"Peruuta"` with `border: 1px solid var(--color-border)` + `var(--color-text-primary)`, and change `"Yhdistä laite"` text color from `var(--color-bg-primary)` to `var(--color-on-accent)`.
- **Modals & Theme Swatches (`packages/web/src/features/modals/` & `theme/`):**
  - `ArchiveModal.tsx`: Change the header `"Tänään"` quick-jump button from `rounded-full` to `rounded-md` (matching `NextPuzzleCountdown` and `PuzzleWordsModal`'s header badge).
  - `SettingsModal.tsx` & `ArchiveDayPanel.tsx`: Upgrade section cards from `rounded-lg` to `rounded-xl` so inner `rounded-lg` buttons/tiles sit concentrically inside them.
  - `StatsModal.tsx` & `AchievementsList.tsx`:
    - Normalize section/achievement cards from `rounded-2xl` to `rounded-xl` (keeping `1px` borders), inner metric boxes from `rounded-xl` to `rounded-lg`, and `StatsModal`'s `"Jaa tulos"` CTA from `rounded-xl` to `rounded-lg`.
    - Change `AchievementsList` hero `%` badge from `rounded-full` to `rounded-md` (matching tier badges) and switch unlocked tier pip `<CheckIcon />` color from `var(--color-on-accent)` to `var(--color-on-tier)` for crisp contrast on bright dark-mode tier colors (especially Diamond `#a5f3fc` and Gold `#facc15`).
  - `ThemeSelector.tsx`: Add an inset separator ring (`boxShadow: 'inset 0 0 0 2px var(--color-bg-primary)'`) alongside `border: '2px solid var(--color-text-primary)'` on the selected swatch in `PaletteSwatches` so selection framing stays crisp on `mono` (`Hiili`) in both dark and light modes without clashing with `:focus-visible`.
- **Architecture Guardrail (`tests/architecture.test.ts`):**
  - Add a static fitness check asserting that every `var(--color-*)` referenced across `packages/web/src/` is defined in `packages/web/src/styles/tokens.css` (preventing broken undefined tokens like `--color-bg-tertiary` from ever recurring).
- **Visual Harness (`scripts/screenshot-targets.ts`, `scripts/screenshot.ts`):**
  - Add `mobile-hints-locked` and `mobile-matrix-level1` screenshot targets to cover `"Avaa matriisi"` and `"Näytä pituudet kirjaimittain →"` directly, and prevent outgoing `pagehide` localStorage write-back + rotate anonymous auth after hint-unlocking targets so locked hint views capture cleanly.

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [x] **Architecture Guardrail (`tests/architecture.test.ts`):** Verify every `var(--color-*)` token referenced in `packages/web/src/` is declared in `packages/web/src/styles/tokens.css`.

### Visual & Mechanical Gate

- [x] **Visual Inspection (`pnpm run screenshot`):** Capture and inspect via `read_file` mobile (`390px`) and desktop (`1280px`) dark & light screenshots covering:
  - Locked hint card (`"Avaa matriisi"`), matrix level-1 upgrade button (`"Näytä pituudet kirjaimittain →"`), locked Vihjeet rows (`"Avaa"`), and `RankProgress` trigger.
  - `SyncModal` (`"Kopioi linkki"`, `"Lähetä sähköpostitse"`, code box, inputs), `ArchiveModal` (including `"Tänään"` header button), `StatsModal` (summary & achievements tabs, Diamond/Gold pip checkmarks), `SettingsModal` (including `mono` swatch selected framing), `RulesModal`, and `AnnouncementBanner`.
- [x] **Mechanical Gate:** `pnpm run check:agent` passes 100%.
