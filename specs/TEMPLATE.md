# Spec NN: <Title>

Status: draft
Branch: spec/NN-<slug>
Execution: isolated | sequential
Depends on: Spec MM (omit when Execution: isolated)

## 1. Objective

One or two sentences stating what capability this vertical slice adds or improves.

## 2. Invariants & Non-Goals

- What domain rules must hold (e.g. `slot` vs `display_number`, SQLite schema parity with production DB).
- What is explicitly **out of scope** for this spec so the agent does not over-build.

## 3. Contract & Architecture

- **Shared Schemas / Logic (`@sanakenno/shared`):**
- **Kysely Queries (`@sanakenno/server`):**
- **Hono RPC Routes (`@sanakenno/server`):**
- **Frontend Slice (`@sanakenno/web`):**
- **Version History (`packages/shared/src/version-history.json`):** `Skip (internal / admin / infra / refactor / test / chore)` OR `Player-facing (Finnish bullets):` followed by 1–3 short Finnish noun-phrase bullets (2–8 words, no trailing period; never hardcode `YYYY.M.N` or date — execution checks `TZ=Europe/Helsinki date +%Y-%m-%d` and prepends a new `YYYY.M.N` only if today has no entry yet, otherwise appends bullets under today's version) OR `Amend current entry:` when refining an existing bullet on the newest entry.
- **Manual / External Steps (if any):** Omit when none; otherwise list exact copy-paste human actions (GCP, DNS, Secret Manager, external config) that executing agents must surface in the PR description and Curation Brief.

## 4. Acceptance Criteria & Verification

Include only layers carrying real behavioral risk; delete inapplicable bullets. Skip tests for styling/layout (verified visually), static copy/docs, trivial pass-throughs, and compiler-checked types — never add tautological mocks or CSS/HTML string checks.

### New / Updated Tests (real boundaries, not mock-only)

- [ ] **Unit / Domain (`tests/unit/...`):** <new/updated test for non-trivial logic, edge cases, or bug regression>
- [ ] **Integration (`tests/integration/...`):** <new/updated test using real Hono + Zod + in-memory Kysely SQLite for contract & failure paths>
- [ ] **UI Interaction (`tests/unit/...`):** <new/updated RTL test for meaningful user flows or state transitions>

### Visual & Mechanical Gate

- [ ] **Visual Inspection (`pnpm run screenshot <areas>`):** <affected views inspected at 390px & 1280px, if UI/CSS touched>
- [ ] **Mechanical Gate:** `pnpm run check:agent` passes 100%
