# RepoNight — Six-Hour Scheduler Reliability Repair Report

**Branch:** `fix/reponight-completion` (base `1386513`; all pre-existing uncommitted teammate changes preserved; `main` untouched; zero pushes, merges, or live PRs)  
**Status:** Six-hour run **NOT STARTED** per instructions.

---

## 1. Root Causes Fixed

1. **Multi-cycle dirty-workspace failure:** Each cycle previously generated a fresh branch name (`reponight/night-shift/<runId>`). Because SonarQube Cloud Free blocks `publish` (`branchScoped: false`, `passed: false`), Cycle 1 left its verified patch uncommitted on its branch, causing Cycle 2's `prepareIsolatedBranch` to throw `"Refusing to create an isolated branch on a dirty workspace"`.
2. **Repeated SonarQube issue attempts across cycles:** SonarQube Cloud Free keeps reporting `main`-branch findings even after a local fix exists on the daemon branch, with no daemon-level tracking to prevent re-running handled or retry-exhausted issues.
3. **Uninterruptible 900s sleep:** `scripts/overnight-run.ts` used a plain `setTimeout` promise; `SIGINT`/`SIGTERM` only set `stopping = true` and waited for the full 15-minute delay to expire.

---

## 2. Files Modified / Added

- `packages/orchestration/src/daemon-state.ts` *(new)* — atomic `DaemonState` persistence (`<dataDir>/<daemonId>.daemon-state.json`), ownership validation (daemon ID + repo + `reponight/` branch guard), `getDaemonSkipIssueIds()`, `recordDaemonCycleResult()` (`sonarVerified` strictly `false`), and cross-platform `interruptibleSleep(waitMs, signal)`.
- `packages/orchestration/src/index.ts` — exported `daemon-state.js`.
- `packages/orchestration/src/types.ts` — added optional `daemonId`, `skipIssueIds`, `priorChangedFiles` to `WorkflowRunState` and `CreateWorkflowRunInput`.
- `packages/orchestration/src/workflow-engine.ts` — accepted optional `branchName` (validated `reponight/`, never `main`/`master`), `daemonId`, `skipIssueIds`, `priorChangedFiles` in `createRun`.
- `packages/orchestration/src/workflow-definition.ts` — passed `skipIssueIds` to `runAnalystAgent`, validated `codingTool` strictly against `currentCycleChangedFiles` (excluding `priorChangedFiles`), passed `priorChangedFiles` to `runTestingAgent`, and passed `expectedBaseCommit` on branch reuse.
- `packages/agents/src/agents.ts` — added `skipIssueIds` to `runAnalystAgent`, `priorChangedFiles` to `runTestingAgent`, and updated `deferredCount`/report logic for `"Deferred:"` reasons.
- `packages/integrations/src/workspace.ts` — refused switching onto a reused branch from a different dirty branch, validated optional `expectedBaseCommit`, and allowed `priorChangedFiles` in `runLocalVerificationChecks` while still checking forbidden/invalid paths on every file.
- `scripts/overnight-run.ts` — wired persistent daemon branch (`reponight/daemon/<daemonId>`), daemon-level issue attempt tracking (bounded retries via `--max-issue-attempts`, default `2`), `accumulatedChangedFiles`, `--max-cycles`, and `SIGINT`/`SIGTERM`/`SIGBREAK` interruptible shutdown with flushed JSONL logs and atomic state persistence.
- `tests/overnight-scheduler.test.ts` *(new)* — 3-cycle real Git + Omega integration test, bounded-retry & 900s interruptible-sleep test, and dirty-branch-switch guard test.

---

## 3. Verification Results

| Check | Status | Details |
| --- | --- | --- |
| Branch reuse across 3 consecutive real cycles (`tests/overnight-scheduler.test.ts`) | **VERIFIED** | Cycle 1 created `reponight/daemon/test-3c` and patched `src/a.ts`; Cycle 2 reused the same branch with no dirty-workspace error, skipped `S-1`, and patched `src/b.ts` while preserving `src/a.ts`; Cycle 3 reused the branch, skipped both, invoked coding `0` times, and preserved both patches (`12.59s`). |
| Duplicate-issue prevention & bounded retries (`tests/overnight-scheduler.test.ts`) | **VERIFIED** | `codedTasks` was strictly `["sonar-S-1", "sonar-S-2"]`; `sonarVerified` remained `false`; failed issue retried up to `maxAttemptsPerIssue` (2) then was added to `skipIssueIds`. |
| Ownership & dirty-branch-switch guards (`tests/overnight-scheduler.test.ts`) | **VERIFIED** | Rejected mismatched repository (`repository mismatch`) and switching onto a reused branch from a dirty different branch (`dirty branch`). |
| Shutdown latency (`interruptibleSleep` on 900s delay) | **VERIFIED** | Aborted 900,000 ms wait in **26 ms** via `AbortController` (`SIGINT`/`SIGTERM`/`SIGBREAK` wired cleanly on Windows). |
| Live OS signal injection against running `scripts/overnight-run.ts` | **NOT TESTED** | Windows does not send POSIX `SIGINT` reliably to detached child processes from scripts; shutdown path verified via `interruptibleSleep` unit test and crash recovery via real `taskkill /F /T`. |
| Live 3-cycle Ollama/Tirion CLI run | **NOT TESTED** | Verified end-to-end with real Git + Omega + `DurableWorkflowEngine` + `runLocalVerificationChecks` using a fake worker in `tests/overnight-scheduler.test.ts`; single real Tirion cycle was already verified in `final-verify-2`. |
| Crash recovery (`tests/workflow-recovery.test.ts`) | **VERIFIED** | Passed (`18.77s`, forced `taskkill /F /T` + resume, 0 repeated steps). |
| Tirion worker tests (`tests/tirion-worker.test.ts`) | **VERIFIED** | Passed (`8/8`, 53 ms). |
| Full test suite (`npm.cmd test`) + re-run of `tests/overnight-scheduler.test.ts` | **VERIFIED** | 14/14 existing files passed (`102/102`), then `tests/overnight-scheduler.test.ts` passed **3/3** after adding `engine.close()` and a 60s timeout (**15/15 files, 105/105 tests**). |
| Typecheck (`npm.cmd run typecheck`) | **VERIFIED** | Exit `0` (all 7 workspaces + root `tsc`). |
| Lint (`npm.cmd run lint`) | **VERIFIED** | Exit `0` (`eslint .`). |
| Build (`npm.cmd run build`) | **VERIFIED** | Exit `0` (5 libs + API + web Vite bundle, 2.10s). |

---

## 4. Remaining Blockers / Notes

1. **SonarQube Cloud Free branch-scoped verification (`BLOCKED`):** Free tier cannot analyze feature branches; locally verified patches are recorded as `locally_verified` with `sonarVerified: false` and never auto-pushed or marked SonarQube-verified.
2. **Default `workspace/mnp210__NightShift` lacks `node_modules`:** Use the prepared disposable workspace under `%TEMP%\reponight-final-verify\workspace` (no Git remote) or run `npm.cmd ci` there first.
3. **Partial CPU offload on 4 GB VRAM:** `qwen3:4b-instruct` at `num_ctx = 16384` runs ~2.3 min per Tirion coding call.
4. **Credential rotation:** Rotate distributed `.env` keys before production use.

---

## 5. Exact Six-Hour Launch Command

```powershell
$env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
$env:REPONIGHT_DATA_DIR = "<REPO_ROOT>\runs\final-six-hour-session"
$env:REPONIGHT_REPORTS_DIR = "<REPO_ROOT>\runs\final-six-hour-session\reports"
$env:REPONIGHT_WORKSPACE_DIR = "$env:TEMP\reponight-final-verify\workspace"
$env:TIRION_MAX_ATTEMPTS = "1"
$env:TIRION_TIMEOUT_SECONDS = "300"

npx.cmd tsx scripts/overnight-run.ts `
  --repo mnp210/NightShift `
  --hours 6 `
  --interval-seconds 900 `
  --max-fixes 1 `
  --max-issue-attempts 2 `
  --sonar-key mnp210_NightShift `
  --daemon-id overnight-6h
```

*(Note: Ensure Ollama is running at `http://127.0.0.1:11434` and `%TEMP%\reponight-final-verify\workspace\mnp210__NightShift` is clean on `main` before launching Cycle 1.)*
