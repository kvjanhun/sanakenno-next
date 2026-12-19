# Spec 52: Word Input Cursor & Hairline Borders

Status: shipped
Branch: spec/52-word-cursor-and-hairline-borders
Reference (2.0): `packages/web/src/styles/tokens.css`, `packages/web/src/features/gameplay/WordInput.tsx`, `Honeycomb.tsx`, `GameControls.tsx`, `RankProgress.tsx`, `FoundWords.tsx`, `HintMatrixTable.tsx`, `HintParts.tsx`, `AnnouncementBanner.tsx`, `Celebration.tsx`, `ModalShell.tsx`, `ArchiveModal.tsx`, `ArchiveCalendar.tsx`, `ArchiveDayPanel.tsx`, `StatsModal.tsx`, `AchievementsList.tsx`, `achievementIcons.tsx`, `ThemeSelector.tsx`

## 1. Objective

Replace the bold grey `|` text glyph in `WordInput` with a thin accent-colored geometric cursor that fades cleanly between 100% and 0% visibility, and refine borders, dividers, and structural lines across the UI to crisp responsive hairlines (`0.5px` on HiDPI `>= 2dppx` displays, `1px` fallback on `1dppx` displays).

## 2. Invariants & Non-Goals

- **True 0–100% Cursor Blink & Reduced Motion:** The word input cursor must reach full `opacity: 0` (completely invisible, not merely dimmed) and `opacity: 1` (100% visible) on each blink cycle, with smooth fade transitions and brief holds at both extremes. Under `@media (prefers-reduced-motion: reduce)`, the cursor stays statically visible (`animation: none; opacity: 1`).
- **Idle-Only Cursor Visibility & Fixed Input Height:** Preserve existing cursor visibility semantics (shown only when `currentWord === ''` and `!allFound`), keep `WordInput`'s fixed `38px` height and long-word font scaling intact, and mark the cursor `aria-hidden="true"` so screen readers no longer announce a literal `|`.
- **HiDPI-Safe Subpixel Hairlines (Zero Disappearing Borders on 1x):** Sub-1px (`0.5px`) borders and lines are enabled via `@media (min-resolution: 2dppx)` (where `0.5px` = 1 physical device pixel on 2x displays and renders crisply on 3x mobile screens), while standard `1dppx` / `1.5dppx` screens keep `1px` so borders never disappear or round inconsistently.
- **Preserved Accessibility & Visual Semantics:**
  - Keyboard focus rings (`:focus-visible`, `outline: 2px solid var(--color-accent); outline-offset: 2px;`) remain unchanged for WCAG 2.2 AA visibility.
  - All `lucide-react` UI icon `strokeWidth` values remain unchanged.
  - All colors stay tokenized via `var(--color-*)` in `tokens.css` (zero hardcoded hex in `.tsx`); every `.ts`/`.tsx` file stays under 500 lines.
- **Non-Goals:**
  - No backend API, DB schema, or gameplay logic changes.
  - No border color palette overhaul (adjust `--color-rank-notch` opacity only if visual inspection shows `0.5px` notches lack contrast on dark/light backgrounds).

## 3. Contract & Architecture

- **Design Tokens, Tailwind Default Border & Caret Animation (`packages/web/src/styles/tokens.css`):**
  - Declare Tailwind v4 theme override `@theme { --default-border-width: var(--border-width); }` so every Tailwind `border`, `border-t`, `border-b`, `border-l`, `border-r`, `border-x`, `border-y`, and `divide-*` utility across `@sanakenno/web` (`GameplayView` header, `ModalShell` header, progress tracks, `SyncModal`, `ConnectBanner`, `ArchiveModal`, `ArchiveDayPanel`, `NextPuzzleCountdown`, `PuzzleWordsModal`, `RulesModal`, `PrivacySection`, `SettingsModal`, `ThemeSelector`) and `@sanakenno/admin` automatically uses `var(--border-width)`.
  - Define responsive line-width custom properties in `:root`:
    - Default (`< 2dppx`): `--border-width: 1px;`, `--border-width-strong: 1.5px;`, `--word-cursor-width: 1.5px;`.
    - `@media (min-resolution: 2dppx)`: `--border-width: 0.5px;`, `--border-width-strong: 1px;`.
  - Replace `@keyframes idle-character-flash` and `.idle-character` with:
    - `@keyframes word-cursor-blink`: `0%, 38%, 100% { opacity: 1; } 50%, 88% { opacity: 0; }` (symmetric 50/50 duty cycle: ~38% solid on, ~12% smooth fade out, ~38% completely invisible at `0`, ~12% smooth fade in).
    - `.word-cursor`: `display: inline-block; width: var(--word-cursor-width); height: 0.92em; border-radius: 9999px; background-color: var(--color-accent); animation: word-cursor-blink 1.15s ease-in-out infinite;`
    - `@media (prefers-reduced-motion: reduce) { .word-cursor { animation: none; } }`.
  - Thin celebration card frames:
    - `.celebration-card`: `border: var(--border-width-strong) solid var(--color-accent);` (was `2px`).
    - `.celebration-card-intense`: `border: 1.5px solid var(--color-accent);` and `::before { inset: -1.5px; padding: 1.5px; }` (was `3px`).
- **Word Input Cursor (`packages/web/src/features/gameplay/WordInput.tsx`):**
  - Replace `<span className="idle-character" style={{ color: 'var(--color-text-tertiary)' }}>|</span>` with `<span className="word-cursor" data-testid="word-cursor" aria-hidden="true" />`.
- **Inline Hairline Borders, Dividers & SVG Strokes (`packages/web/src/features/`):**
  - `gameplay/Honeycomb.tsx`: Change outer and center `<polygon>` `strokeWidth` from `'1.5'` to `'var(--border-width)'` so all 7 hexes share crisp, identical hairline framing.
  - `gameplay/GameControls.tsx`: Replace hardcoded `'1px solid ...'` on `ControlButton` and the `"Kopioitu!"` popover with `'var(--border-width) solid ...'`.
  - `gameplay/RankProgress.tsx`: Change intermediate rank notch `width` from `'1px'` to `'var(--border-width)'`; update rank dropdown panel `border` and `no-hints` section `borderBottom` to `var(--border-width) solid var(--color-border)`.
  - `gameplay/FoundWords.tsx`: Update recent word chip `border` to `'var(--border-width) solid var(--color-border)'`.
  - `gameplay/HintMatrixTable.tsx`: Switch `borderCollapse` from `'collapse'` to `'separate'` with `borderSpacing: 0` (preventing Chromium/WebKit integer-pixel border snapping on collapsed tables), and update `Yht.` column `borderRight` on `<th>` and `<td>` to `'var(--border-width) solid var(--color-border)'`.
  - `gameplay/HintParts.tsx`: Update `UpgradeButton` `border` to `'var(--border-width) solid var(--color-accent)'`.
  - `gameplay/AnnouncementBanner.tsx`: Update gameplay and achievement card outer `border` and tier pill `border` to `var(--border-width) solid ...`, and slim the accent left stripe `borderLeft` from `4px` to `2.5px`.
  - `gameplay/Celebration.tsx`: Update secondary close button `border` to `'var(--border-width) solid var(--color-border)'`.
  - `modals/ModalShell.tsx` & `modals/ArchiveModal.tsx`: Update `<dialog>` outer `border` to `'var(--border-width) solid var(--color-border)'`.
  - `modals/ArchiveDayPanel.tsx`: Update outer letter tile `border` to `'var(--border-width) solid var(--color-border)'`.
  - `modals/ArchiveCalendar.tsx`: Update cell inset ring `boxShadow` widths to `var(--border-width-strong)` for selected day and `var(--border-width)` for `is_today` and `isCurrent`.
  - `modals/StatsModal.tsx`: Update all inline `border`, `borderRight`, and `borderTop` values (`1px solid ...`) across tabs, cards, and metric grids to `var(--border-width) solid ...`.
  - `modals/AchievementsList.tsx`: Update card/badge `border` values to `var(--border-width) solid ...`, slim the 5-tier connecting track line from `h-1` (`4px`) to `h-[2px]` (vertically centered behind the `18px` tier pips at `top-[12px]`), and thin tier pip borders to `var(--border-width-strong)` (unlocked) / `var(--border-width)` (locked).
  - `modals/achievementIcons.tsx`: On `HexagonMedallion` `<polygon>`, add `vectorEffect="non-scaling-stroke"` and set CSS `strokeWidth: isActivated ? 'var(--border-width-strong)' : 'var(--border-width)'` so both `40px` and `28px` medallions render crisp, consistent strokes.
  - `theme/ThemeSelector.tsx`: Update unselected `PaletteSwatches` `border` to `'var(--border-width) solid var(--color-border)'`, and slim the selected swatch frame to `'var(--border-width-strong) solid var(--color-text-primary)'` with `boxShadow: 'inset 0 0 0 1.5px var(--color-bg-primary)'`.

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [x] **UI Interaction (`tests/unit/gameplay-flow.test.tsx`, `tests/unit/GameplayInputAndA11y.test.tsx`):** Update the empty-input assertion in `gameplay-flow.test.tsx` from literal `|` text content to `[data-testid="word-cursor"]`, and verify `WordInput` renders the `aria-hidden="true"` cursor element only when empty and not `allFound` (hiding it once letters are entered or all words are found).

### Visual & Mechanical Gate

- [x] **Visual Inspection (`pnpm run screenshot all`):** Capture and visually inspect via `read_file` mobile (`390px`) and desktop (`1280px`) dark & light screenshots (rendered at `deviceScaleFactor: 2`, exercising `0.5px` hairlines) covering:
  - Main gameplay board (thin accent cursor in `WordInput`, header hairline, `RankProgress` track & notches, `Honeycomb` hex strokes, `GameControls` buttons, `FoundWords` chips).
  - `HintMatrixTable` `Yht.` vertical hairline and `UpgradeButton` border.
  - `ArchiveModal` calendar rings & day panel tiles, `StatsModal` summary & achievements cards/timelines/medallions, `SettingsModal` swatches & disclosures, `SyncModal` inputs/buttons, `RulesModal`, and `AnnouncementBanner`.
- [x] **Mechanical Gate:** `pnpm run check:agent` passes 100%.
