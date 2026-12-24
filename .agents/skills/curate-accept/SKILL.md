---
name: curate-accept
description: Finalize a slice after passing pnpm check:agent and critic-audit — update PROJECT_MAP.md, archive the spec, commit on the feature/queue branch, push, and open/update a GitHub PR with preview and manual-ops handoff.
---

# Curate Accept / Branch & PR Ship Slice

Used automatically at Step 5 of `execute-spec` (after `pnpm run check:agent` + `critic-audit` `VERDICT: PASS`) or manually when a single spec is finalized.

## Steps

1. Flip `Status: shipped` in `specs/NN-<slug>.md`, move the spec file to `specs/archive/NN-<slug>.md`, and update `specs/00-backlog.md` (status `shipped` and `archive/` link).
2. Update `PROJECT_MAP.md` if new feature slices, endpoints, scripts, configs, or data flows were added (remember single-ownership and zero changelog prose from `AGENTS.md`).
3. Verify `packages/shared/src/version-history.json` matches the spec's `Version History` directive (updated during `execute-spec` Step 2; if finalizing a direct non-queued change with player-facing impact, check `TZ=Europe/Helsinki date +%Y-%m-%d` and append to today's entry if one exists or prepend a new `{ version, date, changes }` entry following `PROJECT_MAP.md` Invariant #7 — max one version per calendar day). Keep workspace `package.json` versions at `0.1.0`.
4. Run `pnpm run check:agent` one final time from the repository root to verify docs, formatting, architecture fitness, tests, build, and spec sync.
5. Commit the finalized slice cleanly on the **feature or queue branch** (`spec/NN-<slug>` or `spec/NN-MM-queue`) with an atomic Conventional Commit (`feat: ...`, `fix: ...`, `refactor: ...`, or `chore: ...`). **Never push directly to `main`** (pushes to `main` auto-deploy to production Cloud Run).
6. Once the target spec or queue batch is committed:
   - Push the branch with `git push -u origin <branch>` and open or update a GitHub PR against `main` via `gh pr create` (which triggers CI `check` without triggering production deploy).
   - If `gh` or remote push is unavailable (or the user explicitly requested local-only), leave the branch ready locally and print the exact `git push` command.
7. Include in **both** the GitHub PR description and the 1-Screen Curation Brief:
   - **`Preview / PR:`** link to the PR (and the live `http://localhost:5173` Remote Preview when started for a UI slice).
   - **`Action Required (Manual Ops):`** exact copy-paste commands/checklist whenever any shipped spec in the PR declares manual human steps (GCP, DNS, Secret Manager, or external actions). Omit this section when no manual steps exist.
