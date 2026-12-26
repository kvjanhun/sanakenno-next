# Sanakenno 2.0 — Agent-First Operating Rules

## 1. Operating Model: Spec → Continuous Execute & Critic → Curate

This repository is operated **agent-first**. You (the agent) work autonomously inside mechanical guardrails and execute **all** `approved` specs in [`specs/00-backlog.md`](specs/00-backlog.md) back-to-back before returning to the human curator.

### The 6 Laws

1. **No Code Without an Approved Spec:**
   - Every non-trivial change starts as a spec file in [`specs/`](specs/00-backlog.md) with `Status: approved`.
   - If a spec is `draft` or underspecified, refine it first (use `/grill-me` or the `spec-next` skill) and stop for sign-off.
   - **Frame-Authorized Exception (`autonomous-loop`):** When the user explicitly invokes the `autonomous-loop` skill with a Frame, approving that Frame substitutes for per-round spec sign-off only while every accepted round passes the independent `@skeptic` evidence gate, per-round `pnpm run check:round` + targeted tests, visual verification (when UI/CSS is touched), and independent `@verifier` (`critic-audit`), followed by full `pnpm run check:agent` before delivery — landing strictly in a **draft PR** on a feature branch (never `main`).
2. **Scoped Execution (Targeted `isolated` vs. Sequential Approved Queue):**
   - **Targeted / `isolated` spec:** When asked to execute a specific spec (or one marked `Execution: isolated`), check out its unique `Branch: spec/NN-<slug>` from `origin/main` and implement **only** that spec—do not absorb other `approved` specs from `specs/00-backlog.md`.
   - **Sequential queue:** When asked to execute the approved queue, execute sequential `approved` specs continuously back-to-back on one queue branch (`spec/NN-<slug>` or `spec/NN-MM-queue`, one atomic commit per spec) without pausing for human approval between slices, stopping only when every queued `approved` spec reaches `shipped` or an unresolvable product/UX contradiction forces a human decision.
3. **Mechanical Gate Per Slice (`pnpm run check:agent`):**
   - No slice may be committed as `shipped` or merged via PR until `pnpm run check:agent` passes 100% (TypeScript across Kysely + Hono RPC + React, ESLint/Prettier, `tests/architecture.test.ts`, Vitest unit/integration, and production build).
   - Never push directly to `main` (pushes to `main` auto-deploy to production Cloud Run). Ship on a feature or queue branch via `gh pr create` (or leave the branch ready locally with the exact `git push` command if remote push/`gh` is unavailable or local-only was requested).
4. **Independent Critic Audit Per Slice (`critic-audit`):**
   - Before finalizing any slice as `shipped` on its branch, invoke a read-only subagent using the `critic-audit` skill to verify the diff against the spec, check for scope creep, and confirm new or updated tests honestly prove the spec's behavioral criteria (without mocking away what is being tested or asserting static styling/types). Self-heal any blocker findings before committing and advancing.
5. **The 1-Screen Curation Brief (<25 lines) at Run Completion:**
   - Never dump long logs or 1,000-line essays after an autonomous run.
   - Once the target spec or queue finishes, present a single **Curation Brief** in **under 25 lines**:
     - **Changes & Why (3–5 bullets):** Only non-obvious architectural or domain choices.
     - **Blast Radius:** Shipped specs, feature slices, DB tables, and RPC endpoints.
     - **Version:** Resulting `APP_VERSION` — `<old> → <new> ("<bullet 1>", ...)` on a new release day, `<current> (same-day update: "<bullet 1>", ...)` when listing changes under today's existing version, or `<current> (unchanged — internal/admin slice)`.
     - **Proof:** Total test counts + key E2E/integration proofs.
     - **Preview / PR:** GitHub PR link (plus active `http://localhost:5173` Remote Preview link when started for UI slices; local `gh pr checkout` is optional).
     - **Action Required (Manual Ops):** Exact copy-paste commands/checklist whenever any shipped spec includes manual GCP, DNS, Secret Manager, or external steps (omit when none).
     - **Curator Prompt:** Any final UX/product judgment call.
6. **Mandatory Agent Visual Verification for UI Changes:**
   - Whenever a slice touches `.tsx` files, CSS stylesheets, or Tailwind tokens, the agent MUST run `pnpm run screenshot` (passing area/modal filters such as `pnpm run screenshot settings sync` when specific modals or panels are modified) and visually inspect the output with a file viewer.
   - For UI slices in Remote mode, start `pnpm run dev` as a background daemon after checks pass so the curator can preview `http://localhost:5173` directly without pulling locally.
   - The Curation Brief must include confirmation that mobile (390px) and desktop (1280px) screenshots of the affected views were inspected.

---

## 2. Tech Stack & Architectural Boundaries

Enforced mechanically by [`tests/architecture.test.ts`](tests/architecture.test.ts):

| Layer         | Tech                                            | Mechanical Rule                                                                            |
| ------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Shared domain | `@sanakenno/shared` (Zod + pure TS)             | Pure functions & shared schemas only. Zero I/O or framework imports.                       |
| Database      | SQLite (`better-sqlite3`) + **Kysely**          | All SQL lives in `*.queries.ts` modules using typed Kysely queries.                        |
| API Server    | **Hono** + **Hono RPC** (`hc<AppType>`)         | Route files (`*.routes.ts`) validate via Zod and call `*.queries.ts`; never raw SQL.       |
| Web Frontend  | **React 19** + **TanStack Query** + **Zustand** | Never call `fetch()` directly in components/stores; always go through `src/api/client.ts`. |
| Styling       | **Tailwind CSS 4** + CSS custom properties      | Use `var(--color-*)` design tokens; never hardcode hex colours in `.tsx` files.            |
| File cohesion | Vertical feature slices                         | Keep files focused by responsibility; files >500 lines fail the architecture check.        |

---

## 3. Commands

```sh
pnpm run check:agent     # Full mechanical gate: typecheck + lint + test:arch + test:unit + build
pnpm run check:round     # Fast per-round gate: format + typecheck + lint + test:arch (pair with targeted vitest run)
pnpm run test:arch       # Run architectural fitness tests only
pnpm run test:unit       # Run Vitest unit + in-memory SQLite integration tests
pnpm run screenshot      # Capture baseline desktop (1280px) & mobile (390px) screenshots (pass area/modal filters e.g. `settings sync` or `all`)
pnpm run db:seed         # Seed local development SQLite database
pnpm run dev             # Start local Hono API (:3001) + Vite web (:5173)
```

---

## 4. Documentation Single-Ownership

Every fact lives in **one** file:

- **How to work here (rules, commands, agent workflow):** `AGENTS.md` (`CLAUDE.md` and `GEMINI.md` are symlinks to `AGENTS.md`).
- **What exists now (structure, data flows, domain invariants):** [`PROJECT_MAP.md`](PROJECT_MAP.md).
- **What is planned or in progress:** [`specs/00-backlog.md`](specs/00-backlog.md) and individual `specs/NN-*.md` files.
- **Historical slice archive (`specs/archive/`):** Immutable point-in-time records of shipped slices. **Newer specs and `main` always win**—never audit current code against `specs/archive/*` or re-implement behavior from an archived spec that was superseded by a later spec or commit. Update [`PROJECT_MAP.md`](PROJECT_MAP.md) whenever a domain or UX invariant changes.
- **Public intro & quickstart:** [`README.md`](README.md).

Docs state what is true _now_—never write changelog prose ("used to", "previously", "was moved") in documentation.
