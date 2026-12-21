# Spec 65: Public Version Numbering & Version History Modal

Status: shipped
Branch: spec/65-version-history-and-changelog-modal

## 1. Objective

Introduce unpadded CalVer (`YYYY.M.N`, `Europe/Helsinki`) version numbering for player-facing releases backed by a single structured JSON source of truth in `@sanakenno/shared`, expose `version` in `GET /api/health`, add a public `Versiohistoria` modal reachable from `SettingsModal`, backfill the Oct–Dec 2026 player-facing release history, and wire ongoing maintenance into `.agent/skills/curate-accept/SKILL.md`.

## 2. Invariants & Non-Goals

- **Preserved Invariants:**
  - **Format & Timezone:** Version strings strictly match `YYYY.M.N` with unpadded month (`1`–`12`), positive integer `N` starting at `1` each month, and no `v` prefix (e.g., `2026.1.1`, `2026.10.1`, `2026.12.7`). Month boundaries follow `Europe/Helsinki`.
  - **Player-Facing Scope Only:** Only meaningful player-facing releases increment `N` and appear in `version-history.json`; pure admin, infrastructure, refactor, test, and chore changes do not bump the public version, keeping monthly `N` contiguous (`1..K`) with zero gaps.
  - **Offline-First & Zero DB Round-Trips:** History is statically bundled via `@sanakenno/shared` (JSON data file exempt from the 500-line `.ts`/`.tsx` cap in `tests/architecture.test.ts`), requiring zero Turso queries, working offline in the PWA, and working in Docker builds where `.git` is excluded.
  - **Language & Naming:** All user-facing UI strings and release descriptions are in Finnish; code, schemas, and tests are in English. Never use internal migration/rewrite nicknames in public copy.
  - **Quiet UI & Design Tokens:** No unread dots, badges, or main-screen footer clutter. Use `var(--color-*)` tokens exclusively (zero hardcoded hex colors in `.tsx`) and keep every `.ts`/`.tsx` file under 500 lines.
- **Explicit Non-Goals:**
  - Storing version history in SQLite/Turso or editing releases from `#/admin`.
  - Generating version history from `git log` at build/runtime or linking entries to GitHub commits.
  - Adding "What's new" unread indicators, pop-up banners, or `localStorage` seen-version state.
  - Changing `createMaintenanceApp()`'s `/api/health` response payload (`{ status: 'maintenance' }`).
  - Including pure admin, infra, or internal refactor changes in the public version list.

## 3. Contract & Architecture

### 3.1 Shared Version History & Schema (`@sanakenno/shared`)

- **`packages/shared/src/version-history.json`:**
  - Newest-first JSON array of `{ version, date, title, changes }` objects containing the 22 curated Oct–Dec 2026 player-facing releases (`2026.10.1`–`2026.10.3`, `2026.11.1`–`2026.11.12`, `2026.12.1`–`2026.12.7`).
- **`packages/shared/src/version-history.ts`:**
  - Import JSON via ESM import attribute: `import rawVersionHistory from './version-history.json' with { type: 'json' };` (compatible with Node 22 native ESM, `tsc -p tsconfig.build.json`, Vite, and Vitest, with zero Node `fs` I/O).
  - Export `CALVER_REGEX = /^\d{4}\.(?:[1-9]|1[0-2])\.[1-9]\d*$/`.
  - Export `VersionHistoryEntrySchema` (`version` matching `CALVER_REGEX`, `date` matching `YYYY-MM-DD`, non-empty `title`, `changes` array of 1–3 non-empty strings), `VersionHistorySchema` (non-empty array), and `type VersionHistoryEntry`.
  - Export pure helpers:
    - `validateVersionHistory(entries)` verifying schema validity, `version` `YYYY.M` matching `date`'s year and unpadded month, unique versions, strict newest-first order by `(year, month, N)` and non-increasing `date`, and contiguous `1..K` numbering within every `YYYY.M` month.
    - `formatFinnishDate(isoDate)` formatting `YYYY-MM-DD` as `D.M.YYYY` (e.g., `2026-12-21` → `21.12.2026`).
    - `groupVersionHistoryByMonth(entries)` grouping newest-first entries under Finnish capitalized month + year labels (`Joulukuu 2026`, `Marraskuu 2026`, `Lokakuu 2026`).
  - Export `VERSION_HISTORY: readonly VersionHistoryEntry[]` and `APP_VERSION: string` (`VERSION_HISTORY[0]!.version`).
- **`packages/shared/src/schemas/health.ts`:**
  - Add `version: z.string().regex(CALVER_REGEX)` to `HealthResponseSchema`.
- **`packages/shared/src/index.ts`:**
  - Re-export `APP_VERSION`, `CALVER_REGEX`, `VERSION_HISTORY`, `VersionHistoryEntrySchema`, `VersionHistorySchema`, `validateVersionHistory`, `formatFinnishDate`, `groupVersionHistoryByMonth`, and their types.
- Verify `pnpm --filter @sanakenno/shared build` emits `packages/shared/dist/version-history.json` alongside compiled JS so `node packages/server/dist/index.js` loads it cleanly.

### 3.2 Server Health Endpoint (`@sanakenno/server`)

- **`packages/server/src/features/health/health.routes.ts`:**
  - Import `APP_VERSION` from `@sanakenno/shared` and include `version: APP_VERSION` in the `GET /api/health` JSON payload.

### 3.3 Frontend Modal & Settings Entry (`@sanakenno/web`)

- **`packages/web/src/features/gameplay/icons.tsx`:**
  - Add `HistoryIcon` wrapping `History` from `lucide-react` (`size={14} strokeWidth={2.2} aria-hidden="true"`).
- **`packages/web/src/features/gameplay/useUiStore.ts`:**
  - Add `showVersionHistory: boolean` (default `false`), `setShowVersionHistory: (show: boolean) => void`, and reset `showVersionHistory: false` in `resetUi()`.
- **`packages/web/src/features/modals/SettingsModal.tsx`:**
  - Add optional `onOpenVersionHistory?: () => void` prop.
  - Inside `data-testid="settings-footer-card"` (between `Lisenssit` and the `erez.ac` / `GitHub` 2-column grid), render a quiet full-width button row (`data-testid="open-version-history-button"`) matching the bordered `rounded-lg` `Lisenssit` row style: left side `HistoryIcon` + `"Versiohistoria"`, right side monospace `APP_VERSION` (`var(--color-text-tertiary)`) + `ChevronRightIcon`.
- **`packages/web/src/features/modals/VersionHistoryModal.tsx`:**
  - Statically bundled native `<dialog>` modal using `ModalShell` (`title="Versiohistoria"`, `titleId="version-history-modal-title"`, `onBack`, `backLabel="Takaisin asetuksiin"`, `headerMeta` showing a compact `APP_VERSION` pill).
  - Renders `groupVersionHistoryByMonth(VERSION_HISTORY)` newest-first: clean Finnish month heading (`Joulukuu 2026`, `Marraskuu 2026`, `Lokakuu 2026`), and per-release `rounded-xl` cards (`var(--color-bg-secondary)`) displaying:
    - Top row: monospace version badge + right-aligned Finnish date (`21.12.2026`).
    - Short Finnish title (`var(--color-text-primary)`).
    - Bulleted list of 1–3 concise Finnish release points (`var(--color-text-secondary)`).
- **`packages/web/src/features/gameplay/GameplayView.tsx`:**
  - Wire `showVersionHistory` from `useUiStore`.
  - Pass `onOpenVersionHistory` into `SettingsModal` (closes Settings, opens `VersionHistoryModal`).
  - Mount `VersionHistoryModal` with `onClose={() => setShowVersionHistory(false)}` and `onBack={() => { setShowVersionHistory(false); setShowSettings(true); }}`.
- **`scripts/screenshot-targets.ts`:**
  - Add `desktop-version-history`, `mobile-version-history`, and `mobile-version-history-light` screenshot targets opening `Versiohistoria` from `Asetukset`.

### 3.4 Agent Workflow Maintenance (`.agent/skills/curate-accept/SKILL.md`)

- Add a step before the final `check:agent` and commit: when a finalized spec includes player-facing changes, prepend a new Finnish entry to `packages/shared/src/version-history.json` using the current `Europe/Helsinki` `YYYY-MM-DD` date and next contiguous `YYYY.M.N` version for that month (skipping pure admin, infra, refactor, test, or chore slices).

### 3.5 Proposed Historical Backfill (Oct–Dec 2026, 22 Entries)

| Version   | Date       | Title                                           | Summary Points                                                                                                                                                                                                                                                                                                                                         |
| --------- | ---------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `2026.12.7` | 2026-12-21 | Versiohistoria                                  | Lisätty julkinen *Versiohistoria*-ikkuna Asetukset-valikkoon, josta voi seurata Sanakennon uudistuksia ja päivityksiä.                                                                                                                                                                                                                                 |
| `2026.12.6` | 2026-12-21 | Arkiston, saavutusten ja pisteytyksen korjauksia | Aiempien ja ajastettujen kennojen sanalistat lukitaan, jotta sanakirjamuutokset eivät muuta jo pelattujen kennojen pisteytystä. Korjattu *Täysi kenno* -tilan ja synkronoitujen pisteiden yhdenmukaisuus arkiston ja saavutusten välillä.                                                                                                             |
| `2026.12.5` | 2026-12-21 | Apuvinkin ajastus ja piilotus                   | Apuvinkki sulkeutuu automaattisesti 8 sekunnin kuluttua, näkyy enintään kerran päivässä ja sen voi piilottaa pysyvästi kaikilla laitteilla. Tuntemattoman sanan virheilmoitus pidetty lyhyenä (*Ei sanakirjassa*).                                                                                                                                     |
| `2026.12.4` | 2026-12-20 | Arkiston pikasiirtymä ja vinkki apuihin         | Arkistoon lisätty yhteenveto pelatuista kennoista, vaikeustasokuvaus ja *"Seuraava pelaamaton"* -pikapainike. Kolmen hylätyn arvauksen jälkeen uusi pelaaja saa huomaamattoman vinkin Avut-valikosta.                                                                                                                                                  |
| `2026.12.3` | 2026-12-20 | Sanataituri-taso ja uudet saavutusrajat         | Lisätty uusi *Sanataituri*-taso (55 %) taitotasojen väliin ja tasapainotettu saavutusten tavoiterajoja. Parannettu istunnon pysyvyyttä pitkäaikaisessa käytössä sekä karsittu harvinaisia epäsanoja sanakirjasta.                                                                                                                                      |
| `2026.12.2` | 2026-12-19 | Hieno syöttökursori ja ohuet reunaviivat        | Sanasyötteen paksu pystyviiva korvattu ohuella, pehmeästi vilkkuvalla teemavärisellä kursorilla. Käyttöliittymän reunaviivoja, jakajia ja edistymispalkin tasomerkkejä ohennettu tarkemmille näytöille.                                                                                                                                                |
| `2026.12.1` | 2026-12-01 | Ulkoasun ja kontrastin yhtenäistäminen          | Painikkeiden, merkkien ja korttien pyöristykset sekä tekstikontrastit yhtenäistetty kaikissa teemoissa. Näppäimistöfokuksen korostus selkeytetty kautta sovelluksen.                                                                                                                                                                                  |
| `2026.11.12` | 2026-11-30 | Asetusten, sääntöjen ja jakotekstin viimeistely | Asetusten väriteemavalitsin ja Automaattinen-teematila selkeytetty sekä tietosuoja-, lisenssi- ja linkkikortti yhdistetty. Säännöt-ikkunaan lisätty laskuri seuraavaan kennoon, arkistoon sanamäärä (`n/N sanaa`) ja jakotekstiin `Sanakenno #N` -otsikko.                                                                                              |
| `2026.11.11` | 2026-11-21 | Apujen, paljastusten ja teeman synkronointi     | Avatut avut, paljastetut arkistokennot ja laitteen tumma/vaalea teema synkronoituvat ja reagoivat luotettavasti eri laitteilla. Pitkät sanat skaalautuvat syöttökenttään, yhdysmerkkisanat näytetään oikeassa perusmuodossaan ja kennoa voi käyttää myös näppäimistöllä. Aktiivinen peliaika lasketaan tarkasti välilehtien ja laitteiden välillä, ja iOS Safarin ikkunakorkeus korjattu. |
| `2026.11.10` | 2026-11-17 | Offline-pelituki ja zoomaus                     | Jo ladattua päivän kennoa voi pelata ilman internetyhteyttä, ja synkronoinnin yhteystila näkyy Asetuksissa. Sivun nipistyszoomaus sallittu saavutettavuuden parantamiseksi ilman tahatonta kenttäzoomia.                                                                                                                                               |
| `2026.11.9` | 2026-11-15 | Yhtenäiset pelin ilmoitukset                    | Saavutus-, kirjain- ja avuitta-ilmoitukset kootaan yhtenäiseen palkkiin edistymispalkin alle, pitäen sanapalautteen selkeänä. Täyden kennon saavuttamisen jälkeen jakopainike pysyy käytettävissä muiden syöttöpainikkeiden lukittuessa.                                                                                                               |
| `2026.11.8` | 2026-11-11 | 6-numeroinen parituskoodi ja tietosuojaosio     | Laitteiden yhdistäminen onnistuu nyt nopealla 6-numeroisella koodilla tai kertakäyttöisellä linkillä. Asetuksiin lisätty Tietosuoja-osio, ja sanapäätevihjeiden suomenkielisiä päätteitä parannettu.                                                                                                                                                    |
| `2026.11.7` | 2026-11-09 | Tarkempi synkronoitujen laitteiden seuranta     | Laitesynkronointi poistaa päällekkäiset istunnot ja näyttää yhdistettyjen laitteiden tarkan määrän. Selkeytetty saavutusten kuvauksia ja yksiköitä.                                                                                                                                                                                                    |
| `2026.11.6` | 2026-11-08 | Selkeämmät valintaikkunat                       | Kaikki ikkunat (Arkisto, Tilastot, Säännöt, Asetukset ja Synkronointi) yhtenäistetty kiinteällä otsikkopalkilla.                                                                                                                                                                                                                                      |
| `2026.11.5` | 2026-11-07 | Kalenteriarkisto                                | Arkisto uudistettu kuukausikalenteriksi, josta näkee kunkin päivän edistymisen ja voi siirtyä suoraan valittuun kennoon. Päivän yhteenvetokortti näyttää kennon tilanteen sekä mahdollisuuden tarkastella ratkaisuja.                                                                                                                                  |
| `2026.11.4` | 2026-11-05 | Saavutukset, laitehallinta ja avoimet lisenssit | Uudet pelaajasaavutukset viidellä taitotasolla Tilastot-ikkunassa sekä tarkempi päiväputken laskenta (vain päivän kennon löydetyt sanat). Yhtenäinen laitesynkronoinnin tilanäyttö ja laitteen irrotus Asetuksissa, sekä kattava avoimen lähdekoodin ja aineistojen lisenssilista. Apupaneelin oletustila määräytyy kennokohtaisesti sen mukaan, onko apuja avattu. |
| `2026.11.3` | 2026-11-03 | Uudistettu edistymispalkki                      | Täysleveä 0–100 % edistymispalkki tasomerkeillä ja selkeämmällä avuitta-merkinnällä. Apupaneeli on oletuksena suljettuna, ja mobiilisovelluksen turha vierityspomppu estetty.                                                                                                                                                                          |
| `2026.11.2` | 2026-11-02 | Tarkemmat vihjeet ja selkeämpi taulukko         | Vihjeet-välilehdellä pangrammit, yleisimmät sananalut ja päätteet voi nyt avata erikseen. Sanataulukon sarakkeet tasattu tasalevyisiksi ja vihjeet järjestetty jäljellä olevien sanojen mukaan.                                                                                                                                                        |
| `2026.11.1` | 2026-11-01 | Uusi tunnus ja mobiiliasettelu                  | Uusi kolmikennoinen Sanakenno-logo ja sovelluskuvake. Mobiilinäkymän mitoitus viimeistelty eri näyttöleveyksille, ja kennon kirjaimet pysyvät pystyssä sekoitettaessa.                                                                                                                                                                                |
| `2026.10.3` | 2026-10-31 | Sanakirjan siivous ja yhdysmerkkisanat          | Kotuksen sanalista siivottu epäsanoista sekä pelkistä etu- ja jälkiliitteistä. Yhdysmerkilliset sanat (kuten *aamu-uninen*) hyväksytään sekä yhdysmerkillä että ilman, ja ne linkittyvät suoraan Kielitoimiston sanakirjaan.                                                                                                                           |
| `2026.10.2` | 2026-10-29 | Vaiheittaiset avut ja nopeampi arkisto          | Uudistettu, vaiheittain avattava apupaneeli (alkukirjaimet, sanataulukko ja lisävihjeet) sekä tasonedistymispalkki. Nopeampi arkiston lataus sekä tarkemmat välimatkat ja asettelu mobiililaitteille.                                                                                                                                                  |
| `2026.10.1` | 2026-10-28 | Uudistettu Sanakenno                            | Uudelleenrakennettu nopeampi ja vakaampi Sanakenno uudella käyttöliittymällä ja sovellusasennuksella (PWA). Päivittäiset kennot, arkisto, tilastot, säännöt, teemavalitsin ja laitteiden välinen synkronointi.                                                                                                                                         |

## 4. Acceptance Criteria & Verification

### New / Updated Tests (real boundaries, not mock-only)

- [x] **Unit / Domain (`tests/unit/version-history.test.ts`):** Verify `VERSION_HISTORY` passes `validateVersionHistory`, `APP_VERSION` equals the newest entry, `formatFinnishDate` and `groupVersionHistoryByMonth` produce expected Finnish output, and `validateVersionHistory` rejects zero-padded months (`2026.01.1`), `v`-prefixed versions, `date`/`YYYY.M` mismatches, duplicate versions, non-contiguous per-month `N` (gaps), and out-of-order entries.
- [x] **Integration (`tests/integration/health.test.ts` & `tests/integration/compiled-server-boot.test.ts`):** Verify `GET /api/health` includes `version: APP_VERSION` matching `HealthResponseSchema`, and compiled `node packages/server/dist/index.js` boots cleanly with bundled `version-history.json`.
- [x] **UI Interaction (`tests/unit/version-history-modal.test.tsx`):** Verify clicking `"Versiohistoria"` in `SettingsModal` opens `VersionHistoryModal`, renders month groups and release entries newest-first, clicking the back button returns to `SettingsModal`, and closing closes the modal.

### Visual & Mechanical Gate

- [x] **Visual Inspection (`pnpm run screenshot settings version-history`):** Inspect desktop (1280px) and mobile (390px, dark & light) screenshots of `settings` and `version-history`.
- [x] **Mechanical Gate:** `pnpm run check:agent` passes 100%.
- [x] **Docs:** Update `PROJECT_MAP.md` (`@sanakenno/shared`, `health`, `modals`, and `screenshot-targets.ts` descriptions) and `.agent/skills/curate-accept/SKILL.md`.
