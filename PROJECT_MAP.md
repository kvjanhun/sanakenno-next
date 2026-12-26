# Sanakenno 2.0 — Project Map

High-level map of what exists in `sanakenno.fi` and core domain invariants.

## Workspace Layout

```text
sanakenno.fi/
  .agents/                   # Antigravity workspace skills (`skills/*/SKILL.md`) & Remote VM bootstrap (`environment.json`)
  AGENTS.md                  # Agent-first operating rules & 1-Screen Curation Brief mandate
  OPEN_SOURCE_LICENSES.md    # Comprehensive open source & open data license attribution
  PROJECT_MAP.md             # Current architecture & domain invariants
  Dockerfile                 # Single-pass native build + slim runtime container (Node 22 Alpine, commit.txt stamp)
  scripts/
    create-admin.ts          # Admin credential provisioning CLI
    dedup-cloned-players.ts  # Dry-run-by-default exact-ms cloned player deduplication CLI (SQLite & Turso)
    filter-kotus-wordlist.ts # Kotus dictionary filtering & hyphenated lemma extractor
    screenshot-targets.ts    # Desktop/mobile screenshot scenario targets (incl. settings, version-history, long-word & rules) & CDP action builders
    screenshot.ts            # Single-CDP headless Chrome screenshot runner with auto server boot
  .github/workflows/ci-web.yml# GitHub Actions CI, `sanakenno-staging` per-PR previews & tag cleanup, and `sanakenno` Cloud Run prod deploy (incl. /api/health & /commit.txt parity check)
  specs/                     # Sequenced specs driving autonomous implementation
    archive/                 # Shipped historical specs (superseded point-in-time slices)
  packages/
    shared/                  # @sanakenno/shared — Pure Finnish game logic (finnish primitives, scoring, hint-data, inflection-hint, stats, achievements, sync-merge, kotus lemma links, share-text, honeycomb-theme, auth-types), unpadded CalVer `version-history.json` & helpers (`APP_VERSION`, `VERSION_HISTORY`), & bounded Zod schemas
    server/                  # @sanakenno/server — Hono RPC API + Kysely SQLite layer + Cloud Run edge middleware
      src/
        edge-middleware.ts   # Canonical 302 host redirect (www -> sanakenno.fi), staging `X-Robots-Tag: noindex, nofollow` & `/robots.txt` (`APP_ENV=staging`), single-config hono/secure-headers security headers, immutable `/assets/*` caching, zero-DB MAINTENANCE_MODE app & PWA static serving
        lib/                 # Shared server utilities (@hono/zod-validator error hook helper)
        db/                  # 17-table Kysely Database<Schema> (incl. `word_decisions` & `puzzles.frozen_at`), dual SQLite (BEGIN IMMEDIATE) & repo-owned Turso/libSQL dialect (libsql-dialect.ts), pre-commit interactive & single-write transient retry policy with Cloud Logging `db_retry` JSON warnings (retry.ts), unified async 0001-0014 migration runner with post-commit backfill, freeze stamping, & lock-free unfrozen-puzzle recompute hooks (async-migrations.ts, migration-helpers.ts), deterministic seed
        features/
          health/            # System health, rotation headroom & public `APP_VERSION` (GET /api/health)
          puzzle/            # Finnish 29-bit bitmask wordlist engine with multi-instance-safe `extraWords` (wordlist.ts, wordlist-helpers.ts, custom-words.queries.ts), DB-persisted precomputed puzzle payloads (`puzzles.computed_data`) + `frozen_at` schedule freeze & unfrozen-only recomputes (`puzzle-freeze.queries.ts`) + scalar metadata (`max_score`, `word_count`, `pangram_count`) covered by `idx_puzzles_active_meta`, pure rotation/freeze/wrap-headroom helpers with post-wrap append safety (`puzzle-rotation.ts`), daily/slot puzzle RPC & single-query archive (GET /api/archive)
          player-auth/       # Passwordless player Bearer auth, 90d sliding session renewal (<45d threshold on GET /api/player/me), atomic single-use 15-min transfer tickets & 6-digit PIN pairing (POST /api/player/auth/transfer/ticket, /create, /use), Resend EU delivery with 502 error propagation & post-send cooldown commit, sliding-window rate limiters, active device count (GET /api/player/me)
          player-sync/       # Canonical single-table (`player_puzzle_states`) cross-device progress with monotonic `elapsed_ms`, allowlisted `hints_unlocked` sanitization, authoritative merged `state` + `stats_record` return on POST /api/player/sync/progress, revealed-puzzle freeze, bulk transfer upsert (player-sync-bulk.queries.ts) & preference sync with monotonic `hintNudgeDismissed` merge (GET /api/player/sync, POST /api/player/sync/progress, POST /api/player/sync/preferences)
          telemetry/         # Hardened public gameplay telemetry with sliding-window rate limiters, persistent anonymous 32-hex `session_id` on achievements, & wordlist validation (POST /api/achievement, /api/failed-guess, /api/word-find)
          admin-auth/        # Argon2id admin cookie session auth & CSRF guardrails (POST /api/auth/*)
          admin-puzzles/     # Puzzle CRUD with transactional `409` freeze & pre-frozen-index guards (`assertSlotMutable`), `combinations.in_rotation` sync (`combination-rotation.queries.ts`), swap, center override, precomputed `saved_words` variations, preview, plus extracted blocked-word (normalized with `word_decisions` cleanup) & 14-day schedule sub-router (`admin-blocked.routes.ts`, `admin-blocked.queries.ts`)
          admin-suggestions/ # Single-wave no-spoiler puzzle suggestion engine over active puzzles with live post-block `computePuzzle`/`computeVariations` fallback, precomputed recent-penalty & global letter-balance stats, whole-set (`center = '*'`) & sibling-center (-45) rejections, curated pangram quality & combinations browser (GET/POST/DELETE /api/admin/*)
          admin-analytics/   # Achievement, failed-guess, per-puzzle word-find & qualifying-slot SQL-filtered cross-puzzle hardest-words telemetry aggregations (GET /api/admin/*, including GET /api/admin/word-finds/hardest)
          admin-word-review/ # One-word-at-a-time SQL-filtered (`NOT IN`) failed-guess review queue & reversible custom-word decisions (`word_decisions`, GET/POST/DELETE /api/admin/word-review*)
    admin/                   # @sanakenno/admin — Lazy-loaded TanStack Query admin panel with `OkJson` Hono RPC client (`api/admin-client.ts`) and derived-state `PuzzleEditor` (`PuzzleSlotControls` with disabled frozen controls, read-only variation preview & `"Luo uutena pelinä"` clone, plus AdminLayout headroom banner, LoginPage, usePuzzleEditorQueries, VariationsGrid, WordList, AdminWordListPanel, ManualPuzzleForm, BlockedWords, Schedule, CombinationsBrowser, SuggestionPanel, SuggestionRejections, Stats, WordData, WordFinds, HardestWords, WordReview, useAdminStore)
    web/                     # @sanakenno/web — React 19 + TanStack Query + Hono RPC client + lucide-react icons
      src/
        api/                 # Typed player Hono RPC client (hc<AppType>) in client.ts
        pwa.config.ts        # PWA manifest, service worker registration, Workbox runtime caching & vite:preloadError recovery
        features/
          gameplay/          # Core gameplay UI (Honeycomb, WordInput, RankProgress, FoundWords, HintPanels, AnnouncementBanner), 3-fail hint nudge (8s auto-dismiss, Europe/Helsinki daily localStorage cap, player-synced permanent opt-out), announcements, hint-ids.ts, monotonic `elapsedMs` timer (useGameTimer.ts), gameplay-effects.ts, offline puzzle cache (storage.ts / usePuzzleQuery.ts), midnight query invalidation (useMidnightRollover), and hybrid state subscribed to `useAuthStore.syncRevision`
          modals/            # Statically bundled player modals (native <dialog> ModalShell, ArchiveModal with progress summary & "Seuraava pelaamaton" quick-jump, ArchiveCalendar, ArchiveDayPanel with word-count difficulty label, PuzzleWordsModal, StatsModal, RulesModal, SettingsModal with 3-state cloud status & native <details> licenses, VersionHistoryModal, NextPuzzleCountdown) and native <details> PrivacySection (GDPR Art. 13 & localStorage disclosure)
          player-sync/       # Lazy deduplicated player auth init (player-init.ts), local sync payload helpers (sync-local.ts), legacy raw-token recovery + player_key re-auth, debounced sync queue and keepalive, monotonic sync reconciliation with reactive `syncRevision`, foreground visibility/online PWA sync (useForegroundSync.ts), explicit-CTA guest 6-digit PIN SyncModal, `ModalShell` ConnectBanner
          theme/             # 6-palette CSS custom property theme system (usePaletteStore, reactive OS matchMedia useThemePreferenceStore, preference-sync, ThemeSelector, ThemeToggle)
        styles/              # CSS custom property design tokens (light/dark `color-scheme`, --color-*, --border-width*, --word-cursor-width, --font-*, @theme --default-border-width, @custom-variant dark, @source admin)
  tests/
    architecture.test.ts     # Mechanical boundary & monolith guardrails (Vitest `arch` node project)
    integration/             # In-memory Kysely SQLite + Hono testClient specs + edge middleware + migration tests (Vitest `node` project)
    unit/                    # Fast Vitest + React Testing Library component & gameplay flow specs (Vitest `jsdom` project)
```

---

## Core Domain Invariants (Preserved from Sanakenno 1.0)

### 1. Puzzle Numbering (`slot` vs `display_number`)

Two numbers identify a puzzle and are **never** interchangeable:

- **`slot`** (`puzzle_number` in storage/API): Permanent primary key. Soft-deleted puzzles keep their `slot` forever so `player_puzzle_states`, `word_finds`, and `localStorage` keys stay valid. New puzzles append at `nextFreeSlot()`.
- **`display_number`**: 1-based index among _active_ (`is_active = 1`) puzzles. Soft-deleting a puzzle closes the gap. Cycle positions must always be derived from active slot indices, never slot arithmetic.

### 2. Timezone

Daily puzzle rotation strictly follows `Europe/Helsinki` midnight.

### 3. Production Runtime & Database Persistence

- Sanakenno runs on Google Cloud Run (`europe-north1`, `512Mi` RAM, `--cpu-boost`, `--max-instances 3`) backed by managed **Turso (libSQL)** in `aws-eu-north-1` (`kysely-libsql`), with `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` injected via GCP Secret Manager.
- The production Docker container runs compiled ESM JavaScript directly via `node packages/server/dist/index.js` (compiled from `@sanakenno/shared` and `@sanakenno/server`). Local development and Vitest suites use `better-sqlite3` (`kysely-sqlite`) with zero Turso account requirement.
- Setting `MAINTENANCE_MODE=true` boots `createMaintenanceApp()` without opening any database (`200` on `/api/health`, `503` Finnish maintenance responses elsewhere).
- `SIGTERM` and `SIGINT` handlers in `packages/server/src/index.ts` close incoming HTTP traffic, run `PRAGMA wal_checkpoint(TRUNCATE)` on local SQLite, and destroy the Kysely pool cleanly before container termination.
- `GET /commit.txt` serves the stamped `./dist/commit.txt` SHA or `process.env.GIT_COMMIT` for deployment parity verification.

### 4. Language Convention

- All user-facing UI strings: **Finnish**.
- All code, identifiers, comments, specs, and tests: **English**.

### 5. Hyphen Normalization & Kotus Lemma Invariant

- Both hyphenated and un-hyphenated forms (`aamu-uninen` and `aamuuninen`) resolve to the identical normalized SHA-256 hash in gameplay.
- Kotus dictionary links, `FoundWords`, `StatsModal` (`Pisin sana`), and revealed word lists in `PuzzleWordsModal` always use canonical hyphenated lemmas.

### 6. Daily Streak Integrity & Milestone Separation

- **Milestones (`NoHintMilestone`):** Per-puzzle unassisted point markers (25%, 50%, 70%) on the progress bar.
- **Achievements (`ACHIEVEMENT_DEFINITIONS`):** Long-term player badges across 6 categories with 5 tiers each (Pronssi, Hopea, Kulta, Timantti, Mestari). `AnnouncementBanner` only announces unlocked achievement tiers (`achievement_unlocked`), letter-cleared callouts (`letter_cleared`), and 25%/50% unassisted milestones (`no_hint_milestone`)—never intermediate achievement progress nudges.
- **Streak ("Putki"):** Strictly measures consecutive calendar days in `Europe/Helsinki` on which the player solved at least one word (`words_found > 0`) in the active daily puzzle. Zero-word hint unlocks and archive plays never advance or create streaks.

### 7. Public CalVer Versioning (`YYYY.M.N`)

- **Single Source of Truth:** `packages/shared/src/version-history.json` drives `APP_VERSION`, `GET /api/health`, `SettingsModal`, and `VersionHistoryModal`. Workspace `package.json` files stay at `0.1.0`.
- **Scope, Daily Cap & Contiguity:** Unpadded CalVer `YYYY.M.N` aligned to `Europe/Helsinki` calendar months, contiguous `1..K` per month, **maximum one version per `Europe/Helsinki` calendar day** (strictly decreasing `YYYY-MM-DD` dates across newest-first entries), bumped for player-facing releases only (skip pure admin, infrastructure, refactor, test, or chore slices). When `version-history.json` already has an entry for today's `Europe/Helsinki` date, subsequent player-facing changes on that day are listed under that same version rather than incrementing `N`.
- **Finnish Copy Style:** 1–3 concise Finnish noun or participle phrases per player-facing slice (up to 10 bullets per daily version when multiple slices ship on the same day; 2–8 words per bullet, no trailing periods, no internal or technical jargon — e.g., `"Arkiston parannuksia"`, `"Muutettu kursorin tyyliä"`).
