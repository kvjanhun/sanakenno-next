# Spec 68: Gameplay Input Overflow, Quick-Clear & Rules Shortcuts

Status: approved
Branch: spec/68-gameplay-input-overflow-and-controls-polish

## 1. Objective

Supersede Spec 42's stepped font-size shrinking in `WordInput` with a constant `30px` display that centers short words and cleanly clips overflowing long words on the left, cap input at `MAX_WORD_LENGTH` (`32`), add long-press `"Poista"` and keyboard quick-clear, and document keyboard shortcuts in `RulesModal`.

## 2. Invariants & Non-Goals

- **No dynamic font scaling, zero vertical board shift:** `WordInput` keeps a constant `fontSize: '30px'` and fixed `height: '38px'` (`minHeight: '38px'`) regardless of word length.
- **Short words centered, long words left-clipped:** Words that fit inside the input container remain horizontally centered; once a typed word exceeds the container width, the rightmost/newest letters stay pinned at the right edge while older letters clip cleanly off the left edge with a subtle left-edge fade only while overflowing.
- **Idle cursor preserved (Spec 52):** `.word-cursor` remains rendered only when `currentWord === ''` and `!allFound`, `aria-hidden="true"`.
- **Single-tap delete stays instant:** Tap-to-delete on `"Poista"` must stay zero-latency on `pointerdown`; long-press (~400ms continuous hold) clears the entire `currentWord` without firing a duplicate delete on release and cancels cleanly on `pointerup`, `pointercancel`, or `pointerleave`.
- **No valid Finnish word blocked:** `addLetter` enforces `MAX_WORD_LENGTH` (`32` from `@sanakenno/shared`, well above the longest 22-char 7-letter Kotus word and 30-char overall Kotus word).
- **Non-Goals:** No changes to player sync, auth, timer math, `SettingsModal`, or server APIs (handled in Spec 69).

## 3. Contract & Architecture

- **Frontend Slice (`@sanakenno/web`):**
  - `packages/web/src/features/gameplay/WordInput.tsx` & `packages/web/src/styles/tokens.css`:
    - Remove `fontSizeForWordLength` and always render `fontSize: '30px'`, `height: '38px'`, `minHeight: '38px'`.
    - Structure the input as a zero-jitter CSS Flexbox left-clipping viewport:
      - Outer `[data-testid="word-input"]` (`word-input-viewport`): `flex items-center justify-end overflow-hidden font-semibold leading-none` (retaining `word-shake` when `shake` is true).
      - Inner `[data-testid="word-input-track"]`: `inline-flex min-w-full shrink-0 items-center justify-center whitespace-nowrap px-0.5`.
    - Measure true overflow in `useLayoutEffect` (`track.scrollWidth > viewport.clientWidth + 1`, re-evaluated on `currentWord` change and `ResizeObserver` when available) and set `data-overflow="true"` on the outer viewport only when overflowing.
    - Style `.word-input-viewport[data-overflow='true']` in `tokens.css` with `mask-image: linear-gradient(to right, transparent 0, black 24px)` (and `-webkit-mask-image`) so short and near-full-width words are never dimmed while overflowing words fade cleanly at the left clip boundary.
  - `packages/web/src/features/gameplay/useGameStore.ts`:
    - Cap `addLetter(letter)` at `MAX_WORD_LENGTH` (`32`) from `@sanakenno/shared` (no-op once `currentWord.length >= MAX_WORD_LENGTH`, except when `wordRejected` resets `currentWord` to `letter`).
    - Add `clearWord()` action that clears `wordRejected` (if active) and resets `currentWord: ''`.
  - `packages/web/src/features/gameplay/GameControls.tsx`:
    - Accept `onClear: () => void` prop.
    - Wire `"Poista"` button so `pointerdown` still deletes 1 character immediately and starts a `400ms` timer that invokes `onClear()` if still held; clear the timer on `pointerup`, `pointercancel`, `pointerleave`, and unmount. Keep `click` fallback for keyboard activation (`Enter`/`Space` on focused `"Poista"` button).
  - `packages/web/src/features/gameplay/useKeyboard.ts` & `packages/web/src/features/gameplay/GameplayView.tsx`:
    - Add optional `onClearWord?: () => void` to `UseKeyboardOptions`: trigger on `(e.metaKey || e.ctrlKey) && e.key === 'Backspace'` (when `enabled` and target is not an `INPUT`/`TEXTAREA`).
    - In `GameplayView.tsx`, pass `onClear` to `GameControls` and `useKeyboard`, and let `Escape` clear `currentWord` when no modal, ranks dropdown, or hint nudge is open.
  - `packages/web/src/features/modals/RulesModal.tsx`:
    - Add a concise `"Pikanäppäimet"` info card (consistent with existing cards) documenting keyboard controls: kirjainten kirjoitus, `Enter` lähettää, `Välilyönti` sekoittaa, `Askelpalautin` poistaa (`Ctrl`/`⌘` + `Askelpalautin` tai pitkä painallus tyhjentää).
  - `scripts/screenshot-targets.ts`:
    - Add a targeted screenshot capture (e.g. `mobile-long-word` / `desktop-long-word`) typing a 22-character Finnish word so `WordInput` left-clipping + fade is visually verified at both `390px` and `1280px`.
- **Version History (`packages/shared/src/version-history.json`):** `Player-facing (Finnish bullets):`
  - Kiinteä fonttikoko pitkille sanoille
  - Sanan tyhjennys pitkällä Poista-painalluksella
  - Pikanäppäinohjeet Säännöt-valikkoon

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [ ] **UI Interaction (`tests/unit/GameplayInputAndA11y.test.tsx`):**
  - Replace the old `fontSize: '18px'` scaling test with verification that `WordInput` stays at `30px` / `38px` for both short (`"kansa"`) and 22-character (`"eläinlääketieteellinen"`) words, and sets `data-overflow="true"` iff `track.scrollWidth > viewport.clientWidth + 1`.
  - Verify `useKeyboard` invokes `onClearWord` on `Ctrl+Backspace` / `Meta+Backspace` (while still ignoring other modified keys and `INPUT`/`TEXTAREA` targets).
  - Verify `GameControls` `"Poista"` button deletes once on short tap and calls `onClear` after holding `pointerdown` for `>= 400ms`, cancelling cleanly when released early (`< 400ms`) or on `pointercancel` / `pointerleave`.
- [ ] **Unit / Store (`tests/unit/gameplay-store.test.ts`):**
  - Verify `useGameStore.addLetter` caps `currentWord` at `MAX_WORD_LENGTH` (`32`) and `clearWord()` resets both `currentWord` and any active `wordRejected` state.

### Visual & Mechanical Gate

- [ ] **Visual Inspection (`pnpm run screenshot long-word rules`):** Inspect `390px` and `1280px` screenshots confirming short words remain centered, 22-char words stay `30px` / `38px` with clean left-clipping and subtle left fade, and `RulesModal` shortcuts card fits cleanly in light & dark themes.
- [ ] **Mechanical Gate:** `pnpm run check:agent` passes 100%.
