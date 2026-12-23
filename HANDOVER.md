# RepoNight — Teammate Handover

This document helps a teammate set up, run, and continue RepoNight. It does not change the published code or evidence. For full project details, read `README.md`.

## 1. Project purpose and architecture

RepoNight is an autonomous overnight GitHub repository maintenance platform built for the Sonar + Future AGI Night Shift Hackathon.

For each run it follows one bounded workflow:

```text
start -> scout -> analyze -> coding -> testing -> quality -> publish -> report -> output
```

- **Start / Orchestrator.** Validates the repository allowlist, prepares a local workspace, and creates an isolated branch `reponight/night-shift/<runId>`.
- **Scout.** Reads open GitHub issues and SonarQube findings. Read-only.
- **Analyst.** Applies deterministic risk rules and selects bounded low-risk tasks. High-risk items are always skipped; medium-risk items wait for a human.
- **Coding.** Invokes Tirion CLI on the isolated branch with a changed-file allowlist.
- **Testing.** Runs detected `test`, `typecheck`, `lint`, and `build` checks and `git diff --check`.
- **Quality.** Reads the SonarQube Cloud quality gate. It is fail-closed.
- **Publisher.** Opens a draft pull request only when coding, tests, and the gate pass. It never merges.
- **Reporter.** Writes JSON and Markdown morning reports from verified facts.

Architecture:

```text
apps/
  api/            Express API: repositories, integrations, runs, resume, reports
  web/            React + Vite + Tailwind dashboard
packages/
  shared/         Domain types, Zod config, safety policy, redaction
  persistence/    Atomic JSON stores, state repository, RunLogger, Omega memory store
  integrations/   GitHub, SonarQube Cloud MCP, Tirion worker, git workspace, PR client
  agents/         Scout, Analyst, Coding, Testing, Quality, Reporter
  orchestration/  Durable workflow engine, checkpoints, scheduler, Omega workflow
scripts/
  check-environment.ts  Environment preflight
  night-shift-runner.ts Single run and resume CLI
  overnight-run.ts      Multi-hour unattended loop
runs/             Run logs, checkpoint snapshots, run registry
reports/          Morning reports (JSON + Markdown)
tests/            Vitest suite
codejanitor/      Separate preserved teammate project (see section 8)
```

Agent handoffs, step checkpoints, and run state are logged to `runs/<runId>.jsonl`. Full state snapshots are written atomically to `runs/checkpoints/<runId>.state.json`.

## 2. Setup and prerequisites

Required:

- Node.js `>= 22.18.0`
- Git CLI
- Tirion CLI on `PATH`, or set `TIRION_CLI_PATH`
- A GitHub token with read access and pull request creation on the target repository
- A SonarQube Cloud token, organization, and project key
- Local Ollama with the configured model, or an optional hosted LLM key for Tirion

Steps:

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

`npm run doctor` checks Node, Git, Tirion, configured integrations, and local Ollama reachability. It redacts secrets in its output. Do not paste raw `.env` values or machine-specific doctor output into issues, reports, or commits.

## 3. Environment variables and safe configuration

All configuration lives in `.env` locally (see `.env.example`). `.env` is gitignored. Never commit real tokens or keys.

| Variable | Purpose |
| --- | --- |
| `PORT` | API port (default `4000`) |
| `NODE_ENV` | Runtime mode |
| `REPONIGHT_DATA_DIR` / `REPONIGHT_REPORTS_DIR` | Local data and report directories |
| `REPONIGHT_CORS_ORIGIN` | Allowed dashboard origin |
| `REPONIGHT_WORKSPACE_DIR` | Local root for allowlisted clones (default `./workspace`) |
| `GITHUB_TOKEN` | Server-side GitHub access; never sent to the frontend |
| `GITHUB_OAUTH_CLIENT_ID` / `GITHUB_OAUTH_CLIENT_SECRET` | Reserved OAuth settings (browser login not implemented) |
| `SONARQUBE_TOKEN` | SonarQube Cloud MCP token |
| `SONARQUBE_HOST_URL` | SonarQube Cloud host (default `https://sonarcloud.io`) |
| `SONARQUBE_MCP_URL` | MCP endpoint (default `https://api.sonarcloud.io/mcp`) |
| `SONARQUBE_ORGANIZATION` / `SONARQUBE_PROJECT_KEY` | SonarQube Cloud organization and project |
| `SONARQUBE_FREE_TIER` | Main-branch-only behavior flag |
| `SONARQUBE_PUBLIC_READ_ONLY` | Anonymous public-project read mode when no token is set |
| `REPONIGHT_REPO_ALLOWLIST` | Comma-separated `owner/repo` allowlist; enforced on connect and run |
| `OMEGA_MODEL_PROVIDER` / `OMEGA_MODEL_ID` | Omega/Tirion provider and model (default local `ollama` / `qwen3.5:2b-q4_K_M`) |
| `OLLAMA_BASE_URL` | Loopback Ollama endpoint (default `http://127.0.0.1:11434`) |
| `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GOOGLE_API_KEY` | Optional hosted keys; passed only to the Tirion process |
| `TIRION_CLI_PATH` | Tirion binary (default `tirion`) |
| `TIRION_TIMEOUT_SECONDS` | Tirion timeout (default `300`) |
| `TIRION_MAX_ATTEMPTS` | Attempts per issue (default `1`, maximum `2`) |
| `TIRION_ACCESS_LEVEL` | Tirion access level (default `workspace-write`) |
| `TIRION_HOME` | Optional isolated Tirion home directory |
| `NIGHT_SHIFT_MAX_FIXES` | Bounded task selection limit |
| `NIGHT_SHIFT_MAX_DURATION_MINUTES` | Run duration bound |

Safety rules for configuration:

- Keep `.env` local and gitignored.
- Use a fine-grained token with the minimum needed repository permissions.
- `OLLAMA_BASE_URL` must be a loopback address.
- Tirion runs with inherited environment disabled, so GitHub and SonarQube secrets are not passed to the coding worker.
- Do not copy real local paths, usernames, or tokens into `runs/`, `reports/`, issues, or documentation.

## 4. How to run

### Local Ollama

Start Ollama locally and confirm the configured model is installed:

```bash
ollama list
```

Default model: `qwen3.5:2b-q4_K_M`. Ollama is the zero-cost default provider. Hosted provider keys are optional and only passed to Tirion.

### API and frontend

```bash
npm run dev
```

This starts the API on `http://localhost:4000` and the dashboard on `http://localhost:5173`.

You can also start them separately:

```bash
npm run dev:api
npm run dev:web
```

### Agents, tests, and checks

Run the full verification set:

```bash
npm run doctor
npm run typecheck
npm run lint
npm test
npm run build
```

Agents run inside the workflow engine during a Night Shift run. They are not separate long-running services.

### A single Night Shift run

```bash
npm run run -- --repo owner/name --sonar-key your_sonar_key
```

### Resume an interrupted run

```bash
npm run run -- --resume --run-id wf-...
npm run run -- --resume
```

### Overnight loop

```bash
npm run run:overnight -- --repo owner/name --hours 6 --interval-seconds 900 --sonar-key your_sonar_key
```

The loop resumes an interrupted run first, otherwise starts a new bounded cycle. Each cycle uses real timestamps and real work. Do not fabricate or reconstruct run logs.

## 5. Current working features and known limitations

Working and verified:

- Bounded six-agent workflow with explicit handoffs and JSONL logs.
- Deterministic risk policy and changed-file allowlist.
- Fail-closed SonarQube quality gate check over read-only MCP tools.
- Draft-only pull requests; no merging and no default-branch edits.
- Environment preflight, secret redaction, and repository allowlist.
- Crash recovery through RepoNight checkpoints and state files.
- Fixture-based forced-termination recovery test in `tests/workflow-recovery.test.ts`.
- Automated checks pass: `doctor`, `typecheck`, `lint`, `test`, and `build`.

Known limitations:

- **Tirion native coding is not complete end-to-end.** A real `read_slice` tool call executed once in a local experiment, but the post-tool response timed out. Later experiments made no tool call. Production runs modified zero files. See `evaluation/phase4-step46-report.md`.
- **Recovery is RepoNight-managed, not native Omega tool journaling.** See section 6.
- GitHub OAuth browser login is not implemented; the API uses server-side `GITHUB_TOKEN`.
- SonarQube Cloud Free analyzes the main branch only. Triggering a new remote scan is the responsibility of the target repository's CI.
- Live end-to-end operation needs real GitHub and SonarQube credentials and a configured Tirion CLI.
- The scheduler is implemented and tested, but the submission focus is the CLI/API bounded workflow.
- RepoNight refuses to start on a dirty default branch in the local workspace.
- Some published evidence in earlier commits still contains old local path details. Do not repeat those details in new files.

## 6. Recovery architecture

RepoNight persists completed-step checkpoints after every step. Full workflow state is written atomically (write temp file, then rename) to:

```text
runs/checkpoints/<runId>.state.json
```

On resume, `DurableWorkflowEngine.resumeRun` loads the snapshot, checks `completedSteps`, and skips completed steps. The Omega thread ID includes the restart counter so a restarted process does not collide with the killed process's record.

Important distinction: RepoNight does **not** use Omega's native durable tool journal. An interrupted in-progress step re-runs from its step boundary and can repeat partial side effects. Omega emits `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT` during workflow tests for this reason. That warning is expected and stays visible.

The automated recovery test proves the mechanism with fixtures. It is not a live GitHub recovery test.

## 7. Outstanding hackathon requirements

These items are still open. Do not mark the submission complete until real evidence exists.

- **Six-hour unattended run.** No genuine six-hour run is recorded. No `runs/overnight-*.jsonl` log exists. The longest recorded run is `wf-20261222120921-x0ku18` at about 10 minutes.
- **Demo video.** Not recorded. The video must be three minutes or shorter and must honestly disclose the incomplete Tirion coding round trip.
- **Full Tirion round trip.** A verified end-to-end edit and test pass through native Tirion coding has not happened yet.
- **Live GitHub recovery proof.** Recovery is proven with fixtures only. A real forced-termination and resume against GitHub is still needed.

Keep evidence honest. Never invent timestamps or results. Keep real logs in `runs/` and reports in `reports/` when a real run is completed.

## 8. Development workflow

- Work on a feature branch and open a pull request. Do not push directly to `main` for regular work unless the team agrees.
- Keep commits small and focused. Use clear messages such as `feat:`, `fix:`, `docs:`, and `chore:`.
- Run `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` before opening a pull request.
- Never commit `.env`, tokens, generated build output, local worktrees, checkpoint state snapshots with local paths, or machine-specific files.
- Do not force-push or rewrite shared history.
- Keep `codejanitor/` untouched.

## 9. Preserved reference project: `codejanitor/`

`codejanitor/` is a separate, preserved, team-developed project from the same hackathon work. RepoNight reuses some of its patterns, but it has its own architecture. Do not overwrite, delete, move, or merge `codejanitor/` without clear team agreement. It has its own `README.md` and `LICENSE`.

## 10. Access

Direct write access to the GitHub repository must be granted by the repository owner. Use the teammate's exact GitHub username when asking for access. Do not guess or invite an unconfirmed account.
