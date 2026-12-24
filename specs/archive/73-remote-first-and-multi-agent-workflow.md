# Spec 73: Remote-First Agent Workflow, Parallel Branches & Native Preview

Status: shipped
Branch: spec/73-remote-first-and-multi-agent-workflow
Execution: sequential

## 1. Objective

Align repository skills, environment bootstrap, agent operating rules, and Vite dev-server config so Sanakenno 2.0 develops seamlessly in both Antigravity Remote Agents (cloud Linux VMs) and Local mode, supports conflict-safe multi-agent parallel execution via per-spec branches/PRs, and enables zero-local-pull trial and review via native Antigravity Remote Previews (`http://localhost:5173`) and GitHub PRs (which receive automated Cloud Run staging preview URLs in Spec 74).

## 2. Invariants & Non-Goals

- **Preserved Invariants:**
  - **Single-Ownership Documentation (`AGENTS.md` §4):** Workflow rules live in `AGENTS.md` and `.agents/skills/*`; current architecture and domain invariants live in `PROJECT_MAP.md`. No changelog prose (`used to`, `no longer`, `previously`, `was moved`, `was renamed`) in `PROJECT_MAP.md` or `README.md`, and `specs/archive/` remains immutable.
  - **Production Deploy Safety:** `.github/workflows/ci-web.yml` deploys to Cloud Run only on `push` to `main`. Agents must never push directly to `main` or point unmerged PR previews at production Turso.
  - **Public CalVer Invariant #7:** `packages/shared/src/version-history.json` enforces at most one version per `Europe/Helsinki` calendar day, and workspace `package.json` files stay at `0.1.0`.
  - **Mechanical Guardrails:** Every source, script, and test file stays under 500 lines and `tests/architecture.test.ts` passes 100%.
- **Explicit Non-Goals:**
  - Changing application runtime architecture, DB layer, API routes, or the Cloud Run deployment pipeline (staging previews are covered in Spec 74).
  - Putting production Turso credentials into Remote Agent VMs.
  - Bumping `packages/shared/src/version-history.json` (internal agent workflow and tooling slice).
  - Dropping `CLAUDE.md` or `GEMINI.md` symlinks (both kept intact).

## 3. Contract & Architecture

- **Version History (`packages/shared/src/version-history.json`):** `Skip (internal agent workflow, skills & dev-server config)`

### 3.1 Remote Discovery & Environment Bootstrap

- **Skills migration:** Move `.agent/skills/{spec-next,execute-spec,critic-audit,curate-accept}/SKILL.md` to `.agents/skills/<name>/SKILL.md` and remove `.agent/` so both Antigravity Remote Agents and Local mode auto-discover repository skills.
- **Environment bootstrap (`.agents/environment.json`):** Add a Prettier-formatted `.agents/environment.json` with:
  ```json
  {
    "install": "pnpm install --frozen-lockfile"
  }
  ```
  so fresh Remote VMs automatically install workspace dependencies and native addons (`better-sqlite3`, `argon2`) before Turn 1.
- **Container & build ignore files:** Add `.agents` to `.dockerignore` and `.gcloudignore` so agent configs are excluded from Cloud Build and Docker build contexts.

### 3.2 Multi-Agent Spec Planning & Independence Rules (`specs/TEMPLATE.md`, `.agents/skills/spec-next/SKILL.md`, `specs/00-backlog.md`)

- **`specs/TEMPLATE.md`:**
  - Add `Execution: isolated | sequential` (plus optional `Depends on: Spec MM` when `sequential`) directly below `Branch:`.
  - Remove the stale `Reference (1.0): <paths in /Users/erezac/Projects/sanakenno if applicable>` header line.
  - Add an optional `Manual / External Steps (if any)` note under `## 3` so specs requiring human GCP, DNS, secret, or external actions declare them explicitly.
- **`.agents/skills/spec-next/SKILL.md`:**
  - When drafting a set of specs, evaluate independence and assign each spec a unique `Branch: spec/NN-<slug>` plus `Execution: isolated` **only** when the specs touch disjoint feature slices/files **and** at most one adds a DB migration (`packages/server/src/db/async-migrations.ts`); otherwise mark `Execution: sequential` with `Depends on: Spec MM`.
  - Document the merge-order rebase rule for shared tracking files (`specs/00-backlog.md`, `PROJECT_MAP.md`, and `packages/shared/src/version-history.json` — coalescing same-day `Europe/Helsinki` bullets under the existing daily entry up to 10 bullets when a second parallel PR rebases onto `main`).
  - Document the recommended Antigravity multi-agent setup: one Remote conversation per `isolated` spec (or Local App **New Worktree Mode**), reserving `/swarm` for splitting a single large spec across cooperating workers.
- **`specs/00-backlog.md`:**
  - Update the intro paragraph (line 3) to reflect both sequential queue execution and parallel `isolated` branch/PR execution.

### 3.3 Portable Execution, Branch/PR Shipping & Native Preview (`AGENTS.md`, `.agents/skills/{execute-spec,critic-audit,curate-accept}/SKILL.md`, `packages/web/vite.config.ts`)

- **Portable commands:** Remove all hardcoded `--dir /Users/erezac/Projects/sanakenno.fi` flags from `.agents/skills/execute-spec/SKILL.md` and `.agents/skills/curate-accept/SKILL.md`; use plain `pnpm run ...` commands from the repository root.
- **Tool-agnostic instructions:** Replace IDE-specific tool names (`read_file`, `edit_file`, `write_file`) with tool-agnostic wording (for example, file viewer / file editing tools, read-only inspection without shell or git) across `AGENTS.md`, `.agents/skills/execute-spec/SKILL.md`, and `.agents/skills/critic-audit/SKILL.md`.
- **Timezone safety:** Add an explicit `TZ=Europe/Helsinki date +%Y-%m-%d` check in `.agents/skills/execute-spec/SKILL.md` before updating `packages/shared/src/version-history.json` so UTC Remote VMs never stamp the wrong calendar day.
- **Scoped execution modes (`AGENTS.md` Law 2 & `.agents/skills/execute-spec/SKILL.md`):**
  - **Targeted / `isolated` spec execution:** Check out `Branch: spec/NN-<slug>` from `origin/main` and implement **only** that spec (never absorb other `approved` specs from `specs/00-backlog.md`).
  - **Sequential queue execution:** When asked to execute the approved queue, run sequential `approved` specs continuously on one queue branch (`spec/NN-<slug>` for a single spec, or `spec/NN-MM-queue` for a multi-spec batch) with one atomic commit per spec.
- **Branch + PR shipping & zero-local-pull verification (`AGENTS.md` Laws 3/5 & `.agents/skills/curate-accept/SKILL.md`):**
  - Never push directly to `main`. Commit finalized slices on the feature or queue branch, push with `git push -u origin <branch>`, and automatically open or update a GitHub PR with `gh pr create` — triggering CI `check` (and automated staging preview URLs in Spec 74) without triggering production Cloud Run `deploy`. If `gh` or remote push is unavailable (or the user requested local-only), keep the branch ready locally and print the exact `git push` command.
  - For UI-touching slices in Remote mode, start `pnpm run dev` as a background daemon (`IsDaemon: true`) after `check:agent` and `screenshot` pass and provide an actionable `http://localhost:5173` preview link (always the Vite dev server on `:5173`, **not** the compiled Hono server on `:3001`, because Hono's `X-Frame-Options: DENY` and `frame-ancestors 'none'` block iframe previews) so the curator can try the live app directly inside Antigravity App, Web, or Mobile without pulling locally.
  - Add a mandatory `Preview / PR:` line to the 1-Screen Curation Brief (`AGENTS.md` Law 5) linking the GitHub PR (where automated Cloud Run staging preview URLs appear once Spec 74 lands) and noting the live Antigravity Remote Preview (`http://localhost:5173`) when running; local `gh pr checkout` remains purely optional rather than a required gate.
  - Require an **`Action Required (Manual Ops):`** section in both the PR description and the 1-Screen Curation Brief (`AGENTS.md` Law 5 & `.agents/skills/curate-accept/SKILL.md`) whenever the shipped spec includes manual human steps (GCP, DNS, Secret Manager, or external actions), providing exact copy-paste commands / checklist items; omit the section when there are none.
- **Vite Remote Preview compatibility (`packages/web/vite.config.ts`):**
  - Add `allowedHosts: true` under `server` so Antigravity Remote Preview proxies never hit Vite host-header rejections.

### 3.4 Mechanical Guardrails (`tests/architecture.test.ts`, `PROJECT_MAP.md`)

- **`tests/architecture.test.ts`:**
  - Update the skill validation test to scan `.agents/skills/*/SKILL.md` instead of `.agent/skills/*/SKILL.md`.
  - Fail if legacy `.agent/skills` still exists.
  - Forbid hardcoded `/Users/` paths in `.agents/skills/*/SKILL.md` and `specs/TEMPLATE.md`.
  - Validate `.agents/environment.json` parses as JSON and defines a non-empty string `install` field.
  - Enforce `^Execution:\s*(isolated|sequential)$` on active (non-archived) specs in `specs/NN-*.md` while keeping historical `specs/archive/*.md` exempt.
- **`PROJECT_MAP.md`:**
  - Update the workspace layout block to document `.agents/` (`skills/`, `environment.json`) cleanly with zero changelog prose.

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [ ] **Architecture Fitness (`tests/architecture.test.ts`):** Verify `.agents/skills/*/SKILL.md` frontmatter, absence of legacy `.agent/skills` and hardcoded `/Users/` paths (in skills and `specs/TEMPLATE.md`), valid `.agents/environment.json` with a non-empty `install` string, and `Execution: isolated | sequential` headers on active non-archived specs while exempting `specs/archive/*`.

### Visual & Mechanical Gate

- [ ] **Mechanical Gate:** `pnpm run check:agent` passes 100%
