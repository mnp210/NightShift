# RepoNight 2.0 — Stitch Design Review

**Status:** **PHASE 6 DESIGN GATE — AWAITING USER APPROVAL** (no files in `apps/web/` modified yet)  
**Stitch Project Title:** `RepoNight — Engineering Operations Console`  
**Stitch Project ID:** `15867511588616802071` (`DESIGN_V2`)  
**Stitch Project URL:** https://stitch.google.com/projects/15867511588616802071  
**Side-Pane Canvas Card:** [Stitch - RepoNight Engineering Operations Console.stitch](Stitch%20-%20RepoNight%20Engineering%20Operations%20Console.stitch)

---

## 1. Generated Stitch Artifacts (Verified via `canvas_list`)

| Artifact | Canvas Node ID | Backing Path | Size |
| --- | --- | --- | --- |
| Design System (`DESIGN.md`) | `node_6593558586989247929` | `DESIGN.md` | 960 × 540 |
| **Screen 01 — Operations Dashboard** | `node_10525811608952642321` | `screens/operations-dashboard/OperationsDashboard.html` | 1440 × 900 |
| **Screen 02 — Repository Management** | `node_14716100656287831877` | `screens/repositories/Repositories.html` | 1440 × 900 |
| **Screen 03 — Night Shift Control Center** | `node_13480432958125745719` | `screens/control-center/ControlCenter.html` | 1440 × 900 |
| **Screen 04 — Morning Report** | `node_12267364878185964299` | `screens/morning-report/MorningReport.html` | 1440 × 900 |

---

## 2. Design System Summary (`DESIGN.md`)

- **Root Token File:** [DESIGN.md](DESIGN.md) (verbatim Stitch tokens + extracted CSS custom properties `--rn-*`).
- **Palette (Zero violet/purple/lavender):**
  - Surfaces: `#0B0E14` (midnight graphite) → `#10141D` (chrome) → `#151A25` (elevated) → `#1B2230` (subtle)
  - Borders: `#232B3B` (hairline 1px) / `#334155` (strong)
  - Text: `#F1F5F9` (primary) / `#94A3B8` (muted) / `#7C8B9E` (dim)
  - Primary Accent: `#22D3EE` (restrained cyan)
  - Semantic Status: `#34D399` (success), `#FBBF24` (warning/review), `#F87171` (error/blocked), `#60A5FA` (info)
- **Typography:** `Inter` (UI headings/body/labels, `12px–20px`) + `JetBrains Mono` (`tabular-nums`, IDs/timestamps/branches/counts/durations). Stitch clamped the two smallest text tokens from `11px` to `12px` for legibility.
- **Chrome & Grid:** `240px` left sidebar + `56px` top bar, `12`-column fluid canvas with `24px` outer padding, `16px` gutter, `4px–8px` corner radii.
- **Elevation:** Flat tonal layering + `1px` hairline borders; zero glassmorphism/drop-shadow soup.

---

## 3. Taste Skill 2.5.1 Audit (Executed Against Exported Stitch HTML)

| Audit Check | Screen 01 | Screen 02 | Screen 03 | Screen 04 | Result |
| --- | --- | --- | --- | --- | --- |
| Zero violet / purple / lavender / indigo | 0 hits | 0 hits | 0 hits | 0 hits | **PASS** |
| Zero `backdrop-blur` / glassmorphism | 0 hits | 0 hits | 0 hits | 0 hits | **PASS** |
| Zero excessive gradients | 0 hits | 0 hits | 0 hits | 0 hits | **PASS** |
| `Inter` + `JetBrains Mono` loaded | Yes | Yes | Yes | Yes | **PASS** |
| `tabular-nums` alignment | Yes | Yes | Yes | Yes | **PASS** |
| Shared `240px` sidebar + `56px` topbar | Yes | Yes | Yes | Yes | **PASS** |
| `rounded-full` restricted to small dots | 16 dots | 5 dots | 3 dots | 3 dots | **PASS** |
| Real `mnp210/NightShift` + `wf-20261223042311-voo0i9` data | Yes | Yes | Yes | Yes | **PASS** |

---

## 4. Key Visual & Honesty Decisions

1. **Removed existing `tone="purple"` badge** (`PR REVIEW ONLY` in `apps/web/src/App.tsx`) in favor of restrained cyan/slate/amber tokens per Taste rules.
2. **Honest metric separation:** Discovered (`18`), Selected (`1`), Deferred (`9`), Policy-Skipped (`8`), Attempted (`1`), Verified (`0`), Rejected/Blocked (`1`), and Pending Human Review (`9`) are separate cells everywhere.
3. **Honest SonarQube Cloud Free limitation:** Quality Gate panels never report a passing feature-branch gate when only the `main` baseline is available.
4. **Honest Control Center controls:** `Resume` is explicitly labeled `CLI daemon only (--daemon-id)` rather than presented as a fake API button; `Settings` is labeled read-only / env-managed.
5. **Root cause of existing API offline bug noted for Phase 8 (NOT fixed yet):** `apps/web/src/api.ts:21` calls `response.json()` unconditionally on empty Vite proxy `500/502` responses when `:4000` is stopped, throwing `SyntaxError: Unexpected end of JSON input`.

---

## 5. Unresolved Design / Tool Limitations

- **`project_preview` MCP tool not enabled** on this server; provided the clickable `.stitch` side-pane canvas card and direct Stitch web URL instead.
- **No Stitch CLI (`@google/stitch`) installed globally:** Used the official `StitchMCP` V2 tools (`project_create`, `conversation_send_message`, `canvas_list`, `file_get`). Visual pixel inspection happens in Phase 11 (integrated browser screenshots at `1440×900`, `1600×900`, `1366×768`, and narrow laptop viewport) after your approval.
- **No `Settings` screen requested in the 4-screen scope:** Sidebar links to `Settings` as read-only / env-managed (to be surfaced as a concise read-only info panel or kept cleanly disabled during implementation).

---

## Next Step

Please open the Stitch project or click the `.stitch` card to inspect all 4 screens, then reply:
- **"Approved"** (or with specific tweaks to send back to Stitch in one batched round) to proceed to **Phase 7–12** (React + Tailwind implementation, fixing `api.ts` offline JSON error handling, browser verification, screenshots, and regression checks).
