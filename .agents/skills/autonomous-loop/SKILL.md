---
name: autonomous-loop
description: Run a bounded, Frame-Authorized multi-agent improvement loop (1-shot scout & skeptic, ephemeral per-round builder & verifier) using Antigravity swarm and delivering vetted rounds in a single draft PR. Do not use for normal approved backlog spec execution (use execute-spec instead).
---

# Autonomous Multi-Agent Feedback Loop

Use this skill when the curator provides a **Frame** and wants an autonomous, evidence-gated loop (*"discover → vet → build → verify → repeat"*) delivering vetted improvements in a single **draft PR** (never `main`) with minimal token churn and zero compounding cross-round context bloat.

> **Tip:** Start the prompt with `/goal` so Antigravity's built-in stop-hook keeps the loop running across all rounds without yielding early.

## 1. Frame Intake (Defaults Applied When Omitted)

Parse the user's Frame before starting any edits:

1. **Lens (required):** Target focus area (e.g. mobile UX, keyboard/a11y, sync edge cases, query performance). If missing, ask once and stop.
2. **Red lines:** Files, schemas, dependencies, or invariants that must not change (default: preserve all `PROJECT_MAP.md` invariants, no DB migrations, no new dependencies).
3. **Budget:** Default `max_rounds: 3` and early-stop if `scout` emits `NO_FINDINGS` or `skeptic` approves `0` candidates (or after **2 consecutive rejections** in iterative follow-ups).
4. **Models:** Default `balanced` (explicitly Frame-authorized per-role tiering in §2 below; override with `Models: inherit` or custom per-role model names).
5. **Version History:** Default `Skip` (leave `packages/shared/src/version-history.json` untouched). If the Frame explicitly authorizes player-facing Finnish bullets, check `TZ=Europe/Helsinki date +%Y-%m-%d` and follow `PROJECT_MAP.md` Invariant #7 (max one version per Finnish calendar day, up to 10 bullets).
6. **Delivery:** Create branch `loop/<YYYY-MM-DD>-<slug>` from `origin/main` (using `TZ=Europe/Helsinki date +%Y-%m-%d`), push, and open a **draft PR** via `gh pr create --draft`. Never push to `main` or auto-merge.

## 2. Balanced Model Tiering & Anti-Backsplash Floor

Call `swarm(action: "models")` once before spawning the first worker to confirm availability (fall back to `inherit` whenever a target model is unlisted):

- **Hard Floor (Anti-Backsplash):** Never route any loop role (`scout`, `skeptic`, `builder-r<k>`, `verifier-r<k>`) to ultra-light or low-effort models (`*flash*`, `*-low`). Token efficiency comes from eliminating idle turns, zero-carryover ephemeral workers, targeted reads, and image discipline — never from weak models that cause rework.
- **Default `Models: balanced` routing:**
  - **`skeptic` (1-shot architectural & Red-line gate):** `inherit` (coordinator's frontier model — single high-leverage pass that catches subtle invariants and edge cases before implementation).
  - **`scout` (1-shot discovery), `builder-r<k>` (ephemeral implementation), `verifier-r<k>` (ephemeral read-only `critic-audit`):** `gemini-helium-high` (High-effort execution/coding model — avoids frontier quota stalls while keeping implementation and audit rigor high).
- **Automatic Self-Heal Escalation:** If `verifier-r<k>` returns `VERDICT: NEEDS_WORK` on attempt 1 for a non-trivial logic or architectural defect (or a worker hits quota), switch `builder-r<k>` to `inherit` via `swarm(action: "model")` for the self-heal turn so rework converges immediately.

## 3. Zero-Carryover, Purpose-Only Swarm Protocol

Use Antigravity's native `swarm` with `workspace: "inherit"` (sequential writes only — never parallel edits) and **strictly lazy, single-purpose workers**:

- **Zero Idle Spawns & Zero "Ready" Handshakes:** Never pre-spawn all workers up front or ask workers to post `"Ready and standing by"` acknowledgements. Every `swarm(action: "add")` brief immediately assigns that worker's concrete task.
- **Swarm Brief Hygiene:** Never put unquoted placeholder `@<name>` strings (such as `@mention` or `@verifier`) inside a `swarm(add)` brief when that member does not yet exist — wrap placeholders in backticks or address `@coordinator` / `@all` so `swarm(add)` never rejects the call.
- **Upfront Dev Daemon for UI Lenses (Step 0):** When the Frame's Lens may touch UI/CSS, create `loop/<YYYY-MM-DD>-<slug>`, start `pnpm run dev` as a background daemon (`IsDaemon: true`) immediately, and capture baseline screenshots (`pnpm run screenshot <relevant-areas>` or `all`). `scripts/screenshot.ts` automatically reuses `:3001` and `:5173` in `<50ms` for every round and keeps Remote Preview live.

### Phase A — 1-Shot Discovery (`scout` → immediate `kill`)

1. Spawn `scout` once (`model: "gemini-helium-high"` in `balanced` mode) with the Frame and Lens.
2. `scout` inspects source files and **only the Lens-relevant baseline screenshots** in `.screenshots/` (avoiding redundant dark/light/bottom duplicates unless needed), and posts a single ranked shortlist of up to `max_rounds + 2` concrete, evidence-backed candidates (each citing exact file paths, line numbers, observable defect, and suggested target test file) — or `NO_FINDINGS`.
3. Immediately call `swarm(action: "kill", name: "scout")` after it posts so its baseline image context never persists. If `NO_FINDINGS`, exit the loop immediately (**0 other workers spawned**).

### Phase B — 1-Shot Architectural Vetting (`skeptic` → immediate `kill`)

1. Spawn `skeptic` once (`model` omitted / `inherit` in `balanced` mode) pointing it to `read_board(seqs: [scoutSeq])`.
2. `skeptic` is **code/CSS-first** — open a baseline PNG only when a visual claim cannot be verified from source/tokens. In a single pass, `skeptic` challenges every candidate against Red lines, `PROJECT_MAP.md` invariants, the 500-line ceiling, and the evidence bar, returning:
   - Up to `max_rounds` **`APPROVE`** slices (with concrete scope, file list, invariant guardrails, and target screenshot areas).
   - **`REJECT (<reason>)`** for any weak, speculative, out-of-scope, or redundant item.
3. Immediately call `swarm(action: "kill", name: "skeptic")` after it posts, and record all rejections in the coordinator's **Tried/Rejected Ledger**. If `0` candidates are approved, exit immediately (**0 `builder`/`verifier` workers spawned**).

### Phase C — Ephemeral Per-Round Execution (`builder-r<k>` & `verifier-r<k>` → immediate `kill`)

For each approved slice `k = 1..M`:

1. **Spawn fresh `builder-r<k>` (`gemini-helium-high`):** Send a concise brief referencing `read_board(seqs: [scoutSeq, skepticSeq])` (never re-pasting multi-KB essays onto the board). Instruct `builder-r<k>` to:
   - Use **targeted reads only** — open only the exact files cited in `scoutSeq`/`skepticSeq` plus its target test file instead of running broad repo searches.
   - Implement the single slice cleanly within `AGENTS.md` §2 boundaries and `<500` lines/file, adding honest real-boundary tests.
   - Run `pnpm run check:round` and targeted `pnpm exec vitest run <related-test-files>` (fast per-round gate; full `check:agent` runs once at finalization).
   - When UI/CSS changed, run `pnpm run screenshot <affected-areas>` and inspect **only** the newly affected mobile (390px) and desktop (1280px) PNGs via `view_file`.
   - Report touched files, tests run, and inspected PNGs to `@coordinator` without committing.
2. **Spawn fresh read-only `verifier-r<k>` (`gemini-helium-high`, `critic-audit`):** Run `git status --short` as coordinator, then spawn `verifier-r<k>` with a short brief referencing `read_board(seqs: [scoutSeq, skepticSeq, builderSeq])` and the exact modified file list.
   - `verifier-r<k>` follows `.agents/skills/critic-audit/SKILL.md` (read-only tools only, never shell/git commands) and inspects only touched files plus the round's affected mobile/desktop PNGs (omitting unchanged `mobile.png`/`desktop.png` when base gameplay/global tokens were not touched).
   - Replies `VERDICT: PASS` or `VERDICT: NEEDS_WORK` (concrete file + line blockers).
3. **Self-Heal or Atomic Commit + Immediate `kill`:**
   - On `VERDICT: NEEDS_WORK`: keep `builder-r<k>` alive within the round (up to **2 self-heal attempts**, escalating `builder-r<k>` to `inherit` via `swarm(action: "model")` on non-trivial defects). If still failing after 2 attempts, kill both workers, revert uncommitted changes (`git checkout -- .` / remove untracked round files), log the rejection with blocker summary in the ledger, and advance.
   - On `VERDICT: PASS`: coordinator commits the round atomically on `loop/<YYYY-MM-DD>-<slug>` with a Conventional Commit, logs it under Accepted in the ledger, and **immediately kills both `builder-r<k>` and `verifier-r<k>`** before starting round `k + 1`.
   - Coordinator does **not** redundantly re-read PNGs already audited by `verifier-r<k>`.

## 4. Finalization & Handoff

1. Confirm all `swarm` workers are killed (`swarm(action: "status")`).
2. Run the full `pnpm run check:agent` **once** on the final branch HEAD (skip if HEAD already passed full `check:agent` with a clean working tree) and capture exact test counts.
3. Push `loop/<YYYY-MM-DD>-<slug>` with `git push -u origin <branch>` and open a **draft PR** via `gh pr create --draft --base main` listing:
   - **Frame** (Lens, Red lines, Budget, Models, Version History)
   - **Accepted Rounds** (commit SHA, evidence, tests)
   - **Rejected / Reverted Ideas** (with `@skeptic` or `@verifier` reasons)
   - **How to Verify on Staging:** Exact 1-step click paths or `window.sanakenno*` console preview commands for every accepted round, plus the automated `sanakenno-staging` / `staging.sanakenno.fi` preview note
   - **`Action Required (Manual Ops):`** only when human ops steps exist (omit when none)
4. If UI/CSS changed in Remote mode and the `pnpm run dev` daemon is not already running, start it with `IsDaemon: true` and bookmark `http://localhost:5173` and the Draft PR URL.
5. Finish with a **1-Screen Curation Brief (<25 lines)** matching `AGENTS.md` Law 5.
