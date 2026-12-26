# Spec 76: Lean Autonomous Loop, Balanced Model Tiering & Fast Test Gate

Status: shipped
Branch: spec/76-lean-autonomous-loop-and-test-speedup
Execution: isolated

## 1. Objective

Optimize the `autonomous-loop` skill (`.agents/skills/autonomous-loop/SKILL.md`) and Vitest test runner (`vitest.config.ts`, `package.json`) based on telemetry from the first live autonomous run (PR #2) to eliminate compounding multi-agent context churn, cut token and multimodal image overhead by ~75% without risking verification backsplash from underpowered models, speed up per-round checks, and surface staging verification instructions in every draft PR.

## 2. Invariants & Non-Goals

- **Preserved Invariants:**
  - **No Ultra-Light Models (Anti-Backsplash Rule):** Never assign ultra-light or low-effort models (`*flash*`, `*-low`) to any loop role (`scout`, `skeptic`, `builder`, `verifier`). Token savings come from eliminating redundant turns, zero-carryover ephemeral workers, image discipline, and balanced high-effort tiering — never from underpowered models that trigger rework.
  - **Independent Evidence & Critic Gates:** Every accepted round still requires independent `@skeptic` approval before any edit, mechanical verification + real-boundary tests + visual screenshot inspection (for UI/CSS changes), and independent read-only `@verifier` (`critic-audit`) before atomic commit.
  - **Full Final Gate Before PR Delivery:** The full `pnpm run check:agent` suite (format, typecheck, lint, `test:arch`, all unit + integration tests, and production build) MUST pass 100% on the final commit before pushing or opening the draft PR.
  - **Draft-PR-Only Delivery & Law 1 Integrity:** Loop runs never push directly to `main` or auto-merge; normal non-loop changes still strictly require an `approved` spec.
  - **Existing Test & CI Command Parity:** `pnpm run test:arch`, `pnpm run test:unit`, `pnpm run test:coverage`, `pnpm run check:ci`, and `pnpm run check:agent` preserve full test coverage and pass 100%.
- **Explicit Non-Goals:**
  - Changing runtime application code (`packages/shared`, `packages/server`, `packages/web`, `packages/admin`), database schema, or `.github/workflows/ci-web.yml`.
  - Modifying `scripts/screenshot-targets.ts` target selection semantics or weakening `critic-audit` requirements.
  - Bumping `packages/shared/src/version-history.json`.

## 3. Contract & Architecture

- **Version History (`packages/shared/src/version-history.json`):** `Skip (autonomous-loop workflow optimization & Vitest tooling speedup)`

### 3.1 Zero-Carryover, Purpose-Only Swarm Protocol (`.agents/skills/autonomous-loop/SKILL.md`)

Replace the 4 persistent long-lived workers with **lazy, single-purpose, zero-carryover workers** so no agent is spawned unless needed and prior rounds' diffs and screenshots never compound across context windows:

1. **Zero Idle Spawns & Zero "Ready" Handshakes:** Never pre-spawn all 4 workers up front or ask workers to post `"Ready and standing by"` acknowledgements. Every `swarm(action: "add")` brief immediately assigns that worker's concrete task.
2. **Upfront Dev Daemon for UI Lenses (Step 0):** When the Frame's Lens may touch UI/CSS, start `pnpm run dev` as a background daemon (`IsDaemon: true`) immediately after creating `loop/<YYYY-MM-DD>-<slug>` and before capturing baseline screenshots. `scripts/screenshot.ts` automatically reuses `:3001` and `:5173` in `<50ms` (eliminating repeated server cold-starts every round) and keeps Remote Preview live.
3. **1-Shot `@scout` → Immediate `kill`:**
   - Spawn `scout` once to scan source files and relevant baseline screenshots within the Lens, posting a single ranked shortlist of up to `max_rounds + 2` concrete, evidence-backed candidates (citing exact file paths, lines, and observable defects) — or `NO_FINDINGS`.
   - Call `swarm(action: "kill", name: "scout")` immediately after it posts so its baseline image context is discarded. If `NO_FINDINGS`, exit immediately (0 other workers spawned).
4. **1-Shot `@skeptic` → Immediate `kill`:**
   - Spawn `skeptic` once (only when `scout` posted candidates) pointing it to `read_board(seqs: [scoutSeq])` to vet the shortlist in a single pass against all Red lines and the evidence bar — approving up to `max_rounds` slices with concrete scope/invariant guardrails and rejecting weak, speculative, or redundant items with reasons.
   - `@skeptic` is **code/CSS-first**: open a screenshot only when a visual claim cannot be verified from source/tokens.
   - Call `swarm(action: "kill", name: "skeptic")` immediately after it posts. Record all rejections in the Tried/Rejected Ledger. If 0 candidates are approved, exit immediately (0 `builder`/`verifier` workers spawned).
5. **Ephemeral Per-Round `builder-r<k>` & `verifier-r<k>` → Immediate `kill`:**
   - For each approved slice `k = 1..M`:
     1. Spawn a fresh `builder-r<k>` with a short dispatch referencing `read_board(seqs: [scoutSeq, skepticSeq])` (never re-pasting multi-KB essays onto the board). Instruct `builder-r<k>` to use **targeted reads only** — open only the exact source/token files cited in `scoutSeq`/`skepticSeq` plus its target test file instead of running broad repo searches.
     2. `builder-r<k>` implements the slice, adds/updates real-boundary tests, runs `pnpm run check:round` + targeted `pnpm exec vitest run <related-test-files>`, and (when UI/CSS changed) runs `pnpm run screenshot <affected-areas>` and inspects only its newly affected mobile (390px) & desktop (1280px) PNGs.
     3. Spawn a fresh read-only `verifier-r<k>` (`critic-audit`) referencing `read_board(seqs: [scoutSeq, skepticSeq, builderSeq])` and the coordinator's `git status --short` file list. `verifier-r<k>` inspects only touched files and the round's affected mobile/desktop PNGs (omitting unchanged `mobile.png`/`desktop.png` when base gameplay/global tokens were not touched).
     4. Allow up to **2 self-heal attempts** on `VERDICT: NEEDS_WORK` (keeping `builder-r<k>` alive within the round so it avoids re-reading files, or reverting uncommitted changes and logging the rejection if still failing). On `VERDICT: PASS`, coordinator commits atomically and **immediately kills both `builder-r<k>` and `verifier-r<k>`** before starting round `k+1`.
   - *(Note on 20-worker live cap: killing finished workers immediately keeps active workers at `<= 2` at all times, leaving full headroom for any `max_rounds`.)*
6. **Strict Multimodal Image Discipline & Brief Hygiene:**
   - Coordinator does **not** re-read PNGs already audited by `verifier-r<k>`.
   - Explicitly warn in `SKILL.md` never to place unquoted `@<placeholder>` strings inside `swarm(add)` briefs (wrap placeholders in backticks or name an actual roster member / `@all`) so `swarm(add)` never rejects a brief.
7. **Finalization, Zero Duplicate Gate & Staging Verification Checklist:**
   - Run the full `pnpm run check:agent` **once** on the final branch HEAD (skipping any duplicate re-run if HEAD already passed full `check:agent` with a clean working tree).
   - Push `loop/<YYYY-MM-DD>-<slug>` and open the **draft PR** (`gh pr create --draft --base main`) including a **"How to Verify on Staging"** section listing exact 1-step click paths or `window.sanakenno*` console preview helpers for every accepted round alongside the `sanakenno-staging` preview note.

### 3.2 Balanced Model Tiering & Self-Heal Escalation (`.agents/skills/autonomous-loop/SKILL.md`)

- Add an optional Frame setting **`Models`** (default: `balanced`; overrides: `inherit` or explicit per-role model names) so Frame intake explicitly authorizes per-role `model` selection in `swarm(action: "add")`:
  - **Discovery once:** Call `swarm(action: "models")` once before the first spawn to confirm target model availability (falling back to `inherit` whenever a preferred model is unlisted).
  - **Default `Models: balanced` mapping:**
    - **`scout` (1-shot discovery):** `gemini-helium-high` (strong visual & code comprehension at High effort without draining frontier quota on baseline screenshot scans).
    - **`skeptic` (1-shot architectural & Red-line gate):** `inherit` (coordinator's frontier model — single high-leverage turn that prevents bad implementations and edge-case bugs up front).
    - **`builder-r<k>` (ephemeral implementation):** `gemini-helium-high` (Antigravity's focused coding model at **High** effort — balances speed/token cost with strong implementation quality).
    - **`verifier-r<k>` (ephemeral read-only `critic-audit`):** `gemini-helium-high` (rigorous diff, test-honesty, and visual audit at **High** effort).
  - **Hard Floor (Anti-Backsplash):** Never route any loop role to ultra-light or low-effort models (`*flash*`, `*-low`).
  - **Automatic Escalation on `NEEDS_WORK` or Quota:** If `verifier-r<k>` returns `VERDICT: NEEDS_WORK` on attempt 1 for a subtle logic/architectural defect (or a worker hits quota), the coordinator switches `builder-r<k>` to `inherit` via `swarm(action: "model")` for the self-heal turn so rework converges immediately.

### 3.3 Vitest `node` / `jsdom` Project Split & Fast Per-Round Gate (`vitest.config.ts`, `package.json`, `AGENTS.md`, `PROJECT_MAP.md`)

- **`vitest.config.ts`:** Configure Vitest 3.2 `test.projects` (each with `extends: true` inheriting workspace aliases and `globals: true`):
  - **`arch` & `node` projects** (`environment: 'node'`, no `setupFiles`): `tests/architecture.test.ts` (`arch`) and `tests/integration/**/*.test.ts` (`node`) — all 29 pure-Node test files run with zero `jsdom` startup overhead.
  - **`jsdom` project** (`environment: 'jsdom'`, `setupFiles: ['./tests/setup.ts']`): `tests/unit/**/*.{test.ts,test.tsx}` and `packages/*/src/**/*.{test.ts,test.tsx}`.
- **`package.json`:** Update `test:unit` and `test:coverage` to target `--project node --project jsdom` (avoiding duplicate execution of `tests/architecture.test.ts`), and add `"check:round": "pnpm run format && pnpm run typecheck && pnpm run lint && pnpm run test:arch"` for fast per-round validation paired with targeted `pnpm exec vitest run <related-files>` during `autonomous-loop` rounds, while keeping `check:agent` and `check:ci` as the full release/PR gate.
- **`AGENTS.md`:** Update Law 1's `autonomous-loop` clause to reflect per-round `check:round` + targeted tests + visual verification + `@verifier`, plus mandatory full `pnpm run check:agent` before opening the draft PR, and list `pnpm run check:round` under `§3. Commands`.
- **`PROJECT_MAP.md`:** Keep test layout description concise and accurate (noting `node` vs `jsdom` Vitest projects if helpful, with zero changelog prose).

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [ ] **Architecture Fitness (`tests/architecture.test.ts`):** Verify `.agents/skills/autonomous-loop/SKILL.md` continues to pass YAML frontmatter/portability guardrails and documents balanced model tiering (`Models: balanced`, `gemini-helium-high`, no ultra-light models), ephemeral worker lifecycle, `check:round`, and staging verification handoff; verify `package.json` defines `check:round`.
- [ ] **Vitest Project Split Verification:** Confirm `pnpm run test:arch` runs cleanly in the `node` project, `pnpm run test:unit` passes 100% of unit (`jsdom`) and integration (`node`) test files with zero `jsdom` setup errors, and `pnpm run check:round` passes cleanly.

### Visual & Mechanical Gate

- [ ] **Mechanical Gate:** `pnpm run check:agent` passes 100% (confirming both `node` and `jsdom` Vitest projects and production build succeed cleanly).
