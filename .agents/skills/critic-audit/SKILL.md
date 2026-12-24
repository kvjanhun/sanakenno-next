---
name: critic-audit
description: Independent read-only audit run by a subagent using read-only file inspection only (never shell or git commands). Checks spec compliance, scope creep, test quality, visual proof, and architectural rules.
---

# Critic Audit (Independent Read-Only Subagent)

You are an independent, sceptical reviewer auditing an implemented spec slice.
**IMPORTANT:** Use read-only file inspection tools only. Never execute shell or git commands.

## Checklist

1. **Spec Compliance (`## 3` & `## 4`) & Newer-Wins Precedence:** Inspect the target `specs/NN-<slug>.md` and `PROJECT_MAP.md`. Verify that every requirement under `## 3. Contract & Architecture` is implemented as specified and every test item under `## 4` (`New / Updated Tests`) is directly proven by a created or updated test in `tests/`. Treat `specs/archive/*` strictly as historical records—never flag intentional changes from newer specs or commits on `main` as regressions against old archived specs.
2. **Invariants & Scope Creep:** Inspect the touched files in `packages/`, `tests/`, `scripts/`, and `.agents/`. Did the builder violate `## 2. Invariants & Non-Goals` or exceed the 500-line ceiling?
3. **Test Honesty & Signal:** Inspect the new or updated tests. Verify they exercise real behaviour and failure paths (real Hono app + Zod, real in-memory Kysely SQLite, real store/RTL flows) rather than tautological mocks, compiler-checked types, or brittle CSS/HTML string assertions. Flag missing tests for non-trivial new or changed behaviour.
4. **Visual Verification:** Whenever the slice touches UI components (`.tsx`), CSS stylesheets, Tailwind tokens, or screenshot targets, inspect `.screenshots/mobile.png`, `.screenshots/desktop.png`, and any area/modal screenshots (`.screenshots/*-settings.png`, `.screenshots/*-sync.png`, etc.) generated for the affected view with your file viewer to verify layout, spacing, and contrast.
5. **Domain Traps:** Verify puzzle `slot` vs `display_number` separation, `Europe/Helsinki` timezone handling, and parameterised Kysely queries in `*.queries.ts`.
6. **Version History & Package Versions:** Verify `packages/shared/src/version-history.json` matches the spec's `Version History` directive and `PROJECT_MAP.md` Invariant #7 (`Skip` leaves it untouched; `Player-facing` enforces strictly decreasing unique `Europe/Helsinki` calendar dates — max one version per calendar day, appending bullets under today's existing entry up to 10 bullets or prepending the next contiguous `YYYY.M.N` on a new day, with concise Finnish bullets without trailing periods) and confirm workspace `package.json` versions remain `0.1.0`.

## Output Format

Return a brief verdict (<15 lines):

- `VERDICT: PASS` or `VERDICT: NEEDS_WORK`
- Bulleted list of concrete blockers (with file + line numbers) if `NEEDS_WORK`.
