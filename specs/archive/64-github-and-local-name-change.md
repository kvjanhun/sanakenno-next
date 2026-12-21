# Spec 64: GitHub Repository & Local Workspace Name Alignment

Status: shipped
Branch: spec/64-github-and-local-name-change

## 1. Objective

Update active repository links, agent skill directory paths, and workspace layout documentation from `sanakenno-next` to `sanakenno.fi` following the GitHub repository rename (`kvjanhun/sanakenno.fi`) and local workspace folder rename (`/Users/erezac/Projects/sanakenno.fi`), while preserving `sanakenno-next` identifiers for Cloud Run deployment, internal package metadata, and historical spec archives.

## 2. Invariants & Non-Goals

- **Preserved Invariants:**
  - **Cloud Run Deployment Continuity:** `.github/workflows/ci-web.yml` (`deploy-sanakenno-next`, `gcloud run deploy sanakenno-next`, and the `sanakenno-next-712588936092.europe-north1.run.app/api/health` probe) and `tests/integration/edge-middleware.test.ts` remain untouched because the live Google Cloud Run service is still named `sanakenno-next`.
  - **Documentation Single-Ownership & Present-Tense Rule:** `PROJECT_MAP.md` states current truth (`sanakenno.fi` / `sanakenno.fi/`) with zero changelog prose (`"was renamed"`, `"previously"`, `"used to"`), enforced by `tests/architecture.test.ts`.
  - **Immutable Historical Archive:** Shipped specs under `specs/archive/*` remain untouched point-in-time records.
  - **Finnish UI / English Code & <500-Line Cap.**
- **Explicit Non-Goals:**
  - Renaming the Google Cloud Run service (`sanakenno-next`) or changing `.run.app` health-check URLs.
  - Renaming internal root `package.json` `"name": "sanakenno-next"`, `@sanakenno/*` workspace package scopes, or `scripts/create-admin.ts` internal comments.
  - Editing any files in `specs/archive/*`.

## 3. Contract & Architecture

- **Frontend Slice (`@sanakenno/web`):**
  - `packages/web/src/features/modals/SettingsModal.tsx`: Update the footer GitHub anchor `href` from `"https://github.com/kvjanhun/sanakenno-next"` to `"https://github.com/kvjanhun/sanakenno.fi"` (keeping visible link text `"GitHub"` and attributes unchanged).
- **Agent Skills (`.agent/skills/`):**
  - `.agent/skills/execute-spec/SKILL.md`: Replace all occurrences of `/Users/erezac/Projects/sanakenno-next` with `/Users/erezac/Projects/sanakenno.fi` so standalone `pnpm --dir ...` commands target the renamed local workspace folder.
  - `.agent/skills/curate-accept/SKILL.md`: Replace `/Users/erezac/Projects/sanakenno-next` with `/Users/erezac/Projects/sanakenno.fi`.
- **Workspace Documentation (`PROJECT_MAP.md`):**
  - Update line 3 (`what exists in \`sanakenno.fi\``) and line 8 (`sanakenno.fi/` root directory in the workspace layout tree).
- **Local Toolchain Shim Refresh:**
  - Run `pnpm install --frozen-lockfile` so `node_modules/.bin/*` wrapper scripts regenerate their `NODE_PATH` entries for `/Users/erezac/Projects/sanakenno.fi` without modifying `pnpm-lock.yaml`.

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [x] **Architectural Fitness (`tests/architecture.test.ts`):**
  - Extend the `.agent/skills/*/SKILL.md` guardrail test (`validates .agent/skills/*/SKILL.md frontmatter...`) to assert no skill file contains the stale `/sanakenno-next` directory path (`expect(content).not.toContain('/sanakenno-next')`).
- [x] **UI Component (`tests/unit/Modals.test.tsx`):**
  - In the existing `SettingsModal` footer card test (`toggles PrivacySection <details> natively and houses privacy, footer links, and licenses in one card`), assert `screen.getByRole('link', { name: 'GitHub' })` has `href="https://github.com/kvjanhun/sanakenno.fi"`.

### Visual & Mechanical Gate

- [x] **Visual Inspection (`pnpm run screenshot settings`):** Inspect 390px mobile and 1280px desktop `SettingsModal` screenshots via `read_file` to confirm the footer card renders cleanly.
- [x] **Mechanical Gate:** `pnpm install --frozen-lockfile` produces zero lockfile diff and `pnpm run check:agent` passes 100%.
