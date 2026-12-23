---
name: spec-next
description: Draft or refine the next spec in specs/ from specs/00-backlog.md and pause for human approval before any implementation begins.
---

# Spec Next

Use this skill when preparing the next unit of work in `specs/`.

## Process

1. **Read `specs/00-backlog.md`** to identify the next `pending` or `draft` spec (or the specific spec requested by the user).
2. **Inspect current truth (`PROJECT_MAP.md` & `main` tests/code):** Treat `PROJECT_MAP.md`, active `specs/NN-*.md` files, and current tests on `main` as authoritative. Never back-port or re-introduce superseded details from `specs/archive/*` (newer specs and commits on `main` always win over archived specs).
3. **Write or update `specs/NN-<slug>.md`** using `specs/TEMPLATE.md` with `Status: draft`. Always populate the `Version History` field under `## 3` (`Skip (...)`, `Player-facing (Finnish bullets):`, or `Amend current entry:` following `PROJECT_MAP.md` Invariant #7 — never hardcoding `YYYY.M.N` or date; max one version per `Europe/Helsinki` calendar day is resolved automatically at execution time) so the human curator can review the Finnish copy at sign-off. Under `## 4`, include only concrete new or updated tests worth writing (non-trivial logic, API contracts/failure paths, stateful UI flows, or bug regressions) and drop inapplicable layers—never prescribe filler tests for styling, static copy, or compiler-checked types.
4. **Stop for approval:** Present a concise summary of the spec and any open questions (or suggest `/grill-me` if requirements need interactive refinement). Never write feature code while status is `draft`.
5. When the user approves, set `Status: approved` in both the spec file and `specs/00-backlog.md`.
