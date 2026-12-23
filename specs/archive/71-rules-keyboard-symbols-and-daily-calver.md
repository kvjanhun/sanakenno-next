# Spec 71: Rules Keyboard Symbols & Max-One-Per-Day CalVer History

Status: shipped
Branch: spec/71-rules-keyboard-symbols-and-daily-calver

## 1. Objective

Rename the `RulesModal` keyboard card title from `"Pikanäppäimet"` to `"Pelaa näppäimistöllä"` using key symbols (`↵`, `␣`, `⌫`, `Ctrl`/`⌘`) instead of Finnish key words, and enforce a **maximum of one public CalVer version per `Europe/Helsinki` calendar day**—collapsing all multi-bump historical days in `version-history.json` (adjusting `APP_VERSION` from `2026.12.9` to `2026.12.5`) and allowing same-day follow-up releases to append bullets under that day's version.

## 2. Invariants & Non-Goals

- **Preserved Invariants:**
  - **CalVer Month Contiguity (`PROJECT_MAP.md` Invariant #7):** Versions remain unpadded `YYYY.M.N` aligned to `Europe/Helsinki` calendar months, strictly newest-first, and contiguous `1..K` within each month. Workspace `package.json` versions remain `0.1.0`.
  - **Single-Ownership Docs (`AGENTS.md` §4):** Domain invariants live in `PROJECT_MAP.md`; agent workflow rules live in `AGENTS.md` (with `CLAUDE.md` and `GEMINI.md` symlinks intact) and `.agent/skills/*`. No changelog prose (`used to`, `previously`, `no longer`, `was renamed`) in `PROJECT_MAP.md` or `README.md`.
  - **Gameplay Controls Unchanged:** `useKeyboard.ts` and `GameControls.tsx` bindings (`Enter`, `Space`, `Backspace`, `Ctrl`/`⌘`+`Backspace`, long-press `"Poista"`) remain untouched.
- **Explicit Non-Goals:**
  - Changing `VersionHistoryModal` layout, `GET /api/health` schema, or keyboard event handlers.
  - Creating a separate version bump beyond the collapsed `2026-12-23` entry (`2026.12.5`).

## 3. Contract & Architecture

- **Shared Schemas / Logic (`@sanakenno/shared` — `packages/shared/src/version-history.ts` & `version-history.json`):**
  - **`VersionHistoryEntrySchema`:** Raise the `changes` array cap from `.max(3)` to `.max(10)` (`z.array(z.string().trim().min(1)).min(1).max(10)`) so individual specs still author 1–3 concise bullets while multiple player-facing updates shipped on the same calendar day can list all distinct changes under that day's single version.
  - **`validateVersionHistory`:** Tighten date ordering from non-increasing (`entry.date > prev.date`) to **strictly decreasing** (`entry.date >= prev.date` throws), mechanically guaranteeing at most one version entry per `YYYY-MM-DD` calendar day across the entire history.
  - **Historical Collapse (`packages/shared/src/version-history.json`):**
    - Collapse every multi-release calendar day in December 2026 while preserving all distinct bullets (newest-first within each day) and renumbering December contiguously `2026.12.1`..`2026.12.5` (November `2026.11.1`..`2026.11.7` already has unique dates and stays unchanged):
      - `2026.12.5` (`2026-12-23`, collapsed from `2026.12.9` + `2026.12.8`, folding in this spec's `RulesModal` update):
        - `"Parannettu synkronointia PWA-tilassa"`
        - `"Korjauksia laiteyhdistämiseen ja sähköpostilinkkiin"`
        - `"Korjauksia peliajan laskentaan ja pisteiden yhdistämiseen"`
        - `"Kiinteä fonttikoko pitkille sanoille"`
        - `"Sanan tyhjennys pitkällä Poista-painalluksella"`
        - `"Näppäimistöohjeet Säännöt-valikkoon"` (updated from `"Pikanäppäinohjeet Säännöt-valikkoon"`)
      - `2026.12.4` (`2026-12-21`, collapsed from `2026.12.7` + `2026.12.6` + `2026.12.5`):
        - `"Versiohistoria Asetukset-valikkoon"`
        - `"Korjauksia arkiston ja saavutusten pisteytykseen"`
        - `"Apukehotteen parannuksia"`
      - `2026.12.3` (`2026-12-20`, collapsed from `2026.12.4` + `2026.12.3`):
        - `"Arkiston parannuksia"`
        - `"Kehote apujen käyttöön"`
        - `"Uusi Sanataituri-taso (55 %) ja päivitetyt saavutusrajat"`
        - `"Parannettu istunnon pysyvyyttä"`
      - `2026.12.2` (`2026-12-19`) and `2026.12.1` (`2026-12-01`): unchanged.
    - Resulting `APP_VERSION` becomes `2026.12.5` (12 entries total).
- **Frontend Slice (`@sanakenno/web` — `packages/web/src/features/modals/RulesModal.tsx`):**
  - Change the bottom card heading from `Pikanäppäimet` to `Pelaa näppäimistöllä`.
  - Replace Finnish word keycaps with symbol keycaps (keeping `Ctrl` as text for PC keyboards and adding accessible `aria-label`s on symbol `<kbd>` elements):
    - `Enter` → `<kbd aria-label="Enter">↵</kbd>`
    - `Välilyönti` → `<kbd aria-label="Välilyönti">␣</kbd>`
    - `Askelpalautin` → `<kbd aria-label="Askelpalautin">⌫</kbd>` (both standalone and in `<kbd>Ctrl</kbd>/<kbd aria-label="Command">⌘</kbd> + <kbd aria-label="Askelpalautin">⌫</kbd>`)
- **Workflow & Domain Docs (`PROJECT_MAP.md`, `AGENTS.md`, `specs/TEMPLATE.md`, `.agent/skills/*`):**
  - **`PROJECT_MAP.md` Invariant #7:** Document the maximum-one-version-per-`Europe/Helsinki`-day rule (same-day player-facing releases append to today's version entry up to 10 bullets; new `YYYY.M.N` only when today has no entry yet; 1–3 concise bullets authored per player-facing spec).
  - **`AGENTS.md`, `specs/TEMPLATE.md`, `.agent/skills/{spec-next,execute-spec,critic-audit,curate-accept}/SKILL.md`:** Align `execute-spec` Step 2, `critic-audit` Check 6, `curate-accept` Step 3, `TEMPLATE.md`, and the Curation Brief `Version:` reporting format (`<old> → <new>`, `<current> (same-day update: ...)`, or `<current> (unchanged — internal/admin slice)`) with automatic same-day coalescing.
- **Version History (`packages/shared/src/version-history.json`):** Collapse multi-release December dates to `2026.12.1`..`2026.12.5` and update the `2026-12-23` (`2026.12.5`) shortcut bullet to `"Näppäimistöohjeet Säännöt-valikkoon"`.

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [x] **Unit / Domain (`tests/unit/version-history.test.ts`):** Verify bundled `VERSION_HISTORY` passes with unique strictly-decreasing dates (`>= 12` entries, oldest `2026.11.1`); assert `validateVersionHistory` rejects two entries sharing the same `YYYY-MM-DD` calendar date; assert `changes` accepts 4–10 combined same-day bullets and rejects `0` or `11` bullets.
- [x] **UI Interaction (`tests/unit/GameplayInputAndA11y.test.tsx`):** Update the `RulesModal` keyboard section test to verify the `"Pelaa näppäimistöllä"` heading, symbol `<kbd>` elements (`↵`, `␣`, `⌫`, `Ctrl`, `⌘`), and long-press `"Poista"` copy.

### Visual & Mechanical Gate

- [x] **Visual Inspection (`pnpm run screenshot rules version-history settings`):** Inspect mobile (`390px`) and desktop (`1280px`) screenshots of `RulesModal` (bottom card `"Pelaa näppäimistöllä"` & key symbols), `SettingsModal` (`2026.12.5` badge), and `VersionHistoryModal` (collapsed December entries).
- [x] **Mechanical Gate:** `pnpm run check:agent` passes 100%
