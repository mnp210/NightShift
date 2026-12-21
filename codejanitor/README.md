# CodeJanitor

**Autonomous Overnight Code Maintenance** — *Build with Tirion • Orchestrate with Omega • Verify with SonarQube*

CodeJanitor is a solo-developer autonomous maintenance crew built for the Night Shift Hackathon. It connects to **SonarQube Cloud** via its hosted MCP server, filters and prioritizes findings with deterministic TypeScript safety rules, invokes **Tirion** headlessly on an isolated feature branch for low-risk maintainability fixes, verifies local tests and the SonarQube PR quality gate, and leaves a draft/ready pull request and a Markdown morning report for human review. **It never auto-merges.**

---

## Architecture & Agent Responsibilities

```mermaid
flowchart LR
  S["SonarQube Cloud MCP (Read-Only)"] --> Scout["Omega Scout Agent"]
  Scout --> Planner["Omega Planner + Deterministic Risk Policy"]
  Planner -->|LOW risk only| Branch["Git Branch: codejanitor/fix/<issue-key>"]
  Branch --> Tirion["Tirion Headless CLI Worker"]
  Tirion --> Local["Local Tests + git diff --check + Allowlist"]
  Local --> PR["GitHub Draft PR (Idempotent)"]
  PR --> Gate["SonarQube PR Quality Gate"]
  Gate --> Verifier["Omega Verifier Agent"]
  Verifier -->|PASS| Ready["Mark PR Ready (Human Merge)"]
  Verifier -->|REJECT / NEEDS_HUMAN| Draft["Keep Draft / Report"]
```

- **Omega Orchestrator (`src/workflow/index.ts`)**: Runs a crash-safe workflow backed by `@future-agi/omega-sdk` (`defineWorkflow`, `FileWorkflowRunStore`, `createWorkflowCheckpointer`) and atomic JSON checkpoints (`state/<run-id>.checkpoint.json`).
- **Scout Agent (`src/agents/index.ts`)**: Queries read-only SonarQube MCP tools (`issues`, `quality-gates` toolsets) and normalizes/deduplicates OPEN findings. Never edits code or changes issue status.
- **Planner / Risk Agent (`src/policy/index.ts`)**: Classifies risk (`LOW` / `MEDIUM` / `HIGH`) and computes transparent priority scores (`impact + recurrence + testability - risk_penalty`). Deterministic TypeScript guards prevent `HIGH`-risk (security, auth, crypto, secrets, migrations) or `MEDIUM`-risk issues from ever running unattended.
- **Tirion Worker (`src/integrations/tirion/index.ts`)**: Invoked programmatically via `child_process.spawn` with an argument array (`--cd`, `--prompt`, `--format result-json`, `--timeout`, `--prompt-permission-mode fail-on-ask`) inside an allowlisted workspace, capped at `MAX_TIRION_ATTEMPTS=2`.
- **Verifier Agent (`src/agents/index.ts`, `src/policy/index.ts`)**: Independently inspects `git diff --check`, changed-file allowlist, local test/lint/build exit codes, and the SonarQube PR quality gate before emitting `PASS`, `REJECT`, or `NEEDS_HUMAN`.

---

## Prerequisites & Windows Setup

1. Install **Node.js 22.18.0+** and **Git for Windows**.
2. Install **Tirion** in PowerShell:
   ```powershell
   $installer = (iwr -UseBasicParsing -ErrorAction Stop 'https://raw.githubusercontent.com/tirioncode/tirion/main/install.ps1').Content
   & ([scriptblock]::Create([string] $installer))
   ```
   Run `tirion` interactively to configure your model provider and verify with:
   ```powershell
   tirion --prompt "Inspect this repository and explain the test commands. Do not edit files." --format result-json --timeout 120
   ```
3. Install **Omega CLI**:
   ```powershell
   npm install -g @future-agi/omega
   omega --version
   ```
4. Install project dependencies and verify build/tests:
   ```powershell
   npm install
   npm run typecheck
   npm run build
   npm test
   ```

---

## Environment Configuration

Copy `.env.example` to `.env` (never commit `.env`):

```env
SONARQUBE_TOKEN=
SONARQUBE_ORG=your-sonarqube-organization-key
SONARQUBE_PROJECT_KEY=your-project-key
SONARQUBE_MCP_URL=https://api.sonarcloud.io/mcp
TARGET_REPO_PATH=./workspace/target
MAX_ISSUES_PER_RUN=1
MAX_TIRION_ATTEMPTS=2
```

- EU/Default SonarQube Cloud MCP: `https://api.sonarcloud.io/mcp`
- US region: `https://api.sonarqube.us/mcp`
- AU region: `https://api.sonarqube.au/mcp`

---

## Connecting SonarQube Cloud & Tirion Vortex

1. Sign in to **SonarQube Cloud** with GitHub and import your target repository without weakening the event quality gate.
2. In your project folder, run `tirion` and enter `/config vortex` to connect Tirion's local Vortex checks.
3. Generate a SonarQube user token and place it in `.env` as `SONARQUBE_TOKEN` for Omega's read-only MCP adapter.

---

## Usage: One-Shot Check, Single Run & Overnight Daemon

- **Validate config and Git state** (optional live MCP / Tirion smoke tests):
  ```powershell
  npm run check
  npm run dev -- check --live-sonar --tirion-smoke
  ```
- **Run a single maintenance cycle**:
  ```powershell
  npm run run:once
  ```
- **Resume an interrupted run from its last checkpoint**:
  ```powershell
  npm run dev -- run --resume
  ```
- **Run the 6-hour unattended overnight loop**:
  ```powershell
  npm run run:overnight
  ```
- **Inspect checkpoint status / regenerate morning report**:
  ```powershell
  npm run dev -- status
  npm run dev -- report
  ```

---

## Checkpoints & Reproducing the Crash-Recovery ("Pull-the-Plug") Test

CodeJanitor persists both Omega's `FileWorkflowRunStore` (`state/omega-workflow-runs.json`) and an atomic checkpoint (`state/<run-id>.checkpoint.json`, written via temporary file + atomic rename) after every completed workflow step.

To reproduce crash recovery manually on Windows:
1. Start a run (`npm run run:once`).
2. Find the CodeJanitor Node PID in a second PowerShell window and force-stop it mid-run:
   ```powershell
   taskkill /F /T /PID <PID>
   ```
3. Resume with:
   ```powershell
   npm run dev -- run --resume
   ```
4. Inspect `runs/<run-id>.jsonl` and `reports/<run-id>.md`: completed steps (`start`, `scan`, `plan`, etc.) are skipped on resume, and external branch/PR lookups prevent duplicate PRs.

---

## Run Logs & Morning Report Format

Structured events are appended to `runs/<run-id>.jsonl` with secret redaction:
```json
{"time":"2026-12-17T22:14:03+05:30","runId":"run-20261217-221403","agent":"scout","event":"issues_fetched","count":7}
{"time":"2026-12-17T22:16:10+05:30","runId":"run-20261217-221403","agent":"planner","event":"issue_selected","issueKey":"AY-1","risk":"LOW"}
```

Morning reports are written to `reports/<run-id>.md` with sections for Summary, Verified changes, Recovery and reliability, and Needs human attention.

---

## Safety Policy, Limitations & Human Boundary

- **Automatic fixes allowed only for `LOW` risk** (1–2 local non-sensitive files with existing automated checks).
- **`HIGH` risk always skipped**: security hotspots, vulnerabilities, authentication, authorization, cryptography, secrets, CI/deployment files, database migrations/schemas.
- **`MEDIUM` risk deferred**: multi-file changes, public API/architecture changes, or untested code (`HUMAN_REVIEW`).
- **Hard limits**: `MAX_ISSUES_PER_RUN=1`, `MAX_TIRION_ATTEMPTS=2`, one active worker at a time, and **never auto-merges**.

---

## AI Tools Used

- **Tirion** (headless coding worker and `/config vortex` integration)
- **Omega** (`@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory`)
- **Antigravity** (AI coding assistant used during initial scaffolding and test verification)

---

## License

MIT License — see [LICENSE](./LICENSE).
