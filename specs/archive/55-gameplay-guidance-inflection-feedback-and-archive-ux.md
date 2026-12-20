# Spec 55: First-Session Guidance, Smart Inflection Feedback & Archive UX

Status: shipped
Branch: spec/55-gameplay-guidance-inflection-feedback-and-archive-ux

## 1. Objective

Attack the 69.4% single-puzzle drop-off, the 27.4% of failed guesses caused by Finnish inflected forms, and the friction of multi-puzzle archive play by adding zero-spoiler inflection rejection feedback, a subtle first-session hint discovery nudge, and one-tap `"Seuraava pelaamaton"` + difficulty/progress polish in `ArchiveModal`.

## 2. Invariants & Non-Goals

- **Preserved Invariants:**
  - **Strict Anti-Spoiler Guarantee:** Inflection feedback MUST NEVER inspect or leak unfound puzzle solution words (e.g., it may only inspect the submitted guess's Finnish morphology and the player's already-`foundWords` set).
  - **Telemetry Unchanged:** Rejected inflected guesses are still logged to `POST /api/failed-guess` identically as before.
  - **Zero Extra API Calls:** All Archive UX upgrades (`Seuraava pelaamaton`, played/full-board counters, word-count band label) are derived purely client-side from existing `GET /api/archive` (`word_count`, `max_score`) and `localStorage` state—adding zero Turso RTTs.
  - **Unobtrusive for Power Users:** The hint discovery nudge never triggers once a player has unlocked any hint in the current puzzle or reached `Sanavalmis` (40%), and shows at most once per puzzle session.
  - **Finnish UI / English Code & <500-Line Cap:** All UI strings in Finnish; keep all files strictly under 500 lines (`ArchiveModal.tsx` is 334 lines, `useGameStore.ts` is 396 lines).
- **Explicit Non-Goals:**
  - Accepting inflected Finnish words as valid answers or adding a non-Kotus whitelist.
  - Server-side archive filtering endpoints or database schema changes.
  - Redesigning `ArchiveCalendar` or changing the hint deck's 3-section unlock structure.

## 3. Contract & Architecture

### 3.1 Zero-Spoiler Finnish Inflection Rejection Feedback (`@sanakenno/shared`, `@sanakenno/web`)

- **Pure Helper (`packages/shared/src/inflection-hint.ts`, exported from `@sanakenno/shared`):**
  - Export `isLikelyInflectedGuess(normalizedWord: string, foundWords: ReadonlySet<string>): boolean`:
    1. Returns `true` if `normalizedWord` matches a curated set of high-frequency non-lemma pronouns, negation verbs, and participles proven in production `failed_guesses` (`emme`, `ette`, `tätä`, `mulle`, `sulle`, `hällä`, `mennen`, `mene`, `lyöty`, `syöty`, `tehty`, `jäävä`, `ollut`, `tullut`, `mennyt`, `saanut`).
    2. Returns `true` if `normalizedWord` directly extends an already-found word in `foundWords` with a Finnish inflectional suffix (e.g., plural `-t`, genitive `-n`, case endings `-ssa/-ssä/-sta/-stä/-lla/-llä/-lta/-ltä/-lle/-ksi/-tta/-ttä/-na/-nä/-hin/-seen/-siin`, clitics `-kin/-kaan/-kään`, or stem-vowel + suffix).
    3. Returns `true` if `normalizedWord` (length ≥ 6) ends with an unambiguous Finnish oblique case ending (`-ssa`, `-ssä`, `-sta`, `-stä`, `-lla`, `-llä`, `-lta`, `-ltä`, `-lle`, `-ksi`, `-tta`, `-ttä`, `-seen`, `-siin`, `-kaan`, `-kään`) that virtually never ends a Kotus base lemma.
  - Export `wordCountDifficultyLabel(wordCount: number): string` mapping word counts to Finnish band labels matching `WORD_COUNT_BANDS` (`<= 27` → `Lyhyt`, `28–39` → `Tavallinen`, `40–55` → `Runsas`, `>= 56` → `Pitkä`).
- **Gameplay Rejection Message (`packages/web/src/features/gameplay/useGameStore.ts`):**
  - When a guess is not in `wordHashSet()`:
    - Still fire `postFailedGuess(...)` when `!isPuzzleRevealed`.
    - Call `isLikelyInflectedGuess(normalized, fresh.foundWords)` → if `true`, reject with `'Ei sanakirjassa — vain perusmuodot kelpaavat'` instead of `'Ei sanakirjassa'`.
- **Rules Clarification (`packages/web/src/features/modals/RulesModal.tsx`):**
  - Update rule bullet #4 from *"Sanan täytyy löytyä Kotuksen sanalistasta (Kotus)."* to *"Sanan täytyy löytyä Kotuksen sanalistasta perusmuodossa (Kotus)."*

### 3.2 First-Session Hint Discovery Nudge (`packages/web/src/features/gameplay/`)

- Track a lightweight non-persisted per-puzzle counter `consecutiveFailedGuesses` and `hintNudgeShown` in `useUiStore` (reset when switching puzzles or accepting a valid word).
- When `consecutiveFailedGuesses === 3` AND `!hintNudgeShown` AND `foundWords.size >= 1` AND `visibleHintsUnlocked.length === 0` AND `score * 100 < 40 * puzzle.max_score`:
  - Mark `hintNudgeShown = true` and surface a gentle non-blocking hint suggestion in `MessageBar` (`'Jumissa? Kokeile Avut-valikkoa!'`) after the rejection clears or via a subtle 1-time info toast, without auto-opening hints or forfeiting unassisted milestones.

### 3.3 Archive Explorer Upgrades (`packages/web/src/features/modals/`)

- **`archiveStatus.ts`:**
  - Add `summarizeArchiveProgress(entries: ArchiveEntry[], stats: PlayerStats | null)` returning `{ playedCount, fullBoardCount, totalCount, nextUnplayed: ArchiveEntry | null }` where `nextUnplayed` is the most recent past (`!is_today`) entry that is neither played nor revealed (falling back to the earliest unplayed entry if needed).
- **`ArchiveModal.tsx`:**
  - Render a slim progress summary line in the `subHeader` or above `ArchiveCalendar` (`Pelattu X / N · Y täyttä kennoa`) alongside a compact **"Seuraava pelaamaton"** button (shown whenever `nextUnplayed !== null`) that jumps selection directly to `nextUnplayed` (updating `selectedDate` & `yearMonth`).
- **`ArchiveDayPanel.tsx`:**
  - Display the lightweight word-count band label next to `Kenno #N` (e.g., `Kenno #298 · Tavallinen`) using `wordCountDifficultyLabel(entry.word_count)`.

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [ ] **Inflection Heuristic & Difficulty Labels (`tests/unit/shared-domain.test.ts`):**
  - Verify `isLikelyInflectedGuess` catches known inflected pronouns/participles (`emme`, `lyöty`, `tätä`), direct extensions of `foundWords` (`talo` → `talot`, `talossa`), and oblique case endings (`metsässä`, `pöydälle`) while returning `false` for normal uninflected guesses/typos (`dodo`, `tökkö`, `kala`) and never inspecting puzzle solution words.
  - Verify `wordCountDifficultyLabel` across all band boundaries (`18, 27, 28, 39, 40, 55, 56, 80`).
- [ ] **Gameplay Feedback & Hint Nudge (`tests/unit/gameplay-store.test.ts`):**
  - Verify rejecting an inflected guess displays `'Ei sanakirjassa — vain perusmuodot kelpaavat'` while still posting `POST /api/failed-guess`.
  - Verify the 3-consecutive-fail hint nudge fires once when eligible (`foundWords >= 1`, no hints unlocked, `<40%`), resets on valid word or puzzle switch, and never fires if hints are already unlocked or score `>= 40%`.
- [ ] **Archive UX (`tests/unit/archive-modals.test.tsx`):**
  - Verify `"Seuraava pelaamaton"` selects the most recent unplayed past puzzle (skipping played/revealed days and today), hides when all past puzzles are played, and displays the played/full-board summary and difficulty band label.

### Visual & Mechanical Gate

- [ ] **Visual Inspection (`pnpm run screenshot gameplay archive rules`):** Inspect 390px mobile and 1280px desktop screenshots of `ArchiveModal` (progress summary, `Seuraava pelaamaton` button, `ArchiveDayPanel` difficulty label) and `RulesModal`.
- [ ] **Mechanical Gate:** `pnpm run check:agent` passes 100%.
- [ ] **Docs:** Update `PROJECT_MAP.md` for inflection rejection feedback and Archive quick-jump/summary.
