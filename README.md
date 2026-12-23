# RepoNight

**Autonomous overnight GitHub repository maintenance platform powered by Future AGI Omega, Tirion CLI, local Ollama (`qwen3:4b-instruct`), and SonarQube Cloud.**

**SonarQube Cloud project:** https://sonarcloud.io/project/overview?id=mnp210_NightShift

RepoNight connects allowlisted GitHub repositories, runs a bounded six-agent maintenance workflow orchestrated by **Future AGI Omega**, invokes **Tirion CLI (Sonar)** as the coding worker against a local **Ollama** model (`qwen3:4b-instruct`, `temperature = 0`, `num_ctx = 16384`), verifies changes with repository tests and **SonarQube Cloud** (fail-closed when branch-scoped verification is unavailable), writes structured run logs in `runs/`, survives forced process termination, and produces honest morning reports in `reports/` and the **RepoNight 2.0** web dashboard.

RepoNight **never auto-merges**, **never edits the default branch directly**, and **never runs untrusted commands from issue bodies**.

---

## What the system does

For each Night Shift run (one persistent `runId`):

```text
start -> scout -> analyze -> coding -> testing -> quality -> publish -> report -> output
```

1. **Start / Orchestrator (Omega).** Validates that the repository is allowed by `REPONIGHT_REPO_ALLOWLIST`, resolves or clones the local workspace, and creates or safely reuses an isolated `reponight/` branch (never `main` or `master`).
2. **Scout Agent.** Reads open GitHub issues (Octokit) and open SonarQube findings (read-only MCP/REST). It never edits code or modifies issue state.
3. **Analyst Agent.** Applies deterministic TypeScript rules with hard severity overrides:
   - `CRITICAL` / `BLOCKER`: always `high` risk / `SKIP` (human approval required).
   - `VULNERABILITY` / `SECURITY_HOTSPOT` / security rules (`tssecurity:*`, `githubactions:S7637`, etc.): always `high` risk / `SKIP`.
   - Authentication, authorization, cryptographic, CI, migration, lockfile, and `codejanitor/` paths: always `high` risk / `SKIP`.
   - `MAJOR`: at least `medium` risk / `HUMAN_REVIEW`.
   - `MINOR` (and `INFO`): eligible for `low` / `AUTO_FIX` only with an authorized source file, no risk triggers, and available local tests.
   - Daemon-tracked issues already attempted in earlier cycles (`skipIssueIds`) are skipped.
4. **Coding Agent.** Invokes **Tirion CLI** headlessly (`--format result-json`, `--timeout`, `--prompt-permission-mode fail-on-ask`, `TIRION_OFFLINE=1`) on the isolated branch with verbatim unnumbered excerpts, `expected_sha256` for direct `apply_patch`, target-line drift resolution (`resolveDriftedTargetLine`), and denied tools (`shell`, `grep`, `glob`, graph/trace, delegate, explore).
5. **Testing Agent.** Runs the repository's detected `test`, `typecheck`, `lint`, and `build` scripts, checks `git diff --check`, and enforces the changed-file allowlist.
6. **Quality Agent.** Reads the SonarQube Cloud quality gate. **Fail-closed:** a `main`-branch baseline on SonarQube Cloud Free (`branchScoped: false`) never certifies an unanalyzed feature branch (`passed: false`).
7. **Publisher.** Only when coding, local checks, and a branch-scoped quality gate all pass does it commit, push the isolated branch, and open a **draft** pull request. It never merges.
8. **Reporter Agent.** Writes JSON and Markdown morning reports with strictly separated counts (`discovered`, `selected`, `deferred`, `policyRejected`, `attempted`, `accepted`, `rejected`, `fixed`).

### Explicit agent handoffs

Every handoff is written to `runs/<runId>.jsonl` as a `handoff` event:

```text
orchestrator -> scout -> analyst -> coding -> testing -> quality -> publisher -> reporter -> orchestrator
```

Completed-step checkpoints are saved after every step, and full state is atomically persisted (write-temp-then-rename) to `runs/checkpoints/<runId>.state.json`.

---

## Architecture

```text
RepoNight
├── apps/
│   ├── api/                    # Express API: health, dashboard, repos, runs, resume, reports
│   └── web/                    # RepoNight 3.0 React + Vite + Tailwind v4 Operations Console (Warm Carbon & Signal Amber)
├── packages/
│   ├── shared/                 # Domain types, Zod config, repo-path safety, secret redaction
│   ├── persistence/            # Atomic JSON stores, state repository, RunLogger (JSONL), Omega memory
│   ├── integrations/           # GitHub (Octokit), SonarQube Cloud REST/MCP, TirionWorker, Ollama probe, git workspace
│   ├── agents/                 # Severity-hardened policy + 6 autonomous agent roles
│   └── orchestration/          # Durable Omega workflow engine, checkpoints, daemon-state, scheduler
├── scripts/
│   ├── check-environment.ts    # npm run doctor
│   ├── night-shift-runner.ts   # npm run run -- --repo owner/name
│   └── overnight-run.ts        # npm run run:overnight -- --repo owner/name --hours 6
├── docs/                       # Design, repair, verification, scheduler reports + 9 UI screenshots
├── evaluation/                 # Phase 4 evaluation report
├── reports/                    # Morning reports (JSON + Markdown) and sanitized evidence
├── runs/                       # Structured run logs, checkpoints, daemon state
├── codejanitor/                # Separate MIT-licensed reference subproject (see codejanitor/LICENSE)
├── tests/                      # Vitest suite (16 test files, 111 tests)
├── DESIGN.md                   # RepoNight 2.0 Console design system tokens
├── LICENSE                     # Root MIT License (Copyright (c) 2026 M P and RepoNight contributors)
└── start.bat                   # Windows launcher (checks Node/npm, starts Ollama if needed, runs dev servers)
```

---

## Tirion CLI & Ollama local model configuration

Verified zero-cost local configuration (`$0.00` model spend, loopback-only):

- **Tirion CLI:** `0.6.0.998+810b44006d6a`
- **Provider / endpoint:** `ollama` at `http://127.0.0.1:11434` (loopback only; remote URLs refused)
- **Model:** `qwen3:4b-instruct` (4.0B `Q4_K_M`, supports tool calling)
- **Context window:** `num_ctx = 16384`
- **Temperature:** `temperature = 0`
- **Isolation:** `TIRION_OFFLINE=1`, `inheritEnv: false` (GitHub/SonarQube tokens are never passed to Tirion)

Example Tirion user configuration (`user-settings.toml`):

```toml
schema_version = 1

[update]
channel = "release"

[provider_profiles.ollama]
authentication = { primary = { source = "none" } }
base_url = "http://localhost:11434/api"
num_ctx = 16384

[model_profiles.local]
provider_profile = "ollama"
base_model = "qwen3:4b-instruct"
temperature = 0

[roles]
build = "local"
```

Validate with:

```bash
tirion config validate --strict
tirion config explain model_profiles.local.temperature
```

*(Note: on 4 GB VRAM GPUs, `qwen3:4b-instruct` at `num_ctx = 16384` uses partial CPU offload — ~2–3 min per edit.)*

---

## RepoNight 3.0 Frontend (`apps/web/`)

Built with **React**, **Vite**, and **Tailwind CSS v4** following [DESIGN.md](./DESIGN.md):

- Original **Warm Carbon & Signal Amber** operations console (`#0C0C0E` canvas, `#111114` chrome, `#16161A` panels, `#27272D` hairlines, `#E8A23B` Signal Amber accent, `Space Grotesk` + `IBM Plex Sans` + `IBM Plex Mono`, `tabular-nums`, sticky `240px` rail, zero violet/purple, zero `backdrop-blur`).
- **5 views:**
  1. **Operations (`DashboardSection.tsx`)** — editorial hero band with dot-grid ground (`.rn-hero-ground`), connected 6-stage Agent Orchestration pipeline, asymmetric metrics ledger, activity timeline with expandable diagnostics, separated `Current Host Runtime` (incl. 3 separate SonarQube rows) vs `Historical Run Snapshot` health panel, Recent Executions table.
  2. **Repositories (`RepositoriesSection.tsx`)** — `Repository Control` header, inline summary strip, dual Octokit / SonarQube Cloud integration strip, searchable/filterable master-detail table (`8/4` split) with live `Inspect` drawer.
  3. **Control Center (`ControlCenterSection.tsx`)** — automation console split, `aria-pressed` task scope toggles, guardrails checklist, Start/Stop actions, honest `Resume: CLI daemon only (--daemon-id)` note, `LATEST RUN · HISTORICAL` telemetry, bounded event log.
  4. **Morning Reports (`MorningReportSection.tsx`)** — engineering audit record, accurate `FAILED` vs `COMPLETED` verdicts, two-tier Discovery vs Outcomes ledger, amber `NOT_CONFIGURED`/`NONE`/`WARN` gate badge, expandable stderr diagnostics.
  5. **Settings (`SettingsSection.tsx`)** — demo run duration selector (5–10 minutes, default 8), AI Model configuration (Local Ollama or OpenAI-compatible Cloud API with Test Connection / Save / Clear Key, masked key + Show/Hide), current status strip, and the read-only **5-state SonarQube Cloud Status** probe (`Public Read Access`, `Authenticated Access`, `Project Accessibility`, `Analysis Capability`, `Quality-Gate Status`).
- **Offline resilience:** `apps/web/src/api.ts` reads `response.text()` before parsing JSON so empty proxy `502`/`503`/`504` responses display clear offline errors instead of `SyntaxError`.
- **Screenshots:** `docs/screenshots/v3.0/` (latest) and `docs/screenshots/v2.1/` (historical).

For step-by-step startup, configuration, demonstration walkthrough, and troubleshooting, see [STARTUP_AND_DEMO_GUIDE.md](./STARTUP_AND_DEMO_GUIDE.md).

---

## Installation and startup

### Prerequisites
- **Node.js** `>= 22.18.0`
- **Git CLI**
- **Ollama** on `http://127.0.0.1:11434` with `qwen3:4b-instruct` (`ollama pull qwen3:4b-instruct`)
- **Tirion CLI** on `PATH` or configured via `TIRION_CLI_PATH`
- **GitHub token** (`GITHUB_TOKEN`) and **SonarQube Cloud** org/project key (optional token if using `SONARQUBE_PUBLIC_READ_ONLY=true`)

### Install, configure & start

```bash
npm ci
cp .env.example .env
# Populate local tokens and settings in .env. Never commit .env.

npm run doctor
npm run typecheck
npm run lint
npm run build
npm test

# Start API (:4000) and Web UI (:5173)
npm run dev
```

On Windows, `start.bat` checks Node/npm, starts Ollama if needed, and runs `npm run dev`.

### CLI execution commands

```bash
# Single bounded run
npm run run -- --repo owner/name --sonar-key your_sonar_key

# Resume an interrupted run
npm run run -- --resume --run-id wf-...

# Overnight unattended scheduler (persistent daemon branch, bounded retries, interruptible shutdown)
npm run run:overnight -- --repo owner/name --minutes 8 --interval-seconds 60 --max-fixes 1 --max-issue-attempts 2 --sonar-key your_sonar_key --daemon-id overnight-demo
# Longer explicit durations remain possible for future runs with --hours <n> (never a silent default).
```

### Environment variables (no credentials included)

See `.env.example` for defaults:

| Variable | Default / Example | Purpose |
| --- | --- | --- |
| `PORT` / `NODE_ENV` | `4000` / `development` | Express API port and mode |
| `REPONIGHT_DATA_DIR` / `REPONIGHT_REPORTS_DIR` | `./runs` / `./reports` | Logs, checkpoints, reports |
| `REPONIGHT_CORS_ORIGIN` | `http://localhost:5173` | Allowed frontend origin |
| `REPONIGHT_WORKSPACE_DIR` | `./workspace` | Isolated repository clone root |
| `REPONIGHT_REPO_ALLOWLIST` | *(empty)* | Comma-separated `owner/repo` allowlist |
| `GITHUB_TOKEN` | *(set locally)* | Server-side GitHub token (never sent to frontend/Tirion) |
| `SONARQUBE_TOKEN` | *(set locally or empty)* | SonarQube Cloud token |
| `SONARQUBE_HOST_URL` / `SONARQUBE_MCP_URL` | `https://sonarcloud.io` / `https://api.sonarcloud.io/mcp` | SonarQube endpoints |
| `SONARQUBE_ORGANIZATION` / `SONARQUBE_PROJECT_KEY` | *(set locally)* | SonarQube org and project key |
| `SONARQUBE_FREE_TIER` / `SONARQUBE_PUBLIC_READ_ONLY` | `true` / `false` | Free-tier fail-closed flag / anonymous public read-only mode |
| `OMEGA_MODEL_PROVIDER` / `OMEGA_MODEL_ID` | `ollama` / `qwen3:4b-instruct` | Local zero-cost provider and model |
| `OLLAMA_BASE_URL` | `http://127.0.0.1:11434` | Loopback-only Ollama endpoint |
| `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GOOGLE_API_KEY` | *(optional)* | Optional hosted keys; leave empty for Ollama |
| `TIRION_CLI_PATH` / `TIRION_HOME` | `tirion` / *(optional)* | Tirion binary path and config directory |
| `TIRION_TIMEOUT_SECONDS` / `TIRION_MAX_ATTEMPTS` | `300` / `1` | Bounded per-invocation timeout and retries |
| `NIGHT_SHIFT_MAX_FIXES` / `NIGHT_SHIFT_MAX_DURATION_MINUTES` | `5` / `8` | Safety caps per run (Settings enforces 5–10 minutes) |

---

## Verified status (honest)

| Area | Status | Evidence |
| --- | --- | --- |
| Automated tests (`npm test`) | VERIFIED | 16/16 test files, 111/111 tests passed (incl. crash recovery, 3-cycle scheduler, policy severity overrides, Sonar remediation regressions) |
| Typecheck, lint, production build | VERIFIED | All 7 workspaces + root `tsc`, `eslint .`, and Vite build pass |
| 10-minute unattended run (`overnight-10m-20261223`) | VERIFIED | 2 full live cycles (`12m 05.93s`, exit `0`), 2 distinct Tirion patches preserved on one daemon branch, 8/8 local checks passed (`TEN_MINUTE_EXECUTION_REPORT.md`) |
| RepoNight 2.0 frontend | VERIFIED | 5 views implemented to `DESIGN.md`; 9 PNG screenshots in `docs/screenshots/` |
| Severity-based risk policy | VERIFIED | `CRITICAL`/`BLOCKER`/`VULNERABILITY`/auth/crypto always `high | SKIP`; `MAJOR` always >= `medium | HUMAN_REVIEW` (`SONARQUBE_REMEDIATION_PLAN.md`) |
| 4 new-code SonarQube fixes | VERIFIED locally / BLOCKED remotely | Fixes applied and tested locally (`SONARQUBE_FIX_VERIFICATION_REPORT.md`); remote gate verification awaits merge to `main` |
| SonarQube Cloud Free branch gating | BLOCKED | Free tier analyzes `main` only (`branchScoped: false`); feature branches fail closed |
| Six-hour unattended execution | NOT TESTED | Not launched yet |

---

## License

- Root repository: **MIT License** — see [LICENSE](./LICENSE) (`Copyright (c) 2026 M P and RepoNight contributors`).
- `codejanitor/`: Separate hackathon reference subproject preserved under its own MIT License — see [codejanitor/LICENSE](./codejanitor/LICENSE) (`Copyright (c) 2026 CodeJanitor Contributors`).
- Third-party dependencies remain under their own licenses.
