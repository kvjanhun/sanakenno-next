---
name: autonomous-loop
description: Run a bounded, Frame-Authorized multi-agent improvement loop (scout, skeptic, builder, verifier) using Antigravity swarm and delivering vetted rounds in a single draft PR. Do not use for normal approved backlog spec execution (use execute-spec instead).
---

# Autonomous Multi-Agent Feedback Loop

Use this skill when the curator provides a **Frame** and wants an autonomous, evidence-gated loop (*"propose → challenge → build → verify → repeat"*) delivering vetted improvements in a single **draft PR** (never `main`).

> **Tip:** Start the prompt with `/goal` so Antigravity's built-in stop-hook keeps the loop running across all rounds without yielding early.

## 1. Frame Intake (Defaults Applied When Omitted)

Parse the user's Frame before starting any edits:

1. **Lens (required):** Target focus area (e.g. keyboard/mobile a11y, sync edge cases, query performance). If missing, ask once and stop.
2. **Red lines:** Files, schemas, dependencies, or invariants that must not change (default: preserve all `PROJECT_MAP.md` invariants, no DB migrations, no new dependencies).
3. **Budget:** Default `max_rounds: 3` and early-stop after **2 consecutive `@skeptic` rejections** or `NO_FINDINGS`.
4. **Version History:** Default `Skip` (leave `packages/shared/src/version-history.json` untouched). If the Frame explicitly authorizes player-facing Finnish bullets, check `TZ=Europe/Helsinki date +%Y-%m-%d` and follow `PROJECT_MAP.md` Invariant #7 (max one version per Finnish calendar day, up to 10 bullets).
5. **Delivery:** Create branch `loop/<YYYY-MM-DD>-<slug>` from `origin/main` (using `TZ=Europe/Helsinki date +%Y-%m-%d`), push, and open a **draft PR** via `gh pr create --draft`. Never push to `main` or auto-merge.

## 2. Launch the Native `swarm` (Sequential Rounds)

Explicitly invoke the `swarm` tool to spawn 4 named workers using the default `inherit` workspace mode (do not use parallel edits — only `@builder` modifies files, one round at a time, to avoid file, port, or SQLite collisions):

- **`scout` (read-only):** Inspects code, tests, screenshots, or browser/a11y output strictly within the Frame's Lens. Proposes **at most 1** concrete, evidence-backed improvement per round (citing exact file/line or observable defect) that does **not** appear in the Tried/Rejected Ledger — or emits `NO_FINDINGS`.
- **`skeptic` (read-only):** Independently challenges `@scout`'s proposal **before** any edits occur. Must reply `APPROVE` only if concrete observable proof justifies the change within Red lines; otherwise replies `REJECT (<reason>)` to block speculative churn, style nitpicks, or low-signal refactors.
- **`builder` (write):** Implements the approved single slice cleanly following `AGENTS.md` §2 boundaries and <500-line cohesion, adds real-boundary tests, runs `pnpm run check:agent` (and `pnpm run screenshot <areas>` when UI/CSS changes), and hands off to `@verifier`.
- **`verifier` (read-only, `critic-audit`):** Audits the round's diff, real-boundary tests, and screenshots (when UI/CSS changed) following `.agents/skills/critic-audit/SKILL.md`. Replies `VERDICT: PASS` or `VERDICT: NEEDS_WORK` with concrete blockers.

## 3. Round Execution Protocol & Tried/Rejected Ledger

The coordinator maintains a **Tried/Rejected Ledger** (both accepted commits and rejected proposals with reasons) and posts the active ledger to the board before each round:

1. Ask `@scout` for the single highest-value finding inside the Lens not yet in the ledger. If `NO_FINDINGS`, exit the loop.
2. Ask `@skeptic` to review the proposal against Red lines and the evidence bar:
   - On `REJECT (<reason>)`: append to the ledger, increment consecutive rejections, and exit immediately if consecutive rejections reach **2** (or `round == max_rounds`).
   - On `APPROVE`: reset consecutive rejections and proceed.
3. Instruct `@builder` to implement the slice, add real-boundary tests, run `pnpm run check:agent` (and `pnpm run screenshot <areas>` if UI/CSS changed), and notify `@verifier`.
4. Ask `@verifier` to audit the diff, tests, and any generated PNGs. If `VERDICT: NEEDS_WORK`, allow `@builder` up to **2 self-heal attempts**. If still failing after 2 attempts, revert the round's uncommitted changes, record it in the ledger as rejected (with blocker summary), and advance or stop.
5. On `VERDICT: PASS`, commit the round atomically on `loop/<YYYY-MM-DD>-<slug>` with a Conventional Commit, record it under Accepted in the ledger, and proceed to the next round until `max_rounds` is reached.

## 4. Finalization & Handoff

1. Kill all `swarm` workers once the loop ends.
2. Run one final `pnpm run check:agent` from the repository root (confirm 100% pass and capture exact test counts).
3. Push `loop/<YYYY-MM-DD>-<slug>` with `git push -u origin <branch>` and open a **draft PR** via `gh pr create --draft --base main` listing:
   - Frame (Lens, Red lines, Budget)
   - **Accepted Rounds** (commit SHA, evidence, tests)
   - **Rejected / Reverted Ideas** (with `@skeptic` or `@verifier` reasons)
   - **`Action Required (Manual Ops):`** if any step needs human action (omit when none)
4. If UI/CSS changed in Remote mode, start `pnpm run dev` as a background daemon so the curator can preview `http://localhost:5173` directly (alongside the PR's automated `sanakenno-staging` preview URL).
5. Finish with a **1-Screen Curation Brief (<25 lines)** matching `AGENTS.md` Law 5.
