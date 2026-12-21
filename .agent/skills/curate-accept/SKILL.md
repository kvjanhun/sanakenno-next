---
name: curate-accept
description: Finalize a slice after passing pnpm check:agent and critic-audit — update PROJECT_MAP.md, mark spec as shipped, archive it in specs/archive/, and create an atomic Conventional Commit on main.
---

# Curate Accept / Auto-Ship Slice

Used either automatically at Step 5 of `execute-spec` (after `pnpm run check:agent` + `critic-audit` `VERDICT: PASS`) or manually when a single spec was paused in `ready-for-curation`.

## Steps

1. Flip `Status: shipped` in `specs/NN-<slug>.md`, move the spec file to `specs/archive/NN-<slug>.md`, and update `specs/00-backlog.md` (status `shipped` and `archive/` link).
2. Update `PROJECT_MAP.md` if new feature slices, endpoints, scripts, or data flows were added (remember single-ownership and "Documentation is not a journal" from `AGENTS.md`).
3. If the finalized spec includes player-facing changes, prepend a new Finnish `{ version, date, changes }` entry (no `title` field) to `packages/shared/src/version-history.json` using the current `Europe/Helsinki` `YYYY-MM-DD` date and next contiguous `YYYY.M.N` version for that month (skip pure admin, infrastructure, refactor, test, or chore slices). Write concise, player-facing Finnish bullets: clear and informative for new features, brief for small tweaks/fixes, without implementation details.
4. Run `pnpm --dir /Users/erezac/Projects/sanakenno.fi run check:agent` one final time to verify docs, formatting, architecture fitness, tests, and spec sync.
5. Commit the finalized slice cleanly on `main` with an atomic Conventional Commit (`feat: ...`, `fix: ...`, `refactor: ...`, or `chore: ...`). Never push to remote unless explicitly requested.
