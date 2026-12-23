# Spec 67: Shared Domain Primitives, Telemetry Bounds & Edge/CI Hygiene

Status: shipped
Branch: spec/67-shared-primitives-telemetry-and-edge-hygiene

## 1. Objective

Establish single-source Finnish word/letter primitives and payload bounds in `@sanakenno/shared`, fix telemetry validation and rate-limit ordering bugs (including allowing valid 21–22 letter Kotus words), and tighten edge caching, single-pass Docker builds, CI deploy verification, and architectural fitness guardrails before downstream feature slices build on them.

## 2. Invariants & Non-Goals

- **Single source of Finnish word/letter constants:** `FINNISH_ALPHABET_ORDER`, `FINNISH_LETTERS`, `MIN_WORD_LENGTH` (`4`), `MAX_WORD_LENGTH` (`32`), `normalizeWord`, `isFinnishAlphabetOnly`, `normalizeLettersKey`, and `parseLettersList` live once in `@sanakenno/shared` with zero I/O or framework imports.
- **Longest Kotus words never rejected:** `packages/server/assets/kotus_words.txt` contains valid 7-letter-formable words up to 22 characters (`eläinlääketieteellinen`, `tilastotieteellisesti`) and Finnish words up to 30 characters (`pyyhkäisyelektronimikroskooppi`); `MAX_WORD_LENGTH = 32` must allow all of them across telemetry and client input.
- **Preserve dynamic test wordlists:** `packages/server/src/features/puzzle/wordlist.ts` may delegate canonical lemma resolution to `@sanakenno/shared`'s `getCanonicalLemma` while retaining dynamic lemma extraction for synthetic `setWordlist(...)` inputs (such as `'lähi-itä'` in `tests/unit/wordlist.test.ts`).
- **Preserve legacy hint ID compatibility:** Sync payload validation must continue accepting legacy hint IDs (`'summary'`, `'distribution'`, `'grid'`, `'letters'`, `'matrix'`, `'pangram'`) alongside current IDs (`'tier1'`, `'tier2'`, `'pangrams'`, `'pairs'`, `'suffixes'`) so older clients and historical DB rows remain valid.
- **Non-Goals:** No player UI changes, no sync/timer behavioral refactors (Spec 69), and no admin freeze-guard or suggestion changes (Spec 70).

## 3. Contract & Architecture

- **Shared Schemas / Logic (`@sanakenno/shared`):**
  - Add `packages/shared/src/finnish.ts` (re-exported from `packages/shared/src/index.ts`) defining `FINNISH_ALPHABET_ORDER`, `FINNISH_LETTERS`, `MIN_WORD_LENGTH = 4`, `MAX_WORD_LENGTH = 32`, `normalizeWord(word)`, `isFinnishAlphabetOnly(word)`, `normalizeLettersKey(letters)`, and `parseLettersList(input)`.
  - Update `packages/shared/src/stats.ts` (`topTierPct` check) and `packages/shared/src/achievements.ts` (`unassisted_master` 70% check) to use exact integer cross-multiplication (`noHint * 100 >= 70 * max_score`), matching `packages/shared/src/scoring.ts`.
  - Add defensive upper bounds in `packages/shared/src/schemas/domain.ts` and `packages/shared/src/schemas/player-sync.ts`:
    - `found_words`: `.max(2000)` (each word `.max(MAX_WORD_LENGTH)`),
    - `hints_unlocked`: `.max(20)`,
    - `records`: `.max(5000)`,
    - `puzzle_states`: `.max(5000)` entries,
    - `FailedGuessPayloadSchema` & `WordFindPayloadSchema`: `word` length capped at `MAX_WORD_LENGTH` (`32`, up from `20`).
- **Kysely Queries & Server Modules (`@sanakenno/server`):**
  - Replace the 6 duplicated copies of `normalizeLettersKey` / `parseLettersList` / `FINNISH_LETTERS` across `db/migration-helpers.ts`, `puzzle/wordlist.ts`, `puzzle/wordlist-helpers.ts`, `puzzle/puzzle-freeze.queries.ts`, `admin-puzzles/admin-puzzles.queries.ts`, `admin-puzzles/combination-rotation.queries.ts`, and `admin-suggestions/suggestion-scorer.ts` with imports from `@sanakenno/shared`.
  - Update `packages/server/src/features/telemetry/telemetry.routes.ts`:
    - Import `MAX_WORD_LENGTH` (`32`) from `@sanakenno/shared`.
    - Enforce IP rate-limiting **before** calling `validatePlayerToken(db, token)` so invalid `Bearer` headers cannot trigger unthrottled Turso lookups.
    - Guard `POST /api/achievement` with `getSlotScheduleInfo` (rejecting `'future'` and `'inactive'` slots, not merely `isActivePuzzleSlot`) and validate `score <= puzzle.max_score` and `rank === rankForScore(score, puzzle.max_score)` against the slot's precomputed `max_score` (keeping the endpoint fast via `puzzles.max_score` without scanning `computed_data`).
  - Update `packages/server/src/edge-middleware.ts`:
    - Set `Cache-Control: public, max-age=31536000, immutable` on `GET /assets/*` responses with `2xx` status.
    - Derive `EDGE_SECURITY_HEADERS` from a single shared config object used by `edgeSecureHeadersMiddleware` (eliminating the duplicated literal map).
- **Build, CI & Architectural Fitness (`Dockerfile`, `.github/workflows/ci-web.yml`, `tests/architecture.test.ts`):**
  - Simplify `Dockerfile` to a single native-toolchain build stage (`pnpm install --frozen-lockfile` → build `@sanakenno/shared`, `@sanakenno/web`, `@sanakenno/server` → `pnpm prune --prod`) copied into the slim runtime image, removing the second `prod-deps` native compilation of `argon2` and `better-sqlite3`.
  - Update `.github/workflows/ci-web.yml` post-deploy verification to assert `https://sanakenno.fi/commit.txt` matches `${{ github.sha }}` alongside `/api/health`.
  - Expand `tests/architecture.test.ts`: add `admin-word-review.routes.ts` to `validatedRoutes` and extend the hardcoded hex-colour check (`var(--color-*)`) to cover `packages/admin/src`.
- **Version History (`packages/shared/src/version-history.json`):** `Skip (internal / infra / refactor)` — shared helpers, telemetry hardening, edge caching, Dockerfile/CI hygiene, and architecture test coverage.

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [ ] **Unit / Domain (`tests/unit/finnish-primitives.test.ts` or existing `tests/unit/scoring.test.ts` & `tests/unit/stats.test.ts`):** Verify `normalizeWord`, `normalizeLettersKey`, `parseLettersList`, `isFinnishAlphabetOnly`, and exact integer 70% no-hint threshold boundary behavior.
- [ ] **Integration (`tests/integration/telemetry-and-security.test.ts` & `tests/integration/edge-middleware.test.ts`):**
  - Verify `POST /api/word-find` and `POST /api/failed-guess` accept 22-char words (`eläinlääketieteellinen`) and reject `> 32` chars with `400`.
  - Verify `POST /api/achievement` rejects future slots and forged `score > max_score` or mismatched `rank`, and that repeated invalid `Bearer` headers hit `429` via IP rate limiting without requiring valid sessions.
  - Verify `POST /api/player/sync/progress` and `POST /api/player/auth/transfer/use` reject oversized `found_words` / `records` payloads with `400`.
  - Verify `GET /assets/app-abc123.js` (`200`) sets `Cache-Control: public, max-age=31536000, immutable` while `404` under `/assets/` does not, and security headers remain intact.
- [ ] **Architecture (`tests/architecture.test.ts`):** Verify `admin-word-review.routes.ts` Zod validation and `packages/admin/src` CSS token enforcement pass.

### Visual & Mechanical Gate

- [ ] **Mechanical Gate:** `pnpm run check:agent` passes 100%.
