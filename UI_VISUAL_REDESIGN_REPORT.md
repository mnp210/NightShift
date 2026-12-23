# RepoNight 3.0 — UI Visual Redesign Report

> **Design Authority:** Taste Skill (`design-taste-frontend`, `<USER_HOME>\.agents\skills\design-taste-frontend`) only. Google Stitch was not invoked or used as a layout or color reference for RepoNight 3.0.
>
> **Scope:** Frontend UI only (`apps/web/` and `DESIGN.md`). Zero modifications to Omega orchestration, Tirion execution, SonarQube integration logic, GitHub publishing, risk policy, persistence, daemon state, six-hour scheduler, or crash recovery. Local edits are uncommitted on `fix/reponight-completion` (`main` untouched; PR #1 unmerged).

---

## 1. Main Visual Improvements

1. **Original Identity — Warm Carbon & Signal Amber:** Replaced the generic dark-blue/cyan SaaS dashboard aesthetic with a distinctive instrument-grade palette (`#0C0C0E` canvas, `#111114` chrome, `#16161A` panels, `#1D1D22` raised, `#27272D` hairline rules, `#F4F4F1` warm off-white ink, `#E8A23B` Signal Amber accent) and semantic hues (`#2FB886` ok, `#E35D56` fail, `#D9A641` warn, `#5C9BE0` info). Zero violet/purple hues, zero `backdrop-filter: blur`, zero neon glows.
2. **Expressive Technical Typography:** Replaced generic sans pairing with **Space Grotesk** (display headings, tight `-0.03em` tracking), **IBM Plex Sans** (dense UI & body copy), and **IBM Plex Mono** (tabular numeric telemetry, IDs, branches, durations, tags, and uppercase eyebrows).
3. **Editorial Rhythm Over Card Soup:** Eliminated repetitive KPI card boxes and cramped grids. Organized screens with flat tonal bands, `1px` hairline rules, open asymmetric metrics ledgers, and generous breathing room.
4. **Architectural Hero Execution Band:** Added a subtle `18px` radial dot-grid ground (`.rn-hero-ground`) with a `2px` semantic status stripe at the top edge for the latest Night Shift execution, paired with strict `runId`/`reportId` data binding.
5. **Connected Agent Orchestration Pipeline:** Replaced the six-card grid with a single horizontal connected diagram (`01 Scout → 02 Analyst → 03 Coding → 04 Testing → 05 Quality → 06 Reporter`). Motion (`.rn-live-dot`) activates **only** when a run or agent is genuinely executing (`0` pulsing dots when idle) and respects `prefers-reduced-motion`.
6. **Brutal Operational Honesty:**
   - Top bar displays `WATCH IDLE` (static) when no run is active.
   - Historical failed run `wf-20261223134925-0gko01` is clearly labeled `LATEST RUN · HISTORICAL` and red `FAILED` (never `ACTIVE` or `COMPLETED`).
   - Current host runtime (`/api/health`) is separated from historical run snapshots; AI provider displays `ollama · model not exposed` / `Not exposed by /api/health` instead of hardcoding `qwen3:4b-instruct`.
   - `NOT_CONFIGURED` / `NONE` / `WARN` SonarQube gate badges render amber rather than red.
   - Stored table summary counts (`GH / Sonar`) are labeled with tooltips clarifying they differ from live `Inspect` counts.
7. **Persistent Sticky Chrome:** Sticky `240px` sidebar rail (`h-screen`) keeps the `RepoNight` brand mark, unclipped workspace repository selector (`mnp210/RepoNight-Validation`), numbered `01`–`05` navigation links, and `PR ONLY / NO MERGE` safety footer pinned while scrolling tall screens.

---

## 2. Component Architecture

- **`apps/web/src/components/ui.tsx` *(new)*:** Centralized reusable primitives — `SignalTag`, `BandHeading`, `StatusText`, `ProgressBar`, `DiagnosticDisclosure`, and bespoke inline SVG `RepoNightMark`.
- **`apps/web/src/components/diagnostics.ts` *(new)*:** Extracted `splitDiagnosticText()` helper out of `ui.tsx` to preserve React Fast Refresh purity (`0` ESLint warnings).
- **`apps/web/src/components/StatusBadge.tsx`:** Thin backwards-compatible wrapper delegating directly to `SignalTag` (zero duplicate badge styling).
- **`apps/web/src/App.tsx`:** Sticky `240px` sidebar rail, neutral active row (`#1D1D22`) with `2px` `#E8A23B` left bar, inline pending-review count badge, and `48px` top command bar.
- **Screens:**
  - `DashboardSection.tsx` — editorial header, `.rn-hero-ground` hero band with expandable runtime error disclosure, connected 6-stage pipeline, asymmetric hairline metrics ledger with test pass/fail ratio bar, activity timeline, split `Current Host Runtime` vs `Historical Run Snapshot` health panel, and Recent Executions table.
  - `RepositoriesSection.tsx` — `Repository Control` header rhythm, quiet inline hairline summary strip (`Sonar Findings (Stored)`), dual Octokit / SonarQube Cloud integration strip, searchable/filterable master-detail table (`8/4` split, `GH / Sonar` ratio, full `Actions` column without inner scroll), and live inspection drawer.
  - `ControlCenterSection.tsx` — `Automation Console` split with unclipped `Target Repository` select, `aria-pressed` task scope toggles, flat safety policy checklist, anchored `Start Night Shift`/`Stop` controls (with explicit CLI-only note for Resume), `LATEST RUN · HISTORICAL` execution telemetry, and bounded Console Event Log.
  - `MorningReportSection.tsx` — `Engineering Audit Record` with accurate `FAILED` verdict, two-tier Discovery vs Outcomes ledger, Verification Checks, amber `NOT_CONFIGURED` SonarQube badge, Fix Details & Task Audit with `DiagnosticDisclosure`, Publishing/PRs, Human Intervention, and bounded Diagnostic Evidence columns.
  - `SettingsSection.tsx` — read-only `ENV-MANAGED · READ ONLY` hairline rows probed live from `/api/health`, aligned toolchain version pills (`Omega`, `Git CLI`, `Tirion CLI`), safety policy flags, and honest `Not exposed by /api/health` active model row.

---

## 3. Files Modified & Added

### Modified
- `DESIGN.md` (rewritten to match the actual RepoNight 3.0 Warm Carbon & Signal Amber system)
- `apps/web/index.html`
- `apps/web/src/index.css`
- `apps/web/src/App.tsx`
- `apps/web/src/components/StatusBadge.tsx`
- `apps/web/src/components/DashboardSection.tsx`
- `apps/web/src/components/RepositoriesSection.tsx`
- `apps/web/src/components/ControlCenterSection.tsx`
- `apps/web/src/components/MorningReportSection.tsx`
- `apps/web/src/components/SettingsSection.tsx`

### Added
- `apps/web/src/components/ui.tsx`
- `apps/web/src/components/diagnostics.ts`
- `docs/screenshots/v3.0/` (8 verified browser screenshots)
- `UI_VISUAL_REDESIGN_REPORT.md` (this report)

*(Previous `v2.1` Stitch artifacts in `UI_VISUAL_REFINEMENT_REPORT.md` and `docs/screenshots/v2.1/` were left untouched as historical artifacts.)*

---

## 4. API & Data States Verified

- **Connected live backend:** `http://localhost:4000/api/health` (`200 OK`, `reponight-api v0.1.0`, `Node v26.7.0`, Git `2.56.0.windows.4`, Tirion `0.6.0.998+810b44006d6a`, Omega loaded, `llmProvider: "ollama"`).
- **Workflow failure state:** Verified honestly on `wf-20261223134925-0gko01` (`FAILED`, `0s`, expandable `DiagnosticDisclosure` showing exact storage encryption error in both Operations and Morning Reports).
- **Historical execution state:** Clearly labeled `LATEST RUN · HISTORICAL` / `HISTORICAL EXECUTION` with zero pulsing animations; top bar displays `WATCH IDLE`.
- **Report switching:** Verified `wf-20261223134925-0gko01` (`Discovered: 0`) ↔ `wf-20261222112903-pupl58` (`Discovered: 18`).
- **Workspace selector & Refresh:** Switched `mnp210/RepoNight-Validation` ↔ `mnp210/NightShift` and refreshed without error.
- **Repository search, filter, Inspect & Add form:** Search (`"smoke"`), filter (`All` / `Sonar linked` / `Unlinked`), live `Inspect` drawer (`1` GitHub issue, `20` SonarQube findings, `ERROR` gate), and `Add Repository` toggle all verified without mutating data.
- **Offline / empty-state handling:** Built into every view (`—` vs `0` distinction, flat skeleton loaders, single-line empty explanations). Note: `api:down` offline mode was not simulated by killing `:4000` during the live session.

---

## 5. Browser Viewport & Visual Audit Results

### Responsive Overflow Matrix (`document.documentElement.scrollWidth <= window.innerWidth`)

All **20 combinations** passed with **0 outer horizontal overflow**:

| Screen | `1600×900` | `1440×900` | `1366×768` | `1024×768` |
|---|---|---|---|---|
| `01 Operations` | `1592 / 1600` (PASS) | `1432 / 1440` (PASS) | `1358 / 1366` (PASS) | `1016 / 1024` (PASS) |
| `02 Repositories` | `1600 / 1600` (PASS) | `1432 / 1440` (PASS) | `1358 / 1366` (PASS) | `1016 / 1024` (PASS) |
| `03 Control Center` | `1600 / 1600` (PASS) | `1440 / 1440` (PASS) | `1358 / 1366` (PASS) | `1016 / 1024` (PASS) |
| `04 Morning Reports` | `1592 / 1600` (PASS) | `1432 / 1440` (PASS) | `1358 / 1366` (PASS) | `1016 / 1024` (PASS) |
| `05 Settings` | `1600 / 1600` (PASS) | `1440 / 1440` (PASS) | `1358 / 1366` (PASS) | `1016 / 1024` (PASS) |

### Post-Polish Verification
- **02 Repositories inner table (`1440×900`, `Inspect` open):** Fixed initial `7/5` clipping regression by moving to `8/4` split with compact cell padding → `scrollWidth: 754 === clientWidth: 754` (**0 inner overflow**; full `Actions` header, `Inspect`, and Disconnect icon visible).
- **Sticky `240px` sidebar:** Pinned at viewport height on scroll (`scrollY: 547`); `mnp210/RepoNight-Validation` unclipped; `PR ONLY / NO MERGE` always visible.
- **Settings `Tirion CLI` row:** Version pill (`0.6.0.998+810b44006d6a`) aligned right on one line with `Git CLI` and `Omega Core / SDK / Memory`.
- **Operations `1024×768`:** `0 / 0` stays on one line inside `Test Suite (Pass / Fail)`.
- **Operations `Run Branch`:** Full branch `reponight/night-shift/wf-20261223134925-0gko01` fits unclipped.
- **Control Center a11y:** Task scope toggles expose `aria-pressed`.

### Automated DOM, Font & Console Audit
- **Console:** `0` errors, `0` warnings.
- **Loaded fonts (`document.fonts`):** `Space Grotesk` (1 loaded), `IBM Plex Sans` (3 loaded), `IBM Plex Mono` (3 loaded).
- **`backdrop-filter: blur` count:** `0`.
- **Violet / purple hues (HSL 255–320°, S > 20%):** `0`.
- **`.rn-live-dot` elements while idle:** `0`.
- **`body` computed background:** `rgb(12, 12, 14)` (`#0C0C0E`).

### Captured Screenshots (`docs/screenshots/v3.0/`)
- `01-operations-1440x900-top.png`
- `01-operations-1440x900-lower.png`
- `01-operations-1600x900.png`
- `01-operations-1024x768.png`
- `02-repositories-1440x900.png`
- `03-control-center-1440x900.png`
- `04-morning-reports-1440x900.png`
- `05-settings-1440x900.png`

---

## 6. Actual Validation Results

Executed after the final edit to `RepositoriesSection.tsx`:

| Command | Result | Details |
|---|---|---|
| `npx.cmd vitest run tests/frontend-api-client.test.ts` | **PASS** (exit `0`) | `1 passed (1)`, `2 passed (2)` |
| `npm.cmd run typecheck --workspace=@reponight/web` | **PASS** (exit `0`) | `tsc -b --noEmit` |
| `npm.cmd run lint` | **PASS** (exit `0`) | `eslint .` — **0 errors, 0 warnings** |
| `npm.cmd run build --workspace=@reponight/web` | **PASS** (exit `0`) | `dist/index.html 1.27 kB`, `index-ClDG8SKF.css 25.48 kB`, `index-BH6YYL7B.js 312.88 kB` |

*(Backend test suite was not re-run because no backend, shared, policy, or scheduler files were modified.)*

---

## 7. Remaining Visual & Functional Limitations

1. **Active model metadata gap:** `/api/health` returns `credentials.llmProvider` (`"ollama"`) but does not expose `OMEGA_MODEL_ID`. The UI accurately renders `ollama · model not exposed` / `Not exposed by /api/health`.
2. **Stored vs live repository counts:** The Repositories table renders stored summary counts (`GH / Sonar`, `Gate`), while clicking `Inspect` fetches live GitHub issues and SonarQube findings. Tooltips clarify this difference; automatic write-back of stored summary counts after `Inspect` is out of UI-only scope.
3. **Local path in Settings screenshot:** The local `05-settings-1440x900.png` screenshot shows the host's live `Tirion CLI` executable path returned by `/api/health`. Sanitize or omit that screenshot before any public repository commit.
4. **Offline state test:** Verified in code and CSS; live offline mode was not triggered by stopping `:4000`.
5. **Minor `1024×768` label truncation:** `Test Suite (Pass / Fail)` truncates gracefully to `Test Suite (Pas...` beside `0 / 0` at `1024×768`.
6. **Start Night Shift not clicked during UI QA:** Avoided creating additional failed runs on disk due to the separate backend encryption key mismatch documented below.

---

## 8. Separate Backend Issue Discovered (NOT Modified)

Clicking **Start Night Shift** in the web UI fails immediately (`~35 ms`) on this host. Exact error from `runs/night-shift-runs.json` for `wf-20261223134925-0gko01` (`startedAt: 2026-12-23T13:49:25.636Z`, `finishedAt: 2026-12-23T13:49:25.671Z`, `durationMs: null`):

> `The workflow-runs store at <REPO_ROOT>\runs\checkpoints\omega-workflow-runs.json is encrypted with a different store key than this process has (OMEGA_STORE_KEY, else <USER_HOME>\.omega\store.key). Nothing was changed. Set OMEGA_STORE_KEY to the key the store was written with (32 random bytes as base64, for example from openssl rand -base64 32), or restore the key file it was written with.`

*(Paths sanitized with `<REPO_ROOT>` and `<USER_HOME>` above.)*

### Remediation Options (outside this UI-only task)
1. Restore the original `OMEGA_STORE_KEY` environment variable or `<USER_HOME>\.omega\store.key` file used when `runs/checkpoints/omega-workflow-runs.json` was created, **or**
2. Archive/move the old encrypted `omega-workflow-runs.json` file (keeping a backup copy) so Omega initializes a fresh store encrypted with the current process key.
