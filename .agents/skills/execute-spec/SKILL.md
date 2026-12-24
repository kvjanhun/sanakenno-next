---
name: execute-spec
description: Execute approved specs in specs/00-backlog.md (either a targeted isolated spec branch or a sequential queue branch) with full gates, critic audit, and PR-ready commits.
---

# Execute Spec (Targeted Isolated or Continuous Sequential Queue)

Precondition: One or more specs in `specs/00-backlog.md` have `Status: approved`.

## Terminal, Scoping & Portability Rules

1. **Choose the right execution mode:**
   - **Targeted / `isolated` spec execution:** When asked to execute a specific spec (or a spec marked `Execution: isolated`), check out its unique branch (`Branch: spec/NN-<slug>`) from `origin/main` and implement **only** that spec—do not absorb other `approved` specs from `specs/00-backlog.md`.
   - **Sequential queue execution:** When asked to execute the approved queue, run sequential `approved` specs continuously back-to-back on one queue branch (`spec/NN-<slug>` for a single spec, or `spec/NN-MM-queue` for a multi-spec batch) with one atomic commit per spec.
2. **Track progress cleanly:** Update `Status: in-progress` → `Status: shipped` in `specs/NN-<slug>.md` and `specs/00-backlog.md` using your file editing tools. When finalizing a slice, move the shipped spec to `specs/archive/` and update its link in `specs/00-backlog.md`.
3. **Never chain shell commands (`&&`, `;`, `|`):** Prefix-based allow-listing works best with one standalone command per terminal call from the repository root:
   - `pnpm run format`
   - `pnpm run check:agent`
   - `pnpm run screenshot` (pass area/modal filters e.g. `settings sync`, `archive`, `stats`, `rules`, `clues`, `announcements` when specific UI surfaces are touched)
4. **Timezone-safe CalVer date:** Remote VMs run in UTC. Always check today's Finnish date via `TZ=Europe/Helsinki date +%Y-%m-%d` before updating `packages/shared/src/version-history.json`.
5. **Spec precedence (newer wins):** Always implement the active `specs/NN-<slug>.md` against `PROJECT_MAP.md` and `main`. Never resurrect superseded requirements from `specs/archive/*`.

## For Each Target `approved` Spec (`specs/NN-<slug>.md`):

1. **Mark `in-progress`:** Set `Status: in-progress` in `specs/NN-<slug>.md` and `specs/00-backlog.md`.
2. **Implement vertical slice & tests:** Write code and create/update the tests listed under `## 4` (`New / Updated Tests`) following `AGENTS.md` boundaries. Exercise real boundaries (real Hono + Zod, in-memory Kysely SQLite, RTL user flows) and never add tautological mocks or CSS/HTML string checks. If the spec's `Version History` directive is player-facing, update `packages/shared/src/version-history.json` now (before screenshots and `critic-audit`) using `TZ=Europe/Helsinki date +%Y-%m-%d` to enforce max one version per `Europe/Helsinki` calendar day: if `VERSION_HISTORY[0].date` already equals today's Finnish `YYYY-MM-DD`, list/merge the approved Finnish bullets under `VERSION_HISTORY[0].changes` without incrementing `version` (up to 10 bullets); otherwise prepend a new `{ version, date, changes }` with the next contiguous `YYYY.M.N`.
3. **Visual & mechanical gate:** If UI/CSS or screenshot scripts were touched, run `pnpm run screenshot` (with matching area/modal filters if modals or specific panels changed) and inspect `.screenshots/mobile.png`, `.screenshots/desktop.png`, and any targeted modal/area PNGs with your file viewer. Run `pnpm run format` and `pnpm run check:agent` as separate standalone commands. Fix any failures.
4. **Independent critic audit:** Invoke a read-only `research` subagent (`critic-audit`) using read-only file inspection only (never shell or git commands). Fix any blocker findings.
5. **Finalize (`curate-accept`) & preview:** Set `Status: shipped` in `specs/NN-<slug>.md`, move it to `specs/archive/NN-<slug>.md`, verify `packages/shared/src/version-history.json` matches the spec's `Version History` directive, update `specs/00-backlog.md` and `PROJECT_MAP.md`, re-run `pnpm run check:agent`, and commit cleanly on the feature/queue branch. In a sequential queue, immediately start the next `approved` sequential spec.
6. **Live preview for UI slices (Remote mode):** After `check:agent` and `screenshot` pass at the end of a UI-touching run, start `pnpm run dev` as a background daemon and share an actionable `http://localhost:5173` preview link (always the Vite dev server on `:5173`, **not** Hono on `:3001`, because Hono sets `X-Frame-Options: DENY` / `frame-ancestors 'none'`).
