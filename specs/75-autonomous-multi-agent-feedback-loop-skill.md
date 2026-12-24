# Spec 75: Autonomous Multi-Agent Feedback Loop Skill (`autonomous-loop`)

Status: approved
Branch: spec/75-autonomous-multi-agent-feedback-loop-skill
Execution: sequential
Depends on: Spec 73

## 1. Objective

Add a reusable `.agents/skills/autonomous-loop/SKILL.md` skill and a narrow Frame-Authorized opt-in clause in `AGENTS.md` Law 1 so the curator can run bounded multi-agent *"scout → skeptic → build → verify → repeat"* improvement loops using Antigravity's native `swarm` (optionally paired with `/goal`), delivering vetted improvements as a single draft PR with live staging preview and full rejection transparency.

## 2. Invariants & Non-Goals

- **Preserved Invariants:**
  - **Draft-PR-Only Delivery:** Loop runs never push directly to `main` and never auto-merge.
  - **Existing Quality Gates:** `PROJECT_MAP.md` invariants, `AGENTS.md` §2 architectural boundaries, the 500-line file ceiling, `pnpm run check:agent`, visual verification (`pnpm run screenshot` when UI/CSS changes), and independent `@verifier` (`critic-audit`) remain mandatory for every accepted round.
  - **Law 1 Integrity:** Normal non-loop development strictly requires an `approved` spec before implementation.
  - **Progressive Disclosure:** Full role definitions and loop protocol live in `.agents/skills/autonomous-loop/SKILL.md`; `AGENTS.md` stays concise with only a 2-line opt-in clause.
- **Explicit Non-Goals:**
  - Changing runtime app code, database schema, or CI workflows.
  - Building a custom external loop runner or orchestration script.
  - Bumping `packages/shared/src/version-history.json`.

## 3. Contract & Architecture

- **Version History (`packages/shared/src/version-history.json`):** `Skip (internal autonomous-loop skill & AGENTS.md Law 1 opt-in)`

### 3.1 `AGENTS.md` Law 1 Opt-In Clause

- Add one concise bullet under Law 1 (**No Code Without an Approved Spec**) authorizing Frame-Authorized runs invoked via the `autonomous-loop` skill: human approval of the Frame substitutes for per-round spec sign-off **only** when every accepted change passes the independent `@skeptic` evidence gate, `pnpm run check:agent`, visual verification (when UI/CSS is touched), and independent `@verifier` (`critic-audit`), landing strictly in a **draft PR** on a feature branch (never `main`).

### 3.2 `.agents/skills/autonomous-loop/SKILL.md`

- **YAML frontmatter:**
  - `name: autonomous-loop`
  - `description`: clearly states when to activate (Frame-Authorized multi-agent feedback loops using `swarm`) with a negative trigger excluding normal backlog spec execution (use `execute-spec` instead).
- **Native `swarm` invocation:** Explicitly instructs the coordinator agent to call the `swarm` tool with 4 named roles — `scout`, `skeptic`, `builder`, `verifier` — using the default `inherit` workspace mode and sequential per-round execution (only `@builder` edits files at a time to avoid file, port, or SQLite collisions).
- **5-part Frame intake (with safe defaults):**
  1. **Lens:** Target focus area (required from user).
  2. **Red lines:** Files, schemas, dependencies, or invariants off-limits.
  3. **Budget:** Default `max_rounds: 3` and early-stop after **2 consecutive `@skeptic` rejections** (or `NO_FINDINGS`).
  4. **Version History:** Default `Skip` (if player-facing Finnish bullets are explicitly authorized, check `TZ=Europe/Helsinki date +%Y-%m-%d` and follow `PROJECT_MAP.md` Invariant #7).
  5. **Delivery:** Branch `loop/<YYYY-MM-DD>-<slug>` → push → `gh pr create --draft`.
- **Sequential 4-role loop & Tried/Rejected Ledger:**
  - **`@scout` (read-only):** Inspects code, screenshots, browser/a11y output, or tests strictly within the Frame's Lens and proposes at most **1** concrete, evidence-backed improvement (citing exact file/line or observable defect) not already in the Tried/Rejected Ledger, or emits `NO_FINDINGS`.
  - **`@skeptic` (read-only):** Challenges the proposal before any edits are made. Returns `APPROVE` only if concrete observable proof justifies the change within Red lines; otherwise returns `REJECT (<reason>)` to block speculative churn or low-signal polish.
  - **`@builder` (write):** Implements the approved single slice with real-boundary tests, runs `pnpm run check:agent` (and `pnpm run screenshot <areas>` when UI/CSS changes), and hands off to `@verifier`.
  - **`@verifier` (read-only, `critic-audit`):** Audits the round's diff, tests, and screenshots (when UI changed). Returns `VERDICT: PASS` or `VERDICT: NEEDS_WORK` (concrete blockers). Max 2 self-heal attempts by `@builder`; if still failing, revert the round's uncommitted changes and record it as rejected in the ledger.
- **Finalization & Handoff:**
  - Coordinator commits each passing round atomically, updates the Tried/Rejected Ledger, kills swarm workers once the loop exits, runs a final `pnpm run check:agent`, pushes the branch, and opens a **draft PR** (`gh pr create --draft`) documenting both **Accepted** commits and **Rejected** ideas (with reasons).
  - If UI/CSS changed in Remote mode, starts `pnpm run dev` as a background daemon (`http://localhost:5173`) for native preview.
  - Outputs a <25-line Curation Brief.
  - Includes a short tip noting that starting the user prompt with `/goal` enables Antigravity's built-in stop-hook so the loop runs across all rounds without yielding early.

### 3.3 Mechanical Guardrails (`tests/architecture.test.ts`)

- Assert that all required skill directories (`spec-next`, `execute-spec`, `critic-audit`, `curate-accept`, `autonomous-loop`) exist under `.agents/skills/` and satisfy the frontmatter and portability checks.

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [ ] **Architecture Fitness (`tests/architecture.test.ts`):** Verify `.agents/skills/autonomous-loop/SKILL.md` exists alongside the other 4 required skills and passes YAML frontmatter, no-`/Users/`, and no-retired-references checks.

### Visual & Mechanical Gate

- [ ] **Mechanical Gate:** `pnpm run check:agent` passes 100%
