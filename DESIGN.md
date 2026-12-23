---
name: "RepoNight 3.0 Design System"
description: "Warm Carbon & Signal Amber design system for RepoNight, built from Taste Skill principles for an autonomous engineering operations platform."
---

## 1. Design Philosophy

RepoNight ("Your codebase gets a maintenance team while you sleep.") is an autonomous software engineering operations platform connecting GitHub, SonarQube Cloud, Omega orchestration, Tirion code editing, local validation, and persistent workflow checkpoints.

RepoNight 3.0 replaces generic blue/cyan SaaS dashboard patterns with a calm, instrument-grade aesthetic anchored in **Warm Carbon** neutrals and **Signal Amber** accents:

- **One central story:** An autonomous engineering team working on a real software repository — what is happening inside the repo, what each agent is doing, and what has actually been verified.
- **Hierarchy without card soup:** Flat tonal surfaces (`#0C0C0E` → `#111114` → `#16161A` → `#1D1D22`), 1px hairline rules (`#27272D`), open typographic ledgers, and connected workflow rails replace heavy drop shadows and repetitive card grids.
- **Brutal operational honesty:** Historical runs are never rendered as live. Zero values never masquerade as unavailable data. Unexposed runtime metadata (such as the active `OMEGA_MODEL_ID` not returned by `/api/health`) is stated plainly rather than hardcoded. Real backend errors surface verbatim inside bounded, expandable disclosures.
- **Restraint over ornament:** Zero violet/purple hues, zero glassmorphism (`backdrop-filter: blur`), zero neon glow effects, and zero decorative motion on idle agents.

---

## 2. Brand Identity

- **Wordmark:** `RepoNight` set in `Space Grotesk` (semibold, tight `-0.02em` tracking).
- **Brand Mark (`RepoNightMark`):** Compact bespoke inline SVG (`24×24`, `5px` rounded square `#16161A`, `#3A3A44` hairline border, Signal Amber `#E8A23B` crescent moon, and `#F4F4F1` watch dot).
- **Tagline:** *"Your codebase gets a maintenance team while you sleep."*
- **Safety Posture:** Persistent sidebar footer displays `PR ONLY / NO MERGE`.

---

## 3. Color Tokens

Defined in [`apps/web/src/index.css`](apps/web/src/index.css) as both Tailwind v4 `@theme` variables and `:root` custom properties.

### Surfaces & Borders (Warm Carbon)

| Token | CSS Variable | Hex | Usage |
|---|---|---|---|
| Canvas | `--rn-canvas` | `#0C0C0E` | Primary page background, code/log wells, input grounds |
| Chrome | `--rn-chrome` | `#111114` | Sidebar rail, top command bar, hero band ground, table headers |
| Panel | `--rn-panel` | `#16161A` | Primary bounded panels, secondary buttons, neutral tags |
| Raised | `--rn-raised` | `#1D1D22` | Hover states, active sidebar item, loading skeletons |
| Rule | `--rn-rule` | `#27272D` | 1px hairline borders, horizontal dividers, row separators |
| Rule Strong | `--rn-rule-strong` | `#3A3A44` | Emphasized hover borders, neutral progress bars, brand frame |

### Ink

| Token | CSS Variable | Hex | Usage |
|---|---|---|---|
| Ink | `--rn-ink` | `#F4F4F1` | Warm off-white primary text, headings, KPI figures |
| Ink 2 | `--rn-ink-2` | `#B0B0B8` | Supporting prose, descriptions, metadata values |
| Ink 3 | `--rn-ink-3` | `#83838F` | Eyebrow meta, table headers, timestamps, placeholders |

### Accent & Semantic Status (Zero Violet / Purple)

| Role | Solid | Soft Container | Container Ink | Meaning |
|---|---|---|---|---|
| Signal Amber (Accent) | `#E8A23B` | `#291F0F` | `#F0B45A` | Primary action, active nav bar, running pulse, branch highlights, eyebrow labels |
| Verified Green (`ok`) | `#2FB886` | `#0D241C` | `#5AD4A5` | Succeeded stages, completed runs, passed checks, connected integrations |
| Failure Red (`fail`) | `#E35D56` | `#2B1413` | `#F2938E` | Failed runs/tasks/agents, offline API, blocked/error quality gates |
| Caution Ochre (`warn`) | `#D9A641` | `#261E0F` | `#ECC66E` | Stopped/recovering runs, skipped policy items, `NOT_CONFIGURED`/`NONE`/`WARN` gates |
| Info Slate Blue (`info`) | `#5C9BE0` | `#112033` | `#8EC0F3` | Queued/pending tasks, informational GitHub accent |

Primary CTA text on Signal Amber (`#E8A23B`) uses `#1A1205` for strong foreground contrast.

---

## 4. Typography

Loaded via Google Fonts in [`apps/web/index.html`](apps/web/index.html). All numeric telemetry, IDs, timestamps, branch names, counts, and durations use `tabular-nums`.

| Role | Family | Size / Line Height | Weight | Tracking |
|---|---|---|---|---|
| Display Hero (`h1` Dashboard) | `Space Grotesk` | `26px / 32px` | `600` | `-0.03em` |
| Page Title (`h1` Sub-pages) | `Space Grotesk` | `24px / 30px` | `600` | `-0.03em` |
| Band Heading (`BandHeading`) | `Space Grotesk` | `14px / 20px` | `600` | `-0.01em` |
| Hero KPI Figures | `IBM Plex Mono` | `26px–32px` | `600` | `-0.02em` |
| Body Default | `IBM Plex Sans` | `13px / 1.5` | `400` | `0` |
| Dense UI / Controls / Table Rows | `IBM Plex Sans` | `12px / 18px` | `400–600` | `0` |
| Mono Data / Tags / IDs | `IBM Plex Mono` | `11px–12px` | `400–500` | `0.03em` tags |
| Eyebrow Labels | `IBM Plex Mono` | `11px` uppercase | `400–500` | `0.10em` |

---

## 5. Layout & Shell Architecture

- **Persistent Sidebar Rail:** `240px` wide (`--rn-sidebar-width`), sticky `h-screen`, `#111114` ground, 1px `#27272D` right rule. Five numbered navigation destinations (`01`–`05`):
  - `01 Operations` (`DashboardSection`)
  - `02 Repositories` (`RepositoriesSection`)
  - `03 Control Center` (`ControlCenterSection`)
  - `04 Morning Reports` (`MorningReportSection`)
  - `05 Settings` (`SettingsSection`)
  - Active item uses neutral `#1D1D22` fill with a `2px` Signal Amber `#E8A23B` left bar (no glowing pill boxes). Pending human-review count appears inline when > 0.
- **Top Command Bar:** `48px` tall (`--rn-topbar-height`), `#111114` ground, 1px `#27272D` bottom rule. Displays the active workspace repository selector, compact live posture tag (`WATCH IDLE` static vs `ACTIVE RUN` pulsing only when genuinely running/queued/recovering), and refresh action.
- **Content Grid:** Fluid desktop canvas (`#0C0C0E`) using asymmetric 12-column sections (`xl:grid-cols-12`, `sm:grid-cols-12`) separated by `space-y-8` / `space-y-9` vertical rhythm and crisp 1px horizontal rules.
- **Hero Architectural Ground (`.rn-hero-ground`):** Subtle `18px` radial dot-grid (`rgba(244, 244, 241, 0.055)`) reserved strictly for the Operations Dashboard hero execution band, topped by a `2px` semantic status stripe.

---

## 6. Component Architecture

Shared primitives live in [`apps/web/src/components/ui.tsx`](apps/web/src/components/ui.tsx) (with [`StatusBadge.tsx`](apps/web/src/components/StatusBadge.tsx) acting as a thin backwards-compatible wrapper delegating to `SignalTag`).

- **`SignalTag`:** Compact `4px`-radius uppercase monospace status badge (`px-2 py-0.5`, `11px`) with optional `6px` status dot and pulse animation (strictly restricted to live running states).
- **`BandHeading`:** Editorial section divider header (`Space Grotesk 14px` title + muted monospace `meta` + optional right-aligned action).
- **`StatusText`:** Inline semantic monospace status label without box chrome.
- **`ProgressBar`:** Hairline `3px` track (`#27272D`, `w-28`) with semantic fill (`accent`, `ok`, `fail`, `neutral`) and tabular `completed/total` readout.
- **`DiagnosticDisclosure`:** Bounded, expandable `<details>` disclosure keeping single-line summary visible and full raw stderr/stack traces clipped inside a `max-h-52 overflow-auto` `#0C0C0E` monospace well.
- **`RepoNightMark`:** Bespoke inline SVG crescent-and-watch-dot brand emblem.

### Screen-Specific Patterns

1. **Operations (`DashboardSection.tsx`)**
   - Editorial header with eyebrow, tagline, and primary Control Center CTA.
   - Dot-grid Hero Execution Band pairing `focusRun` and `matchedReport` strictly by `runId`/`reportId` (never mixing metrics across executions).
   - Connected horizontal **Agent Orchestration Pipeline** (`Scout → Analyst → Coding → Testing → Quality → Reporter`) showing state, duration, task summary, and result; pulses **only** when `status === "running"`.
   - Open asymmetric **Engineering Metrics Ledger** with hairline dividers and inline test pass/fail ratio bar.
   - **Execution Activity Timeline** with bounded `DiagnosticDisclosure` entries.
   - Split **Current Host Runtime** vs **Historical Run Snapshot** health panel (explicitly distinguishing current `/api/health` facts from old run configuration; never hardcoding `qwen3:4b-instruct`).
   - Recent Executions hairline table linking directly to Morning Reports.

2. **Repositories (`RepositoriesSection.tsx`)**
   - Eyebrow/display header with `Verify Connections` and `Add Repository` actions.
   - Quiet inline hairline summary strip (`Connected Repositories`, `SonarQube Mapped`, `Healthy Integrations`, `Sonar Findings (Stored)`).
   - Dual Octokit / SonarQube Cloud integration strip (`gap-px` hairline divider) with live discovery drawers.
   - Searchable/filterable master-detail repository table (`GH / Sonar` ratio column) with slide-in inspection panel (edit SonarQube mapping, browse GitHub issues and SonarQube findings).

3. **Control Center (`ControlCenterSection.tsx`)**
   - Asymmetric automation console splitting Configuration (`Target Repository` sized generously at `sm:col-span-6`, task scope toggles, flat safety policy checklist, anchored Start/Stop controls with explicit CLI-only note for Resume) and live/historical Execution Telemetry (`LATEST RUN · HISTORICAL` label when idle).
   - Bounded, expandable Console Event Log beneath.

4. **Morning Reports (`MorningReportSection.tsx`)**
   - Engineering audit record with `HISTORICAL EXECUTION` tag and accurate red `FAILED` verdict whenever `failedOperations > 0` or `failedTasks > 0`.
   - Two-tier Discovery vs Outcomes ledger, Verification Checks, honest SonarQube main-baseline verdict (amber for `NOT_CONFIGURED`/`NONE`/`WARN`), Fix Details & Task Audit with `DiagnosticDisclosure`, Publishing/PRs, Human Intervention, and bounded Diagnostic Evidence columns.

5. **Settings (`SettingsSection.tsx`)**
   - Strictly read-only `ENV-MANAGED · READ ONLY` hairline rows probed live from `/api/health` covering Connections & AI Provider, Toolchain Availability (`git`, `tirion`, Omega packages), Execution Safety Policy, and honest `Active Model ID: Not exposed by /api/health` disclosure.

---

## 7. Data States, Motion & Accessibility

- **States:** Every view handles Loading (flat `#16161A` / `#1D1D22` skeleton bars), Connected, Empty (single-line explanation + one next action), Offline/API Error, Workflow Failure, Completed, and Historical runs. Zero values (`0`) and unavailable values (`—`) remain visually distinct.
- **Motion:** Transitions settle in `100ms` on hover/color changes. The sole continuous animation (`.rn-live-dot` 2s scale/opacity pulse) activates **only** when a run or agent is genuinely executing (`running`, `queued`, `recovering`) and is disabled under `@media (prefers-reduced-motion: reduce)`.
- **Shapes & Radii:** Developer-tool radii only (`2px` progress bars, `4px` tags/buttons/inputs/disclosures, `6px–8px` outer bands/panels, `full` exclusively for `6px` status dots).
- **Responsive Viewports:** Verified cleanly at `1600×900`, `1440×900`, `1366×768`, and `1024×768` with zero horizontal page overflow. Dense tables scroll locally inside `overflow-x-auto` wrappers.
