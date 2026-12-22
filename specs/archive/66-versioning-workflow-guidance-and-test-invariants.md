# Spec 66: Agent Versioning Workflow, Curation Brief Reporting & Version Test Stability

Status: shipped
Branch: spec/66-versioning-workflow-guidance-and-test-invariants

## 1. Objective

Codify end-to-end agent guidance for public CalVer (`YYYY.M.N`) releases across `AGENTS.md`, `PROJECT_MAP.md`, `specs/TEMPLATE.md`, and `.agent/skills/*`—splitting player-facing Finnish copy approval (in specs) from computed version/date bumping (before `critic-audit`) and mandatory version reporting (in the 1-Screen Curation Brief)—and remove hardcoded latest-version/count assertions in unit tests so future releases never break `pnpm run check:agent`.

## 2. Invariants & Non-Goals

- **Preserved Invariants:**
  - **Single-Ownership Docs (`AGENTS.md` §4):** Workflow rules live in `AGENTS.md` and `.agent/skills/*`; domain invariants live in `PROJECT_MAP.md`. No changelog prose (`used to`, `previously`, `was moved`, etc.) in `PROJECT_MAP.md` or `README.md`.
  - **CalVer Rules (Spec 65):** Unpadded `YYYY.M.N` (`Europe/Helsinki`), player-facing releases only, contiguous `1..K` per month, 1–3 concise Finnish noun-phrase bullets without trailing periods, and workspace `package.json` files stay at `0.1.0`.
  - **Mechanical Guardrails:** Every `.ts`/`.tsx` file stays under 500 lines and `tests/architecture.test.ts` continues to validate all `.agent/skills/*/SKILL.md` files and `specs/` sync.
- **Explicit Non-Goals:**
  - Changing the `VersionHistoryEntrySchema`, `VersionHistoryModal` UI, or `GET /api/health` contract.
  - Adding a version entry to `packages/shared/src/version-history.json` for this spec (internal workflow & test stability only).
  - Bumping workspace `package.json` versions or adding git tags / GitHub Releases automation.

## 3. Contract & Architecture

- **Version History (`packages/shared/src/version-history.json`):** `Skip (internal agent workflow & test stability)`

### 3.1 Spec Template & Drafting (`specs/TEMPLATE.md`, `.agent/skills/spec-next/SKILL.md`)

- **`specs/TEMPLATE.md`:**
  - Under `## 3. Contract & Architecture`, add a **`Version History`** bullet requiring every spec to declare one of:
    - `Skip (internal / admin / infra / refactor / test / chore)`
    - `Player-facing (Finnish bullets):` followed by 1–3 short Finnish noun-phrase bullets (2–8 words, no trailing period, no implementation jargon) — never hardcoding the `YYYY.M.N` number or date in the draft spec.
    - Optional `Amend current unpushed entry:` when intentionally coalescing a same-day follow-up spec into an unpushed release entry (default for multi-spec queues: `1 player-facing spec = 1 new YYYY.M.N entry`).
- **`.agent/skills/spec-next/SKILL.md`:**
  - Instruct the agent to always populate the `Version History` field in `specs/NN-<slug>.md` using the house style documented in `PROJECT_MAP.md` so the human curator can review/tweak the Finnish copy at spec sign-off.

### 3.2 Execution, Audit & Finalization (`.agent/skills/execute-spec`, `critic-audit`, `curate-accept`)

- **`.agent/skills/execute-spec/SKILL.md`:**
  - Move the `packages/shared/src/version-history.json` update into **Step 2 (Implement Vertical Slice & Tests)** so it runs *before* screenshots (`Step 3`) and `critic-audit` (`Step 4`): when the spec's `Version History` directive is player-facing, prepend `{ version, date, changes }` using the current `Europe/Helsinki` `YYYY-MM-DD` date, next contiguous `YYYY.M.N`, and the spec's approved Finnish bullets (or amend the newest unpushed entry if explicitly directed).
  - Reference `version-history.json` explicitly in Step 5 (`curate-accept`) so inline execution summaries cannot silently omit it.
- **`.agent/skills/critic-audit/SKILL.md`:**
  - Add a checklist item verifying `packages/shared/src/version-history.json`:
    - Matches the spec's `Version History` directive (`Skip` → untouched; `Player-facing` → prepended with valid `Europe/Helsinki` date, contiguous `YYYY.M.N`, and concise Finnish bullets matching house style without trailing periods).
    - Confirms workspace `package.json` versions were not altered.
- **`.agent/skills/curate-accept/SKILL.md`:**
  - Update Step 3 from "invent and prepend at commit time" to verifying that `packages/shared/src/version-history.json` already reflects the spec's `Version History` directive (and updating it only if a direct non-queued curation still needs it), with a pointer to `PROJECT_MAP.md` Invariant #7 for house style.

### 3.3 Always-Loaded Rules & Domain Invariant (`AGENTS.md`, `PROJECT_MAP.md`)

- **`AGENTS.md`:**
  - Under Law 5 (**The 1-Screen Curation Brief (<25 lines)**), add a mandatory **`Version:`** line:
    - Bumped: `Version: <old> → <new> ("<bullet 1>", ...)`
    - Unchanged: `Version: <current> (unchanged — internal/admin slice)`
  - Keep `CLAUDE.md` and `GEMINI.md` symlinks intact.
- **`PROJECT_MAP.md`:**
  - Add **Invariant #7: Public CalVer Versioning (`YYYY.M.N`)** under `Core Domain Invariants`:
    - Single source of truth: `packages/shared/src/version-history.json` (`APP_VERSION`, `GET /api/health`, `SettingsModal`, `VersionHistoryModal`); workspace `package.json` files stay at `0.1.0`.
    - Scope & contiguity: player-facing releases only, `Europe/Helsinki` calendar month, contiguous `1..K` per month, default 1 entry per player-facing spec.
    - Finnish copy house style: 1–3 concise noun/participle phrases (2–8 words, no trailing periods, no internal/technical jargon, e.g., `"Arkiston parannuksia"`, `"Muutettu kursorin tyyliä"`).

### 3.4 Release-Resilient Unit Tests (`tests/unit/version-history*.test.ts*`)

- **`tests/unit/version-history.test.ts`:**
  - Replace hardcoded `expect(validated).toHaveLength(14)` and `expect(APP_VERSION).toBe('2026.12.7')` with invariant assertions (`validated.length >= 14`, `APP_VERSION === VERSION_HISTORY[0]!.version`, `CALVER_REGEX.test(APP_VERSION) === true`, oldest anchor `VERSION_HISTORY.at(-1)!.version === '2026.11.1'`).
  - Test `groupVersionHistoryByMonth` against a deterministic fixture array (covering multi-month and multi-year boundaries) instead of hardcoding `VERSION_HISTORY` month counts `[7, 7]` and labels `['Joulukuu 2026', 'Marraskuu 2026']`, while still asserting `groupVersionHistoryByMonth(VERSION_HISTORY)[0]!.entries[0]!.version === APP_VERSION`.
- **`tests/unit/version-history-modal.test.tsx`:**
  - Derive the expected newest and oldest entries dynamically from `VERSION_HISTORY` (`VERSION_HISTORY[0]!`, `VERSION_HISTORY.at(-1)!`) and `groupVersionHistoryByMonth(VERSION_HISTORY)` so adding `2026.12.8` or rolling into `2027.1.1` never requires editing the modal test.

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [x] **Unit / Domain (`tests/unit/version-history.test.ts`):** Verify bundled `VERSION_HISTORY` invariants dynamically without hardcoded entry counts or latest version strings, and verify `groupVersionHistoryByMonth` ordering/labels using an explicit fixture array.
- [x] **UI Interaction (`tests/unit/version-history-modal.test.tsx`):** Verify `SettingsModal` → `VersionHistoryModal` navigation, newest-first month/entry DOM ordering, back navigation, and close/reset using `VERSION_HISTORY` dynamically.

### Visual & Mechanical Gate

- [x] **Mechanical Gate:** `pnpm run check:agent` passes 100% (including `tests/architecture.test.ts` skill/spec/doc-lint checks).
