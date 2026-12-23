---
name: "RepoNight Console Design System"
description: "Refined dark developer operations console design system for RepoNight, built for high-density autonomous maintenance observability."
---

## Overview

RepoNight ("Your codebase gets a maintenance team while you sleep.") is an autonomous software engineering maintenance platform backed by Omega orchestration, the Tirion coding worker, SonarQube Cloud, and GitHub. Its interface is a refined dark developer operations console designed for software engineers, DevOps engineers, platform engineers, and SRE teams.

The visual language draws on the typographic discipline and layout alignment of Linear, the operational status clarity of Vercel, and the issue investigation observability of Sentryâ€”while maintaining an independent, understated identity. Every surface is built for calm, long-session legibility: crisp 1px cool-grey hairline borders replace heavy drop shadows, tabular monospace numerals align IDs, durations, and counts, and semantic status hues appear strictly to communicate system state.

### Do's and Don'ts

- **Do** use midnight graphite (`surface`), dark slate (`surface-chrome`), and elevated charcoal (`surface-elevated`) with 1px `border-hairline` borders to establish hierarchy.
- **Do** pair `tabular-nums` with `JetBrains Mono` for all run IDs, session IDs, branch names, timestamps, counts, and durations.
- **Do** distinguish discovered issues from verified fixes and blocked/rejected outcomes honestly.
- **Don't** use violet, purple, or lavender anywhere in the UI.
- **Don't** use excessive gradients, glassmorphism (`backdrop-blur`), neon glow effects, decorative hero banners, oversized headings, fake charts, sparkle icons, or pill-shaped button soup.
- **Don't** exceed 8px corner radii on containers, cards, tables, or buttons (4pxâ€“8px developer-tool radii only; `full` is reserved strictly for 6pxâ€“8px status indicator dots).

---

## Colors

The palette is anchored in a midnight graphite canvas (`#0B0E14`), dark slate navigation chrome (`#10141D`), and slightly elevated charcoal panels (`#151A25`), separated by crisp 1px cool-grey hairline borders (`#232B3B`). A restrained cyan (`#22D3EE`) serves as the primary interactive accent, paired with semantic status tokens: refined green (`#34D399`) for success, amber (`#FBBF24`) for warning/review, controlled red (`#F87171`) for failure/blocked, and subtle blue (`#60A5FA`) for informational states.

```yaml
colors:
  surface: "#0B0E14"
  on-surface: "#F1F5F9"
  surface-chrome: "#10141D"
  on-surface-chrome: "#E2E8F0"
  surface-elevated: "#151A25"
  on-surface-elevated: "#F1F5F9"
  surface-subtle: "#1B2230"
  on-surface-subtle: "#E2E8F0"
  on-surface-muted: "#94A3B8"
  on-surface-dim: "#7C8B9E"
  border-hairline: "#232B3B"
  border-strong: "#334155"
  primary: "#22D3EE"
  on-primary: "#042F38"
  primary-container: "#0E3A47"
  on-primary-container: "#67E8F9"
  success: "#34D399"
  on-success: "#022C22"
  success-container: "#0B2E26"
  on-success-container: "#4EDEA3"
  warning: "#FBBF24"
  on-warning: "#2A1700"
  warning-container: "#2D210B"
  on-warning-container: "#FCD34D"
  error: "#F87171"
  on-error: "#450A0A"
  error-container: "#331419"
  on-error-container: "#FCA5A5"
  info: "#60A5FA"
  on-info: "#082147"
  info-container: "#132644"
  on-info-container: "#93C5FD"
```

---

## Typography

**Inter** handles all interface labels, headings, and prose, while **JetBrains Mono** renders identifiers, branch paths, timestamps, durations, and tabular metrics. Headings remain compact (`16px`â€“`20px`) to preserve vertical density and keep operational telemetry in immediate view.

```yaml
typography:
  headline-lg:
    fontFamily: "Inter"
    fontSize: 20px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: -0.4px
  headline-md:
    fontFamily: "Inter"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: -0.2px
  title-sm:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: -0.1px
  body-md:
    fontFamily: "Inter"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 20px
  body-sm:
    fontFamily: "Inter"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 18px
  label-lg:
    fontFamily: "Inter"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 18px
  label-md:
    fontFamily: "Inter"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
  label-sm:
    fontFamily: "Inter"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.2px
  mono-lg:
    fontFamily: "JetBrains Mono"
    fontSize: 22px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: -0.4px
  mono-md:
    fontFamily: "JetBrains Mono"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 18px
  mono-sm:
    fontFamily: "JetBrains Mono"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
  mono-xs:
    fontFamily: "JetBrains Mono"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 14px
```

---

## Layout & Spacing

The desktop web application frame (`1440x900` baseline) uses a fixed-chrome shell: a **240px** left sidebar (`surface-chrome`) with a 1px right hairline border, and a **56px** top bar (`surface-chrome`) with a 1px bottom hairline border. The main content canvas (`surface`) uses a 12-column fluid grid with `16px` (`gutter-md`) column gaps and `24px` (`page-margin`) outer padding. All spacing follows a strict 4px/8px grid.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 16px
  gutter-lg: 24px
  gutter-xl: 32px
  page-margin: 24px
  sidebar-width: 240px
  topbar-height: 56px
```

---

## Elevation & Depth

RepoNight uses **flat tonal layering** and **1px cool-grey hairline borders** (`border-hairline`) instead of drop shadows. Hierarchy is communicated by stepping surface brightness from `surface` (`#0B0E14`) to `surface-chrome` (`#10141D`), `surface-elevated` (`#151A25`), and `surface-subtle` (`#1B2230`). Subtle `1px` inset or solid borders define card boundaries, metric cells, and table rows. Modals and tooltips (when used) may carry a minimal `0 4px 16px rgba(0, 0, 0, 0.45)` shadow paired with `border-strong`â€”never blurred glassmorphism.

---

## Shapes

All interactive controls, cards, inputs, badges, and tables use tight developer-tool corner radii between `4px` and `8px`. Status badges and inline code chips use `4px` (`sm`); buttons, inputs, and table containers use `6px` (`DEFAULT`); primary cards and dialogs use `8px` (`md`).

```yaml
rounded:
  sm: 4px
  DEFAULT: 6px
  md: 8px
  lg: 8px
  full: 9999px
```

---

## Motion & Micro-interaction

Transitions are crisp, mechanical, and restrainedâ€”never decorative. Interactive hover and focus states settle within `100ms` (`state-change`), while panels or drawers transition in `180ms` (`surface-enter`). Continuous pulsing animations are avoided; active running states use a clean static or subtle opacity indicator rather than decorative glow.

```yaml
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 180ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 120ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

---

## Component Patterns & States

- **Button Variants**: Primary (`bg-primary text-on-primary rounded px-3 py-1.5`), Secondary/Outline (`bg-surface-elevated border border-border-hairline text-on-surface hover:border-border-strong`), Ghost (`text-on-surface-muted hover:text-on-surface hover:bg-surface-subtle`), and Destructive (`bg-error-container border border-error/30 text-on-error-container`).
- **Status Badges**: Compact `4px`-radius inline badges (`px-2 py-0.5`) pairing a 6px status dot or Material icon with concise uppercase/sentence label (`COMPLETED`, `SUCCEEDED`, `BLOCKED`, `FAILED`, `RUNNING`, `IDLE`, `PR REVIEW ONLY`).
- **Agent State Components**: Each of the 6 autonomous roles (Scout, Analyst, Coding Worker / Tirion, Testing Agent, Quality Agent, Reporter) renders in a connected horizontal sequence with distinct visual states for **Idle** (muted slate border/dot), **Running** (cyan border + active indicator), **Completed/Succeeded** (green check + subtle border), **Failed** (red error indicator), and **Blocked** (amber/red-muted gate indicator), displaying role title, current task, last execution, result summary, and tabular duration.
- **Tables & Timelines**: Tables use `12px`â€“`13px` rows, `border-b border-border-hairline`, `tabular-nums` monospace IDs/durations, and zero zebra-striping clutter. Timelines use a clean 1px vertical rail with aligned timestamps and step outcomes.
- **Forms, Dialogs & Tooltips**: Inputs use `bg-surface border border-border-hairline rounded px-2.5 py-1.5 focus:border-primary`; read-only env-managed settings display a lock icon and `ENV-MANAGED` tag. Dialogs use `bg-surface-elevated border border-border-strong rounded-md`. Tooltips use `bg-surface-subtle border border-border-strong rounded-sm px-2 py-1`.
- **Loading, Empty & Error States**: Loading uses flat `bg-surface-subtle` skeleton bars with `border-hairline`; empty states present a single-line explanation and one next action; error states surface the exact failure code/message (e.g., timeout, empty diff, branch gate unavailable) with a retry or inspect action.

---

## Voice & Content Strategy

- **Tone**: Precise, factual, engineering-first. Report exact workflow IDs, branch names, check results, and gate limitations without marketing fluff.
- **Capitalisation**: Title Case for navigation items and section headers; sentence case for descriptions and timeline events; uppercase monospace for status tags (`API ONLINE`, `PR REVIEW ONLY`, `COMPLETED`).
- **Numbers & Dates**: Always `tabular-nums` in `JetBrains Mono`. Durations use compact units (`4m 27s`, `6h`), timestamps use ISO-like clarity (`2026-12-23 04:23 UTC` or `04:23:11 UTC`).

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** â†’ `@components/badge.html` â€” `badge-numeric`, `badge-dot`
- **Button** â†’ `@components/button.html` â€” `button-primary`, `button-icon`, `button-with-icon`
- **Card** â†’ `@components/card.html` â€” `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Table** â†’ `@components/table.html` â€” `table-standard`, `table-interactive`, `table-selectable`
- **Typography** â†’ `@components/typography.html` â€” `typography-display`, `typography-body`, `typography-label`

---

## CSS Custom Properties (Extracted Verbatim from Stitch Tokens)

```css
:root {
  color-scheme: dark;

  /* Surfaces */
  --rn-surface: #0B0E14;
  --rn-surface-chrome: #10141D;
  --rn-surface-elevated: #151A25;
  --rn-surface-subtle: #1B2230;

  /* Text */
  --rn-on-surface: #F1F5F9;
  --rn-on-surface-chrome: #E2E8F0;
  --rn-on-surface-muted: #94A3B8;
  --rn-on-surface-dim: #7C8B9E;

  /* Borders */
  --rn-border-hairline: #232B3B;
  --rn-border-strong: #334155;

  /* Accents & Semantic Status (Zero violet/purple) */
  --rn-primary: #22D3EE;
  --rn-on-primary: #042F38;
  --rn-primary-container: #0E3A47;
  --rn-on-primary-container: #67E8F9;

  --rn-success: #34D399;
  --rn-on-success: #022C22;
  --rn-success-container: #0B2E26;
  --rn-on-success-container: #4EDEA3;

  --rn-warning: #FBBF24;
  --rn-on-warning: #2A1700;
  --rn-warning-container: #2D210B;
  --rn-on-warning-container: #FCD34D;

  --rn-error: #F87171;
  --rn-on-error: #450A0A;
  --rn-error-container: #331419;
  --rn-on-error-container: #FCA5A5;

  --rn-info: #60A5FA;
  --rn-on-info: #082147;
  --rn-info-container: #132644;
  --rn-on-info-container: #93C5FD;

  /* Layout */
  --rn-sidebar-width: 240px;
  --rn-topbar-height: 56px;
  --rn-page-margin: 24px;
  --rn-gutter-md: 16px;

  /* Radii */
  --rn-radius-sm: 4px;
  --rn-radius-default: 6px;
  --rn-radius-md: 8px;

  /* Typography */
  --rn-font-sans: "Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  --rn-font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}
```
