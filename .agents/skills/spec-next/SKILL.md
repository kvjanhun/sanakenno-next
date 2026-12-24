---
name: spec-next
description: Draft or refine specs in specs/ from specs/00-backlog.md, evaluate parallel independence, and pause for human approval before implementation begins.
---

# Spec Next

Use this skill when preparing the next unit or batch of work in `specs/`.

## Process

1. **Read `specs/00-backlog.md`** to identify the next `pending` or `draft` spec (or the specific specs requested by the user).
2. **Inspect current truth (`PROJECT_MAP.md` & `main` tests/code):** Treat `PROJECT_MAP.md`, active `specs/NN-*.md` files, and current tests on `main` as authoritative. Never back-port or re-introduce superseded details from `specs/archive/*` (newer specs and commits on `main` always win over archived specs).
3. **Evaluate multi-agent independence:** When drafting a set of specs, assign each spec a unique `Branch: spec/NN-<slug>` and set `Execution:` explicitly:
   - Use `Execution: isolated` **only** when the specs touch disjoint feature slices/files **and** at most one adds a DB migration (`packages/server/src/db/async-migrations.ts`).
   - Otherwise set `Execution: sequential` and add `Depends on: Spec MM`.
   - **Recommended Antigravity multi-agent setup:** Run one Remote Agent conversation per `isolated` spec (or **New Worktree Mode** locally in the Antigravity App). Reserve `/swarm` for splitting a single large spec across cooperating workers.
   - **Shared tracking file rebase rule:** When parallel `isolated` PRs merge into `main`, rebase the next PR onto `origin/main` and reconcile shared tracking files (`specs/00-backlog.md`, `PROJECT_MAP.md`, and `packages/shared/src/version-history.json` — coalescing same-day `Europe/Helsinki` bullets under today's existing daily entry up to 10 bullets rather than incrementing `N`).
4. **Write or update `specs/NN-<slug>.md`** using `specs/TEMPLATE.md` with `Status: draft`:
   - Always populate `Version History` under `## 3` (`Skip (...)`, `Player-facing (Finnish bullets):`, or `Amend current entry:` following `PROJECT_MAP.md` Invariant #7 — never hardcoding `YYYY.M.N` or date; max one version per `Europe/Helsinki` calendar day is resolved automatically at execution time).
   - If the spec requires human GCP, DNS, Secret Manager, or external steps, include a `Manual / External Steps` section under `## 3` so executing agents surface them clearly in the PR and Curation Brief.
   - Under `## 4`, include only concrete new or updated tests worth writing (non-trivial logic, API contracts/failure paths, stateful UI flows, or bug regressions) and drop inapplicable layers—never prescribe filler tests for styling, static copy, or compiler-checked types.
5. **Stop for approval:** Present a concise summary of the spec(s) and any open questions (or suggest `/grill-me` if requirements need interactive refinement). Never write feature code while status is `draft`.
6. When the user approves, set `Status: approved` in both the spec file and `specs/00-backlog.md`.
