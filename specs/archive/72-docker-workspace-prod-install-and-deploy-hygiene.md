# Spec 72: Workspace-Safe Docker Production Install & Cloud Build Credential Ignore

Status: shipped
Branch: spec/72-docker-workspace-prod-install-and-deploy-hygiene

## 1. Objective

Fix the Cloud Run startup crash (`ERR_MODULE_NOT_FOUND: Cannot find package '@hono/node-server'`) caused by non-workspace-aware `pnpm prune --prod` in `Dockerfile`, exclude temporary `google-github-actions/auth` credential files (`gha-creds-*.json`) from Cloud Build uploads and Docker contexts, and enforce both invariants mechanically in `tests/architecture.test.ts`.

## 2. Invariants & Non-Goals

- **Preserved Invariants:**
  - **Compiled Node 22 Production Container (`PROJECT_MAP.md` Invariant #3):** The `runtime` stage runs `node packages/server/dist/index.js` on `node:22-alpine` with zero Corepack, `pnpm`, `tsx`, or C++ build toolchain (`python3`, `make`, `g++`), keeping all `@sanakenno/server` and `@sanakenno/shared` production dependencies (including native `argon2` and `better-sqlite3` addons) intact while stripping `devDependencies`.
  - **CalVer Unchanged (`PROJECT_MAP.md` Invariant #7):** Infrastructure/deployment fixes do not bump `packages/shared/src/version-history.json`; `APP_VERSION` remains `2026.12.5` and workspace `package.json` versions stay `0.1.0`.
- **Explicit Non-Goals:**
  - Changing `.github/workflows/ci-web.yml` deploy flags, Cloud Run service sizing, or server application code.

## 3. Contract & Architecture

- **Production Container (`Dockerfile`):**
  - Replace `CI=true pnpm prune --prod` at the end of the `build` stage compile step with workspace-aware `CI=true pnpm install --prod --frozen-lockfile`. Unlike `pnpm prune` (which evaluates only the root `package.json` and strips workspace subpackage dependencies from `/app/node_modules/.pnpm`), `CI=true pnpm install --prod --frozen-lockfile` evaluates all workspace projects against the local pnpm store, removing all `devDependencies` while keeping `packages/server/node_modules/*`, `packages/shared/node_modules/*`, and native addon binaries valid for the `runtime` stage `COPY --from=build` layers.
- **Source Upload & Build Context Hygiene (`.gcloudignore`, `.dockerignore`):**
  - Add `gha-creds-*.json` to both `.gcloudignore` and `.dockerignore` so temporary service-account key files written by `google-github-actions/auth@v2` in the GitHub Actions workspace are never uploaded to Cloud Build's GCS source bucket or sent into the Docker build context.
- **Architectural Fitness Guardrail (`tests/architecture.test.ts`):**
  - Add a test asserting that `Dockerfile` never uses `pnpm prune`, runs `pnpm install --prod --frozen-lockfile`, and copies `/app/node_modules`, `/app/packages/shared/node_modules`, and `/app/packages/server/node_modules` into the `runtime` stage, and that both `.gcloudignore` and `.dockerignore` ignore `gha-creds-*.json`.
- **Version History (`packages/shared/src/version-history.json`):** `Skip (internal / infra / deploy fix)`

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [x] **Unit / Architecture (`tests/architecture.test.ts`):** Verify `Dockerfile` forbids `pnpm prune`, requires workspace-safe `pnpm install --prod --frozen-lockfile` + runtime `node_modules` copies, and requires `gha-creds-*.json` in both `.gcloudignore` and `.dockerignore`.

### Visual & Mechanical Gate

- [x] **Mechanical Gate:** `pnpm run check:agent` passes 100% (including `tests/integration/compiled-server-boot.test.ts`).
