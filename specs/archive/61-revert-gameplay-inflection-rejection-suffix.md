# Spec 61: Revert Gameplay Inflection Rejection Suffix

Status: shipped
Branch: spec/61-revert-gameplay-inflection-rejection-suffix

## 1. Objective

Remove Spec 55's `" — vain perusmuodot kelpaavat"` suffix from gameplay word-rejection toasts so unknown guesses always display the concise `'Ei sanakirjassa'`, while keeping `isLikelyInflectedGuess` in `@sanakenno/shared` for Admin `WordReview` and preserving the rules clarification in `RulesModal`.

## 2. Invariants & Non-Goals

- **Preserved Invariants:**
  - Rejected non-dictionary guesses still log to `POST /api/failed-guess` (when `!isPuzzleRevealed`) and still advance the 3-consecutive-fail hint discovery nudge (Spec 60).
  - `isLikelyInflectedGuess` remains exported from `@sanakenno/shared` because `@sanakenno/server` uses it in `GET /api/admin/word-review/next` for the `"Mahdollinen taivutusmuoto"` admin triage badge.
  - `RulesModal.tsx` retains its `"perusmuodossa"` rule note.
- **Explicit Non-Goals:**
  - Removing `isLikelyInflectedGuess` from `@sanakenno/shared` or removing the admin review inflection badge.
  - Changing hint discovery nudge eligibility, cooldown, or opt-out behavior (Spec 60).

## 3. Contract & Architecture

- **Frontend Slice (`@sanakenno/web`):**
  - `packages/web/src/features/gameplay/useGameStore.ts`: Remove the `isLikelyInflectedGuess` import and branching in `submitWord()`; always call `rejectWord('Ei sanakirjassa')` when `!fresh.wordHashSet().has(wordHash)`.
- **Documentation (`PROJECT_MAP.md`):**
  - Update the `web/.../gameplay/` summary line to reflect that runtime gameplay no longer emits inflection rejection feedback (while `shared` still exports `inflection-hint` for admin word review).

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [ ] **UI / Store Interaction (`tests/unit/gameplay-guidance.test.tsx`):**
  - Update the gameplay rejection test so submitting a likely-inflected unknown word (e.g., `'kanan'` after finding `'kana'`) displays `'Ei sanakirjassa'` (never `'Ei sanakirjassa — vain perusmuodot kelpaavat'`) while still calling `postFailedGuess` with `{ word: 'kanan' }`.
  - Keep existing pure unit tests for `isLikelyInflectedGuess` and `wordCountDifficultyLabel` passing.

### Visual & Mechanical Gate

- [ ] **Mechanical Gate:** `pnpm run check:agent` passes 100%.
