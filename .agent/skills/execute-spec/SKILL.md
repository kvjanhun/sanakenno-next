---
name: execute-spec
description: Autonomously implement all approved specs in specs/00-backlog.md back-to-back without git command prompts or shell chaining.
---

# Execute Spec Queue (Continuous Autonomous Loop)

Precondition: One or more specs in `specs/00-backlog.md` have `Status: approved`.

## Terminal & Autonomy Rules (Zero Prompt Friction)

1. **Track Progress Cleanly:** Update `Status: in-progress` -> `Status: shipped` in `specs/NN-<slug>.md` and `specs/00-backlog.md` using `edit_file`. When finalizing a slice, move the shipped spec to `specs/archive/` and update its link in `specs/00-backlog.md`.
2. **Never Chain Shell Commands (`&&`, `;`, `|`):** Prefix-based "Always Allow" in the IDE is disabled whenever a command contains `&&`, `;`, `|`, `$()`, or inline env vars. Always execute one standalone command per `run_command` call:
   - `pnpm --dir /Users/erezac/Projects/sanakenno.fi run format`
   - `pnpm --dir /Users/erezac/Projects/sanakenno.fi run check:agent`
   - `pnpm --dir /Users/erezac/Projects/sanakenno.fi run screenshot` (pass area/modal filters e.g. `settings sync`, `archive`, `stats`, `rules`, `clues`, `announcements` when specific UI surfaces are touched)
3. **Spec Precedence (Newer Wins):** Always implement the active `specs/NN-<slug>.md` against `PROJECT_MAP.md` and `main`. Never resurrect superseded requirements from `specs/archive/*`.

## For Each `approved` Spec (`specs/NN-<slug>.md`):

1. **Mark `in-progress`:** Use `edit_file` to set `Status: in-progress` in `specs/NN-<slug>.md` and `specs/00-backlog.md`.
2. **Implement Vertical Slice & Tests:** Write code and create/update the tests listed under `## 4` (`New / Updated Tests`) using `write_file` / `edit_file` following `AGENTS.md` boundaries. Exercise real boundaries (real Hono + Zod, in-memory Kysely SQLite, RTL user flows) and never add tautological mocks or CSS/HTML string checks. If the spec's `Version History` directive is player-facing, update `packages/shared/src/version-history.json` now (before screenshots and `critic-audit`) enforcing max one version per `Europe/Helsinki` calendar day: if `VERSION_HISTORY[0].date` already equals today's `Europe/Helsinki` `YYYY-MM-DD`, list/merge the approved Finnish bullets under `VERSION_HISTORY[0].changes` without incrementing `version` (up to 10 bullets); otherwise prepend a new `{ version, date, changes }` with the next contiguous `YYYY.M.N`.
3. **Visual & Mechanical Gate:** If UI/CSS or screenshot scripts were touched, run `pnpm --dir /Users/erezac/Projects/sanakenno.fi run screenshot` (with matching area/modal filters if modals or specific panels changed) and inspect `.screenshots/mobile.png`, `.screenshots/desktop.png`, and any targeted modal/area PNGs with `read_file`. Run `pnpm --dir /Users/erezac/Projects/sanakenno.fi run format` and `pnpm --dir /Users/erezac/Projects/sanakenno.fi run check:agent` as separate single commands. Fix any failures.
4. **Independent Critic Audit:** Invoke a read-only `research` subagent (`critic-audit`) using only `read_file` (never `run_command`). Fix any blocker findings.
5. **Finalize (`curate-accept`) & Advance Immediately:** Set `Status: shipped` in `specs/NN-<slug>.md`, move `specs/NN-<slug>.md` to `specs/archive/NN-<slug>.md`, verify `packages/shared/src/version-history.json` matches the spec's `Version History` directive, update `specs/00-backlog.md` and `PROJECT_MAP.md`, re-run `pnpm --dir /Users/erezac/Projects/sanakenno.fi run check:agent`, commit cleanly on `main`, and immediately start the next `approved` spec without stopping.
