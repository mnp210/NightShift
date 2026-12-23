# RepoNight

**Autonomous overnight GitHub repository maintenance for the Sonar + Future AGI Night Shift Hackathon.**

RepoNight connects allowlisted GitHub repositories, runs a bounded six-agent maintenance workflow orchestrated by **Future AGI Omega**, uses **Tirion CLI (Sonar)** as the coding worker, verifies changes with repository tests and **SonarQube Cloud**, writes structured run logs in `runs/`, survives a forced process kill, and produces an honest morning report in `reports/` and the dashboard.

RepoNight **never auto-merges**, **never edits the default branch directly**, and **never runs untrusted commands from issue bodies**.

---

## What the system does

For each Night Shift run (one persistent `runId`):

```text
start -> scout -> analyze -> coding -> testing -> quality -> publish -> report -> output
```

1. **Start / Orchestrator (Omega).** Validates that the repository is allowed by `REPONIGHT_REPO_ALLOWLIST`, resolves or clones the local workspace, and creates an isolated branch `reponight/night-shift/<runId>`.
2. **Scout Agent.** Reads open GitHub issues (Octokit) and open SonarQube findings (read-only MCP tools). It never edits code or changes issue state.
3. **Analyst Agent.** Applies deterministic TypeScript rules to classify each item as `low`, `medium`, or `high` risk and selects at most `maxFixes` low-risk tasks. High risk is always skipped. Medium risk is always deferred for human review. A family of rules blocks security, auth, crypto, secrets, CI, deployment, migrations, lockfiles, and generated paths.
4. **Coding Agent.** Invokes Tirion CLI (`--cd`, `--prompt`, `--format result-json`, `--timeout`, `--prompt-permission-mode fail-on-ask`) on the isolated branch. Tirion must change only the approved file (plus optional companion test). The worker is allowlisted to the workspace and capped at 2 attempts.
5. **Testing Agent.** Runs the repository's detected `test`, `typecheck`, `lint`, and `build` scripts, checks `git diff --check`, and enforces the changed-file allowlist. A failed check rejects the change.
6. **Quality Agent.** Reads the configured SonarQube Cloud quality gate (main branch on SonarQube Cloud Free, with branch scope recorded). It is **fail-closed**: only `OK` permits publication. `WARN`, `ERROR`, `NONE`, and `NOT_CONFIGURED` block the pull request.
7. **Publisher.** Only when coding, tests, and the quality gate all pass does it commit, push the isolated branch, and open a **draft** pull request. It never merges.
8. **Reporter Agent.** Writes the morning report as JSON and Markdown from verified facts, including failures and recovery events.

### Explicit agent handoffs

Every handoff is written to `runs/<runId>.jsonl` as a `handoff` event:

```text
orchestrator -> scout -> analyst -> coding -> testing -> quality -> publisher -> reporter -> orchestrator
```

Completed-step checkpoints are written after every step (`checkpoint_saved`) to `runs/<runId>.jsonl`, and the full state is atomically persisted to `runs/checkpoints/<runId>.state.json`.

---

## Architecture

```text
RepoNight (repository root)
├── apps/
│   ├── api/                    # Express API: repositories, integrations, runs, resume, reports
│   └── web/                    # React + Vite + Tailwind dashboard (Dashboard, Repositories, Control Center, Morning Report)
├── packages/
│   ├── shared/                 # Domain types, Zod config, safety policy, redaction
│   ├── persistence/            # Atomic JSON stores, state repository, RunLogger (JSONL), Omega SqliteMemoryStore
│   ├── integrations/           # GitHub (Octokit), SonarQube Cloud MCP, TirionWorker, git workspace, GitHubPrClient
│   ├── agents/                 # Deterministic policy + Scout, Analyst, Coding, Testing, Quality, Reporter agents
│   └── orchestration/          # Durable workflow engine, checkpoints, scheduler, Omega workflow definition
├── scripts/
│   ├── check-environment.ts    # npm run doctor
│   ├── night-shift-runner.ts   # npm run run -- --repo owner/name
│   └── overnight-run.ts        # npm run run:overnight -- --repo owner/name --hours 6
├── runs/                       # Structured run logs, checkpoint snapshots, run registry (local evidence for review)
├── reports/                    # Morning reports (JSON + Markdown)
├── codejanitor/                # Team-developed reference project (preserved, see attribution below)
└── tests/                      # Vitest suite, including a real forced-termination recovery test
```

### Omega (Future AGI) usage

- **Workflow orchestration:** `defineWorkflow`, `inputStep`, `toolStep`, `outputStep`, `createOmega`, `createWorkflowCheckpointer`, `FileWorkflowRunStore`.
- **Crash-safe checkpoints:** `durability: "sync"` with write-through `workflow.checkpointed` events and atomic write-temp-then-rename persistence.
- **Recovery:** `DurableWorkflowEngine.resumeRun` loads the full state snapshot, checks `completedSteps`, and skips every completed step. The Omega thread ID is `runId-r<restarts>` so a restarted process does not collide with the killed process's Omega record. Recovery is RepoNight-managed checkpoint and state recovery; RepoNight does not use Omega's native durable tool journal, so an interrupted in-progress step can re-run from its step boundary.
- **Memory:** `SqliteMemoryStore` is available through `@reponight/persistence`.

### Tirion usage

- Invoked headlessly by `TirionWorker` in `packages/integrations/src/tirion.ts`.
- `TIRION_CLI_PATH` defaults to `tirion`; `TIRION_TIMEOUT_SECONDS` defaults to 300; `TIRION_ACCESS_LEVEL` is defined in config.
- Environment inheritance is disabled (`inheritEnv: false`): GitHub and SonarQube secrets are not passed to the coding worker. Only explicit LLM/Tirion settings (hosted provider keys when set, or local Ollama settings `TIRION_OFFLINE`, `TIRION_BUILD_PROVIDER_PROFILE`, `TIRION_BUILD_BASE_MODEL`, `TIRION_HOME`) and required OS variables are passed.
- If Tirion is missing or fails, the run records a truthful failure and publishes nothing.
- Current limitation (verified 2026-12-23): native Tirion coding is not complete end-to-end. A real `read_slice` tool call executed in the local `qwen3:4b` experiment, but the post-tool response timed out. Later experiments made no tool call. Production runs have not produced a verified edit yet. See `evaluation/phase4-step46-report.md`.

### SonarQube Cloud usage

- Project dashboard: https://sonarcloud.io/project/overview?id=mnp210_NightShift (organization `mnp210`, project key `mnp210_NightShift`).

- `SonarQubeService` (`packages/integrations/src/sonarqube-service.ts`) uses the Omega `McpHttpClient` against the hosted SonarQube Cloud MCP endpoint with a strict read-only tool allowlist.
- The Quality Agent reads the configured SonarQube quality gate (main-branch gate on SonarQube Cloud Free, with branch scope recorded in the report); failed or unverified gates block publication.
- Link a project key to a connected repository in the dashboard or with `--sonar-key` in the CLI.

---

## Installation and configuration

Prerequisites:

- Node.js `>= 22.18.0`
- Git CLI
- **Tirion CLI** on `PATH` or via `TIRION_CLI_PATH`
- A GitHub token (`GITHUB_TOKEN`) with read access to repositories, issues, and pull request creation on the target repository
- A SonarQube Cloud token (`SONARQUBE_TOKEN`), organization, and project key
- Local Ollama running with the configured model (zero-cost default) or an LLM provider key for Tirion (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or `GOOGLE_API_KEY` in `.env`), or a credential stored with `tirion auth set`

```bash
npm install
cp .env.example .env
# Fill secrets in .env locally. Never commit .env.
npm run doctor
npm run typecheck
npm run lint
npm test
npm run build
```

Key environment variables (see `.env.example`):

| Variable | Purpose |
| --- | --- |
| `GITHUB_TOKEN` | Server-side GitHub access (never sent to the frontend) |
| `SONARQUBE_TOKEN` | SonarQube Cloud MCP token |
| `SONARQUBE_ORGANIZATION` | SonarQube Cloud organization key |
| `SONARQUBE_PROJECT_KEY` | SonarQube Cloud project key used by CLI runs |
| `SONARQUBE_MCP_URL` | Default `https://api.sonarcloud.io/mcp` |
| `REPONIGHT_REPO_ALLOWLIST` | Comma-separated `owner/repo` allowlist; enforced on connect and run |
| `REPONIGHT_WORKSPACE_DIR` | Local workspace root for allowlisted clones (default `./workspace`) |
| `TIRION_CLI_PATH` | Tirion binary path (default `tirion`) |
| `TIRION_TIMEOUT_SECONDS` | Tirion timeout (default 300) |
| `TIRION_MAX_ATTEMPTS` | Tirion attempts per issue (default 1, maximum 2) |
| `OMEGA_MODEL_PROVIDER` / `OMEGA_MODEL_ID` | Omega/Tirion provider and model (default local `ollama` / `qwen3.5:2b-q4_K_M`) |
| `OLLAMA_BASE_URL` | Local loopback Ollama endpoint (default `http://127.0.0.1:11434`) |
| `TIRION_HOME` | Optional isolated Tirion home directory |
| `NIGHT_SHIFT_MAX_FIXES` | Bounded task selection limit |
| `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GOOGLE_API_KEY` | Optional hosted LLM provider keys (leave empty for local Ollama; passed to the Tirion process only) |

The target repository must have an automated test script (or another detected check) for a low-risk finding to be eligible for unattended editing.

---

## Running

```bash
# Dev servers: API on :4000 and web on :5173
npm run dev

# Environment/preflight report
npm run doctor

# Single bounded Night Shift run
npm run run -- --repo owner/name --sonar-key your_sonar_key

# Resume a specific interrupted run
npm run run -- --resume --run-id wf-...

# Resume the most recent interrupted run(s)
npm run run -- --resume

# Overnight unattended loop (real wall-clock timestamps, real cycles)
npm run run:overnight -- --repo owner/name --hours 6 --interval-seconds 900 --sonar-key your_sonar_key
```

API endpoints include:

- `GET /api/health` — toolchain and credential status (secrets redacted)
- `GET /api/dashboard`, `GET /api/reports` — dashboard and morning report data
- `GET/POST/DELETE /api/repositories` — connect/inspect/remove allowlisted repositories
- `POST /api/night-shifts/start`, `POST /api/night-shifts/:id/stop`
- `POST /api/night-shifts/:id/resume`, `POST /api/night-shifts/recover`
- `GET /api/night-shifts/:id`, `GET /api/night-shifts/:id/checkpoints`

---

## Crash recovery ("pull the plug")

Each step atomically persists full workflow state (write temp file, then rename) to:

```text
runs/checkpoints/<runId>.state.json
```

The recovery test (`tests/workflow-recovery.test.ts`) does a real forced termination:

1. Starts a real workflow in a child process with a temporary local git repository (GitHub, SonarQube, PR, and Tirion are test fixtures).
2. Lets `start`, `scout`, and `analyze` complete and persist checkpoints.
3. Blocks inside the coding step, then force-kills the process tree with `taskkill /F /T` on Windows (`SIGKILL` elsewhere).
4. Starts a new process and calls `resumeRun` for the same `runId`.
5. Verifies completed steps were **not** repeated (scout/GitHub discovery and quality gate call counts), remaining steps finished, the fixture draft PR was created, logs stayed consistent, and the morning report recorded the recovery.

Run it with:

```bash
npm test
```

Manual reproduction on Windows:

```powershell
# 1. Start a run (in one terminal)
npm run run -- --repo owner/name

# 2. Kill the run's process tree from another terminal
taskkill /F /T /PID <pid>

# 3. Restart and resume the same run
npm run run -- --resume --run-id <run-id>
```

Completed steps are skipped. Any change that was mid-flight is re-attempted from its step boundary. This automated test proves the checkpoint/resume mechanism with fixtures; it is not a live GitHub recovery test. No live recovery run is recorded yet. Recovery uses RepoNight state and checkpoint files, not a native durable Omega tool journal.

---

## Six-hour unattended run

`scripts/overnight-run.ts` runs real cycles for the requested duration:

- Resumes an interrupted run first (same run ID, completed steps skipped).
- Otherwise starts a new bounded maintenance cycle.
- Writes `runs/overnight-<daemonId>.jsonl` with real timestamps, cycle results, failures, and recovery events.
- Does not fabricate timestamps and does not sleep-loop fake success events. Each cycle performs real scouting/analysis/checks.

To run the genuine six-hour cycle:

```bash
npm run run:overnight -- --repo owner/name --hours 6 --interval-seconds 900 --sonar-key your_sonar_key
```

**Status (2026-12-23): no genuine six-hour run has been completed.** No `runs/overnight-*.jsonl` log exists. The longest existing run is `wf-20261222120921-x0ku18` at 10 min 11.953 s. When a real six-hour run is completed, keep its log in `runs/` as evidence; do not fabricate or reconstruct timestamps.

---

## Morning report

Generated to `reports/<runId>.json` and `reports/<runId>.md`, and rendered in the dashboard's **Morning Report** section. It includes:

- Run ID, start/finish timestamps, duration, restarts/recoveries, log path
- Repositories inspected
- Issues discovered, accepted, and rejected/deferred
- Changes attempted, files modified
- Tests executed with exit codes and durations
- SonarQube quality gate status
- Tirion attempts (outcome, session, exit code, timeout)
- Pull requests prepared (draft, never merged)
- Failed operations and recovered operations
- Human intervention items
- Final recommendations

Failures are reported explicitly, not hidden.

---

## Security and safety limitations

- **No automatic merging.** Pull requests are drafts for human review.
- **Isolated branches only.** Default branch edits are refused.
- **Deterministic policy.** High-risk issues are never edited unattended. Medium-risk issues stay blocked unless a separately reviewed policy explicitly allows them.
- **Repository allowlist.** `REPONIGHT_REPO_ALLOWLIST` is enforced when connecting a repository and again before a run/workspace operation.
- **Fail-closed quality.** Unverified or failed SonarQube gates block publication.
- **Secrets.** Server-side tokens are redacted from logs, API errors, and health responses; `.env` is gitignored; Tirion runs without inherited secrets.
- **No issue-body command execution.** GitHub issue text is treated as untrusted data.
- **Human boundary.** Any rejected or unverified change is left for a human.

Known limitations:

- Recovery uses RepoNight state and checkpoint files (`runs/checkpoints/<runId>.state.json` and `completedSteps`), not Omega's native durable tool journal. Omega emits the expected warning `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT` during workflow tests; it is not suppressed because a journal is not configured or used. An interrupted step can repeat partial side effects when it re-runs.
- Live end-to-end operation requires a real GitHub token, SonarQube Cloud token/project, and installed/configured Tirion CLI.
- GitHub OAuth browser login is not implemented; server-side `GITHUB_TOKEN` is used.
- SonarQube analysis is discovered via MCP and the quality gate is read; triggering a new remote SonarQube scan is the responsibility of the target repository's CI.
- The scheduler is implemented and tested, but the hackathon submission focuses on the CLI/API bounded workflow.
- A local workspace directory must not contain uncommitted human work; RepoNight refuses to start on a dirty default branch.

---

## CodeJanitor reference project

`codejanitor/` is preserved as a team-developed reference project from the same hackathon work. RepoNight reuses its proven patterns (Tirion headless arguments, deterministic risk policy, changed-file allowlist, atomic checkpoints) while keeping its own monorepo/API/dashboard architecture. See `codejanitor/README.md` for that project's documentation. See root `LICENSE` for RepoNight's MIT license; `codejanitor/LICENSE` is preserved for the CodeJanitor reference project.

---

## Submission readiness (honest status)

Updated 2026-12-23 from verified local checks and public API responses. Evidence links are not invented; blocked items stay marked BLOCKED until real evidence exists.

| Requirement | Status | Evidence / blocker |
| --- | --- | --- |
| Public GitHub repository started during hackathon | PASS | https://github.com/mnp210/NightShift (public, created 2026-12-21) |
| README documenting agents and execution | PASS (local) | This README; commit and push the reviewed update to publish it |
| Open-source license | PASS (local, pending commit) | Root MIT `LICENSE` added with attribution; `codejanitor/LICENSE` preserved |
| Tirion CLI installed and detected | PASS | `tirion 0.5.0.983+a793bae22837` available; local Ollama provider configured (`qwen3.5:2b-q4_K_M`) |
| Tirion native coding round trip | INCOMPLETE | One real `read_slice` call executed in Step 4.6, but no final answer; Steps 4.6.1 and 4.6.2 made no tool call. Production runs modified 0 files. See `evaluation/phase4-step46-report.md` |
| SonarQube Cloud project with passing quality gate on main | PASS (main branch only) | [mnp210_NightShift](https://sonarcloud.io/project/overview?id=mnp210_NightShift); gate `OK`; latest analysis `2026-12-22T09:56:01+0000`; overall reliability 4.0 (D), security 4.0 (D), maintainability 1.0 (A), hotspots 0 / 100% reviewed; no candidate-branch analysis (SonarQube Cloud Free is main-only) |
| Six hours of genuine unattended activity in `runs/` | BLOCKED | Not completed; no `runs/overnight-*.jsonl` log; longest existing run is 10 min 11.953 s on 2026-12-22 |
| Demo video (<= 3 min) | BLOCKED | Not recorded; outline in `evaluation/final-submission-readiness.md`; must disclose incomplete Tirion coding |
| Agent responsibilities, handoffs, Tirion, Omega, SonarQube, crash recovery descriptions | PASS (local) | This README + code |
| Honest feedback about Tirion and Omega | PARTIAL | Local experiment findings in `evaluation/phase4-step46-report.md` and `evaluation/final-submission-readiness.md`; no live six-hour run feedback yet |
| `npm run doctor` | PASS | Passes (2026-12-23); reports Tirion available, GitHub/SonarQube/LLM settings configured, and local Ollama reachable |
| `npm test` | PASS | 95 tests pass in 13 files (2026-12-23), including the fixture-based forced-termination recovery test |
| `npm run typecheck` | PASS | Passes (2026-12-23) after correcting the recovery fixture result fields |
| `npm run lint` | PASS | ESLint passes (2026-12-23) |
| `npm run build` | PASS | All workspaces + Vite build pass (2026-12-23) |
