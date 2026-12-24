# Spec 74: Cloud Run Staging Per-PR Previews & Legacy next Cleanup

Status: approved
Branch: spec/74-staging-pr-previews-and-next-cleanup
Execution: sequential
Depends on: Spec 73

## 1. Objective

Add automated per-PR HTTPS staging previews on a dedicated `sanakenno-staging` Cloud Run service (supporting both per-PR isolated `--tag pr-<N>` URLs and optional `staging.sanakenno.fi` domain mapping on ephemeral auto-seeded SQLite with zero production Turso exposure), harden staging responses with `X-Robots-Tag: noindex, nofollow` and `/robots.txt`, and completely retire legacy `next` (`sanakenno-next` / `next.sanakenno.fi`) naming across GCP Cloud Run, code, tests, CI, and documentation — with an explicit agent handoff checklist for the human GCP/DNS cutover steps.

## 2. Invariants & Non-Goals

- **Preserved Invariants:**
  - **Zero Production DB/Email Exposure:** `sanakenno-staging` never receives `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, or `RESEND_API_KEY`; it runs with `APP_ENV=staging` and `SEED_ON_BOOT=true` against ephemeral in-container SQLite.
  - **Production Secret Continuity:** Existing secrets attached manually to `sanakenno-next` (such as `RESEND_API_KEY` and any other env/secret mounts outside `ci-web.yml`) must be copied onto the new `sanakenno` Cloud Run service before switching custom domains so passwordless email transfer links and runtime config keep working without interruption.
  - **Fork PR Security:** Preview deploy and cleanup CI jobs run only for same-repo pull requests (`github.event.pull_request.head.repo.full_name == github.repository`).
  - **Production Edge Security & Redirects:** Production keeps `www.sanakenno.fi` → `https://sanakenno.fi` 302 redirect and all `EDGE_SECURITY_HEADERS`; staging (`APP_ENV=staging`) does not redirect `staging.sanakenno.fi` or `*.run.app` and always emits `X-Robots-Tag: noindex, nofollow`.
  - **Zero-Downtime GCP Cutover Safety:** Keep `sanakenno-next` running until `sanakenno` is deployed, secret-matched, domain-mapped, and health-verified, then delete `sanakenno-next` and any stale `next.sanakenno.fi` mapping/DNS record.
- **Explicit Non-Goals:**
  - Provisioning a persistent Turso staging database (can be added in a later spec if libSQL staging parity is needed).
  - Modifying immutable historical specs under `specs/archive/`.
  - Bumping `packages/shared/src/version-history.json` (internal staging CI and naming cleanup).

## 3. Contract & Architecture

- **Version History (`packages/shared/src/version-history.json`):** `Skip (staging CI previews & legacy next naming cleanup)`

### 3.1 Staging Edge Middleware & `next.sanakenno.fi` Removal (`packages/server/src/edge-middleware.ts`, `packages/server/src/index.ts`)

- Remove `'next.sanakenno.fi'` from `REDIRECT_HOSTS` (keep `'www.sanakenno.fi'`) and update JSDoc comments to match.
- Add `isStagingEnv(appEnv?: string): boolean` returning `appEnv?.trim().toLowerCase() === 'staging'`.
- Add `createEdgeMiddleware(appEnv: string | undefined = process.env.APP_ENV): MiddlewareHandler` and keep `edgeMiddleware` delegating to it (or thread optional `appEnv: string | undefined = process.env.APP_ENV` into `createEdgeMiddleware`, `createServerApp`, and `createMaintenanceApp` so tests pass `appEnv` explicitly without mutating global `process.env`).
- When `isStagingEnv(appEnv)` is true:
  - Emit `X-Robots-Tag: noindex, nofollow` on all responses (HTML, API, static assets, 404, and maintenance responses).
  - Serve `GET /robots.txt` returning `200` with `Content-Type: text/plain; charset=utf-8`, `Cache-Control: no-store`, and body `User-agent: *\nDisallow: /\n`.
- When `isStagingEnv(appEnv)` is false (production/default): omit `X-Robots-Tag` and preserve existing static/not-found behavior for `/robots.txt`.

### 3.2 GitHub Actions Per-PR Staging Previews & Production `sanakenno` Rename (`.github/workflows/ci-web.yml`)

- Update `on.pull_request` to `branches: [main]` with `types: [opened, synchronize, reopened, closed]`.
- Guard the `check` job with `if: github.event_name != 'pull_request' || github.event.action != 'closed'`.
- Add **`preview` job**:
  - `needs: [check]`
  - `if: github.event_name == 'pull_request' && github.event.action != 'closed' && github.event.pull_request.head.repo.full_name == github.repository`
  - `permissions: { contents: read, pull-requests: write }`
  - Per-PR concurrency group (`preview-sanakenno-pr-${{ github.event.pull_request.number }}`, `cancel-in-progress: true`).
  - Authenticates via `GCP_SA_KEY`, sets up Cloud SDK, and deploys `sanakenno-staging` (`europe-north1`, `--source .`, `--allow-unauthenticated`, `--memory 512Mi`, `--cpu 1`, `--cpu-boost`, `--min-instances 0`, `--max-instances 1`, `--tag "pr-${PR_NUM}"`, `--set-env-vars APP_ENV=staging,SEED_ON_BOOT=true,GIT_COMMIT=${PR_SHA}` — zero Turso or Resend secrets).
  - Resolves the PR's dedicated tagged HTTPS URL dynamically via `gcloud run services describe sanakenno-staging --region europe-north1 --format=json` piped to `jq -r --arg tag "pr-${PR_NUM}" '.status.traffic[]? | select(.tag == $tag) | .url' | head -n 1` so parallel agent PRs each keep their own non-clobbered URL while `staging.sanakenno.fi` (once mapped) serves the latest deployed revision.
  - Verifies `${PREVIEW_URL}/api/health` returns `"status":"ok"` and `"engine":"kysely-sqlite"`, `${PREVIEW_URL}/commit.txt` matches the PR head SHA, and headers include `X-Robots-Tag: noindex, nofollow`.
  - Upserts a single sticky PR comment identified by `<!-- sanakenno-staging-preview -->` via `gh` containing the clickable per-PR preview URL, `https://staging.sanakenno.fi` note, commit SHA, and ephemeral-SQLite reset notice.
- Add **`cleanup-preview` job**:
  - `if: github.event_name == 'pull_request' && github.event.action == 'closed' && github.event.pull_request.head.repo.full_name == github.repository`
  - Authenticates via `GCP_SA_KEY` and removes the closed PR's traffic tag from `sanakenno-staging` (`gcloud run services update-traffic sanakenno-staging --region europe-north1 --remove-tags "pr-${PR_NUM}" || true`).
- Update **`deploy` (production) job**:
  - Rename concurrency group `deploy-sanakenno-next` → `deploy-sanakenno-prod`.
  - Deploy directly to Cloud Run production service **`sanakenno`** (`gcloud run deploy sanakenno ...`) — zero `sanakenno-next` strings or fallbacks left in the workflow.
  - Preserve production secret continuity: if the curator confirms the Secret Manager secret name for `RESEND_API_KEY` at approval time, mount it explicitly via `--update-secrets`; otherwise keep `--update-env-vars` / existing Turso `--update-secrets` intact and require the §3.4 human cutover checklist to copy every manually attached secret/env var from `sanakenno-next` onto `sanakenno` before remapping domains.
  - Resolve the production service URL dynamically via `gcloud run services describe sanakenno --region europe-north1 --format='value(status.url)'` instead of hardcoding `https://sanakenno-next-712588936092.europe-north1.run.app/api/health`, and verify both `${PROD_URL}/api/health` (`"status":"ok"`, `"engine":"kysely-libsql"`) and `https://sanakenno.fi/commit.txt`.

### 3.3 Legacy `next` Cleanup Across Code, Tests & Docs

- **`package.json`:** Rename `"name": "sanakenno-next"` → `"name": "sanakenno"`.
- **`scripts/create-admin.ts`:** Update header comment from `sanakenno-next` → `sanakenno`.
- **`PROJECT_MAP.md` & `README.md`:** Update `edge-middleware.ts` (`www -> sanakenno.fi`, staging `X-Robots-Tag` and `/robots.txt`) and CI workflow descriptions (`sanakenno-staging` per-PR previews + `sanakenno` prod deploy); keep zero changelog prose.
- **`tests/architecture.test.ts`:** Assert that legacy `sanakenno-next` and `next.sanakenno.fi` strings do not appear in any active repo file: `package.json`, `PROJECT_MAP.md`, `README.md`, `scripts/`, `packages/`, `.agents/`, or `.github/workflows/ci-web.yml` (preserving `specs/archive/` untouched).

### 3.4 Manual / External Steps (Required Human GCP / DNS Cutover & Agent Handoff Mandate)

Because Remote Agent VMs do not hold GCP admin or DNS registrar credentials, the executing agent **MUST** emit an **`Action Required (GCP / DNS):`** checklist with exact copy-paste commands in **both** the GitHub PR description and the 1-Screen Curation Brief (`curate-accept` / `AGENTS.md` Law 5) covering these 4 steps:

1. **Inspect existing env vars & Secret Manager secrets on `sanakenno-next`** (before/during cutover so `RESEND_API_KEY` and any other manually attached secrets are not dropped on `sanakenno`):
   ```sh
   gcloud run services describe sanakenno-next --region europe-north1 --format="yaml(spec.template.spec.containers[0].env)"
   ```
2. **After merging Spec 74 (when CI creates the `sanakenno` service):**
   - Attach any manually mounted secrets/env vars reported in Step 1 (for example `RESEND_API_KEY`) onto `sanakenno` via `gcloud run services update sanakenno --region europe-north1 --update-secrets=...`.
   - Remap custom domains `sanakenno.fi` and `www.sanakenno.fi` in Cloud Run Domain Mappings from `sanakenno-next` → `sanakenno`.
   - Re-run the `deploy` workflow verification job if `https://sanakenno.fi/commit.txt` timed out before the domain remap completed.
3. **Verify & retire `sanakenno-next` / `next.sanakenno.fi`:**
   - Verify `https://sanakenno.fi/api/health` (`"engine":"kysely-libsql"`) and `https://sanakenno.fi/commit.txt`.
   - Delete the retired Cloud Run service:
     ```sh
     gcloud run services delete sanakenno-next --region europe-north1
     ```
   - Remove any leftover `next.sanakenno.fi` Cloud Run domain mapping and DNS record at the registrar.
4. **Optional vanity staging subdomain (`staging.sanakenno.fi`):**
   - Map `staging.sanakenno.fi` → `sanakenno-staging` in Cloud Run Domain Mappings and add the DNS record at the registrar. (Per-PR `https://pr-<N>---sanakenno-staging-...run.app` preview URLs work immediately beforehand.)

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [ ] **Integration (`tests/integration/edge-middleware.test.ts`):** Verify `www.sanakenno.fi` 302-redirects to `https://sanakenno.fi` while `next.sanakenno.fi` does not; verify `appEnv = 'staging'` serves `200` on `staging.sanakenno.fi` and `*.run.app` with `X-Robots-Tag: noindex, nofollow` across HTML/API/assets/404/maintenance and returns `User-agent: *\nDisallow: /\n` on `GET /robots.txt`; verify production (`appEnv` unset / `'production'`) omits `X-Robots-Tag`.
- [ ] **Architecture Fitness (`tests/architecture.test.ts`):** Verify absence of legacy `sanakenno-next` and `next.sanakenno.fi` across active repo files (`package.json`, `PROJECT_MAP.md`, `README.md`, `scripts/`, `packages/`, `.agents/`, `.github/workflows/ci-web.yml`).

### Visual & Mechanical Gate

- [ ] **Mechanical Gate:** `pnpm run check:agent` passes 100%
