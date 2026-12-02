# Spec 51: Cloud Run Startup CPU Boost, Fast Suggestions & DB Retry Observability

Status: approved
Branch: spec/51-cloud-run-cold-start-suggestion-perf-and-observability

## 1. Objective

Address the two largest latency sources observed in 7 days of Cloud Run logs—2.5–5.6 s Cloud Run cold starts and 1.6–4.2 s warm `GET /api/admin/suggestion` calls that freeze Node's event loop for concurrent players—while accelerating general puzzle/variation wordlist lookups, collapsing suggestion DB round-trips to a single parallel wave, and surfacing transient DB retries in Cloud Logging.

## 2. Invariants & Non-Goals

- **Preserved Invariants:**
  - **Fail-Fast Cloud Run Startup Probe:** `packages/server/src/index.ts` continues to complete `initDb()` and `ensureBootSeed()` before binding `PORT`, so Cloud Run's TCP startup probe never marks a broken or unmigrated revision ready.
  - **Zero-DB `MAINTENANCE_MODE`:** Setting `MAINTENANCE_MODE=true` continues to boot `createMaintenanceApp()` without opening any database.
  - **Identical Suggestion Scoring & Output:** `GET /api/admin/suggestion` and exported `recentPenalty()` produce the exact same candidate ranking, tie-breaking, overlap counts, reasons, and response shape as before.
  - **Clean Test Output:** Structured `db_retry` logs remain silent under Vitest (`NODE_ENV === 'test' || Boolean(process.env.VITEST)`) unless explicitly tested via an injected `onRetry` hook.
  - All source, script, and test files stay under the 500-line ceiling enforced by `tests/architecture.test.ts`.
- **Explicit Non-Goals:**
  - Enabling `--min-instances 1` by default in CI (optional paid setting; kept at scale-to-zero unless explicitly opted in).
  - Non-blocking HTTP bind / `/api/*` `dbReady` middleware (fast-path `runMigrationsAsync` is a single `SELECT` and binding early weakens Cloud Run's fail-fast startup probe without speeding up PWA `/api/puzzle` cold starts).
  - App-level `slow_request` HTTP middleware (Cloud Run's built-in `run.googleapis.com/requests` logs already record exact method, path, status, and latency for every request).
  - `setImmediate` micro-yields in the post-bitmask candidate loop (once bitmask lookup cuts 300 candidates to ~2–5 ms on 1 vCPU, yielding every 25 candidates is unnecessary).
  - External APM/tracing SDKs (Sentry, OpenTelemetry) or frontend UI changes (`packages/web` and `packages/admin` are untouched).
  - Schema/index changes (shipped in Spec 50).

## 3. Contract & Architecture

### 3.1 Cloud Run Startup CPU Boost (`.github/workflows/ci-web.yml`)

- **`.github/workflows/ci-web.yml`:**
  - Add `--cpu-boost` to `gcloud run deploy sanakenno-next` (doubles vCPU during container startup and for 10 s after port readiness; billed per 100 ms only during cold boots).

### 3.2 29-Bit Bitmask Wordlist Index & 1-Wave Suggestion Engine (`packages/server/src/features/puzzle/wordlist.ts`, `packages/server/src/features/admin-suggestions/`)

- **`wordlist.ts`:**
  - Build a lazy, immutable-per-wordlist, pre-sorted 29-bit Finnish letter bitmask index (`a–z`, `å`, `ä`, `ö` → bits `0..28`, stored as compact `Int32Array` masks + `string[]` words) with both:
    - a dedicated 4–5-letter slice (`shortWords`, ~4.5k words, ~18 KB L1-cache resident) for `minLength === 4 && maxLength === 5 && !options.pangramOnly`, and
    - a full `>= 4`-letter slice (`allValidWords`, ~102k words) for general `puzzleWords()`, `computePuzzle()`, and `computeVariations()` calls,
    invalidated automatically whenever `loadWordlist()` or `setWordlist()` runs.
  - Filter via `(mask & ~allowedMask) === 0 && (mask & centerBit) !== 0` (constructing `allowedMask` strictly from `letters` so a `center` absent from `letters` returns `[]`, checking bitmask before `blockedSet.has(word)`, and returning already-sorted matches without per-call `.sort()`), cutting 302 short-word lookups in `suggestPuzzle()` from ~2–3 s to ~2–5 ms and speeding up `computeVariations()` / `POST /api/admin/preview` by ~15–20×.
- **`suggestion-scorer.ts`, `suggestion-engine.ts`, `admin-suggestions.queries.ts` & `admin-suggestions.routes.ts`:**
  - Extract `buildRecentPenaltyStats(recent)` + `recentPenaltyFromStats(letters, center, stats)` in `suggestion-scorer.ts` (keeping exported `recentPenalty(letters, center, recent)` delegating to it with exact parity for repeated letters and center matches) and hoist `recentStats` outside the candidate loop in `suggestion-engine.ts`.
  - Collapse `GET /api/admin/suggestion` from 3 sequential DB round-trip waves (8 queries) into **1 parallel `Promise.all()` wave**:
    - Load `persistedSuggestionRejectionKeys(db)` in parallel with `suggestPuzzle()`'s initial queries (via `includePersistedRejections` or parallel preload).
    - Replace the 6 separate `puzzles` queries (`getUsedLettersKeys`, `getRecentPuzzles`, `totalPuzzles`, `getActiveSlots`, `getPuzzleBySlot(previousSlot)`, `getPuzzleBySlot(nextSlot)`) with a single covered query `getAllPuzzlesSummary(db)` (`SELECT slot, letters, center, is_active FROM puzzles ORDER BY slot ASC`, served by `idx_puzzles_active_meta`), deriving `usedKeys` (all rows), `recentRows` (top 7 by `slot DESC`), `activeSlots` + `total` (`is_active = 1`), and `previousPuzzle` / `nextPuzzle` (including single-active-puzzle `previousSlot === nextSlot`) in memory.
    - Narrow `getCombinationCandidateRows()` from `selectAll()` to `select(['letters', 'variations'])`.
  - Eliminate the duplicate 102k-word scan at the end of `suggestPuzzle()`: when `blockedWords.length > 0`, derive `best.pangrams` directly from `computed.words` via `isPangram()` instead of scanning the full wordlist a second time.

### 3.3 Lightweight DB Retry Observability (`packages/server/src/db/retry.ts`, `packages/server/src/db/connection.ts`)

- **`db/retry.ts` & `db/connection.ts`:**
  - Export `DbRetryLogInfo` (`{ severity: 'WARNING'; event: 'db_retry'; attempt: number; max_retries: number; delay_ms: number; error_code: string; message: string }`, with 1-based `attempt` in `1..max_retries`, `error_code` defaulting to `'UNKNOWN'`, and `message` truncated safely without SQL parameters, tokens, or PII) and add `onRetry?: (info: DbRetryLogInfo) => void` on `ImmediateTransactionOptions` and `SingleWriteOptions` (re-exported from `connection.ts`).
  - On every transient retry in `runImmediateTransactionWithRetry()` and `runSingleWriteWithRetry()`, invoke `onRetry(info)` if provided, or emit `console.warn(JSON.stringify(info))` when `!(process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST))`.

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [ ] **Bitmask Wordlist Parity & Precomputed Recent Penalty (`tests/unit/wordlist.test.ts`, `tests/unit/suggestion-scorer.test.ts`, `tests/integration/admin-suggestions.test.ts`):**
  - Verify bitmask `puzzleWords()` (both 4–5-letter fast path and general `minLength`/`maxLength`/`pangramOnly` paths) matches reference filtering identically across Finnish letters including `å`, `ä`, `ö`, center missing from `letters`, blocked words, and `setWordlist()` / `loadWordlist()` reloads.
  - Verify `recentPenaltyFromStats` matches `recentPenalty` identically across repeated letters, Finnish umlauts, and center overlaps.
  - Verify `GET /api/admin/suggestion` returns the exact expected suggestion payload, blocked-word-adjusted counts/pangrams, overlaps, and reasons (including single-active-puzzle `previousSlot === nextSlot` and persisted + query-param rejections).
- [ ] **Retry Logging (`tests/integration/libsql-dialect.test.ts`):**
  - Verify transient retries in both `runImmediateTransactionWithRetry` and `runSingleWriteWithRetry` invoke `onRetry` / structured `console.warn` JSON with `severity: 'WARNING'`, `event: 'db_retry'`, 1-based `attempt`, `max_retries`, `delay_ms`, and `error_code` without leaking query parameters, while staying silent by default under Vitest.

### Mechanical Gate

- [ ] **Mechanical Gate:** `pnpm run check:agent` passes 100%.
- [ ] **Docs:** Update `PROJECT_MAP.md` to note Cloud Run `--cpu-boost`, 29-bit bitmask wordlist indexing, single-wave suggestion queries, and structured `db_retry` JSON logging.
