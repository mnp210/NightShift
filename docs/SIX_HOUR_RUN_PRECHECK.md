# RepoNight — Six-Hour Unattended Execution Precheck

**Branch:** `fix/reponight-completion` (base `1386513`, 83 status entries preserved; `main` untouched; latest Tirion `resolveDriftedTargetLine` + `expected_sha256` + Omega recovery/reporting fixes confirmed present)  
**Status:** **READY FOR REVIEW (NOT STARTED)** — per instructions, the 6-hour run has not been launched.

---

## 1. Scheduler Behavior (`scripts/overnight-run.ts`)

*(Note: `packages/orchestration/src/overnight-run.ts` does not exist; the unattended loop lives in `scripts/overnight-run.ts`, while `packages/orchestration/src/scheduler.ts` handles cron schedules.)*

| Behavior | Status | Verified Implementation |
| --- | --- | --- |
| Six-hour duration | **VERIFIED** | `deadline = Date.now() + hours * 3600 * 1000` (`--hours 6` → `21,600,000 ms`). |
| Interval handling | **VERIFIED** | `--interval-seconds 900` sleeps **900s (15 min) after each cycle finishes**, capped by `remainingMs = deadline - Date.now()`. |
| Real cycle execution | **VERIFIED** | Calls `engine.createRun({ maxFixes })`, `engine.startRun(runId)`, and `engine.waitForRun(runId, 30 * 60 * 1000)`. |
| Checkpoint persistence | **VERIFIED** | Atomic write-temp-then-rename snapshots (`checkpoints/<runId>.checkpoint.json`, `checkpoints/<runId>.state.json`) + Omega `omega-workflow-runs.json`. |
| Error resilience | **VERIFIED** | Each cycle is wrapped in `try/catch`; errors log `cycle_error` with ISO timestamp and the loop continues until `deadline` or signal. |
| Completed task idempotency | **VERIFIED** | Interrupted runs (`running`/`recovering`) are resumed via `findInterruptedRunIds()` without repeating completed steps (`completedSteps`). |
| Continuous timestamped logs | **VERIFIED** | Every record includes `time: new Date().toISOString()` in append-only JSONL (`RunLogger` with secret redaction). |
| No IDE interaction required | **VERIFIED** | Plain Node/`tsx` CLI process; no prompts or interactive logins. |
| Safe stop handling | **VERIFIED (with caveat)** | `SIGINT`/`SIGTERM` set `stopping = true` and log `daemon_signal`; if currently inside the 900s sleep, exit waits for the sleep timer to finish. |
| Final reports | **VERIFIED** | Every cycle writes `<runId>.json` and `<runId>.md` morning reports (including on failure via `ensureReportOnFailure`). |

---

## 2. Exact Launch Command (Do Not Run Until Approved)

```powershell
$env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
$env:REPONIGHT_DATA_DIR = "<REPO_ROOT>\runs\final-six-hour-session"
$env:REPONIGHT_REPORTS_DIR = "<REPO_ROOT>\runs\final-six-hour-session\reports"
$env:REPONIGHT_WORKSPACE_DIR = "$env:TEMP\reponight-final-verify\workspace"  # or a prepared workspace with node_modules
$env:TIRION_MAX_ATTEMPTS = "1"
$env:TIRION_TIMEOUT_SECONDS = "300"

npx.cmd tsx scripts/overnight-run.ts `
  --repo mnp210/NightShift `
  --hours 6 `
  --interval-seconds 900 `
  --max-fixes 1 `
  --sonar-key mnp210_NightShift `
  --daemon-id overnight-6h
```

*(Note: `mnp210/NightShift` is allowlisted in `REPONIGHT_REPO_ALLOWLIST`. Do **not** point `REPONIGHT_WORKSPACE_DIR` at a repo without `node_modules` installed, or `npm test`/`typecheck`/`lint`/`build` will fail during the `testing` step.)*

---

## 3. Repository Selected

- **Allowlisted repo:** `mnp210/NightShift` (SonarQube Cloud project `mnp210_NightShift`, `main` baseline `OK`, 18 open findings).
- **Safety:** `origin` is removed in the prepared disposable workspace (`%TEMP%\reponight-final-verify\workspace\mnp210__NightShift`), so pushing to GitHub or modifying `main` is physically impossible.
- **Note on existing `workspace/mnp210__NightShift`:** Currently has `node_modules` **missing** (`HAS_NODE_MODULES: False`) and sits on an older branch (`wf-20261222120649-2len3z`).

---

## 4. Configuration Validation (`VERIFIED`)

- **Tirion CLI:** `0.6.0.998+810b44006d6a` (`<USER_HOME>\AppData\Local\Programs\tirion\tirion.exe`)
- **Ollama:** `0.40.25` running at `http://127.0.0.1:11434` (`localLoopbackOnly: true`, `offlineForOllama: true`)
- **Model Profile:** `[roles] build = "local"` → `qwen3:4b-instruct`, `temperature = 0`, `num_ctx = 16384`
- **Validation:** `tirion config validate --strict` passed with zero warnings; `tirion config explain model_profiles.local.temperature` returned `0`.
- **No secrets printed or copied.**

---

## 5. Comparator Semantics Review & Test Results

- **Review (`localeCompare` vs ordinal comparator):**
  - Original `packages/integrations/src/workspace.ts` used `Array.from(files).sort()` (UTF-16 code-unit order, locale-independent).
  - Tirion's `localeCompare` patch satisfies SonarQube `typescript:S2871` literally, but introduces locale-sensitive collation (e.g., `"packages/B.ts"` vs `"packages/a.ts"` flips in `en-US`).
  - An explicit ordinal comparator `(a, b) => (a < b ? -1 : a > b ? 1 : 0)` matches default `Array.prototype.sort()` identically across all locales.
- **Regression test added (`tests/repair-verification.test.ts`):** Verifies `ordinalSorted` equals `defaultSorted` while `localeCompare("en-US")` differs on mixed-case paths.
- **Test run (`npx.cmd vitest run tests/repair-verification.test.ts`):** **VERIFIED — 3/3 passed** (11.51s).
- **Short scheduler smoke test (`final-verify-2`, `wf-20261223042311-voo0i9`):** **VERIFIED** — Real Tirion (`sess_2b32be150fedb34e`, `$0.00`), `daemon_started` → `cycle_started` → `cycle_run_created` → `cycle_finished` (`issuesDiscovered=18, fixesProposed=1, testsPassed=4, testsFailed=0, qualityGateStatus=OK`) → `daemon_finished`, atomic checkpoints created, morning report `.json` + `.md` generated.
- **No fake heartbeats or mocked agent activity.**

---

## 6. Logging Location (`CREATED`)

Dedicated directory created and empty, ready for the 6-hour launch:
- `<REPO_ROOT>\runs\final-six-hour-session\`
  - `overnight-6h.jsonl` — daemon lifecycle, cycle start/finish, errors, signals
  - `wf-*.jsonl` — per-cycle timestamped agent events, Tirion sessions, checkpoints
  - `checkpoints\wf-*.checkpoint.json` & `checkpoints\wf-*.state.json` — atomic checkpoints
  - `checkpoints\omega-workflow-runs.json` — Omega durable run store
  - `night-shift-runs.json` & `repositories.json` — run registry
  - `reports\wf-*.json` & `reports\wf-*.md` — per-cycle morning reports

---

## 7. Recovery Behavior (`VERIFIED`)

- On restart, `scripts/overnight-run.ts` checks `engine.findInterruptedRunIds()` before creating a new run.
- Interrupted runs (`running` / `recovering`) resume from persisted `completedSteps` without repeating finished steps (verified via real forced kill `taskkill /F /T` in `tests/workflow-recovery.test.ts`).
- Bounded retries: `maxRetries = 3` per workflow run, `TIRION_MAX_ATTEMPTS = 1` per cycle, `TIRION_TIMEOUT_SECONDS = 300`, `waitForRun` timeout `30 min`.

---

## 8. Known Limitations & Pre-Launch Blockers to Review

1. **Multi-cycle dirty-workspace behavior (IMPORTANT):** Because SonarQube Cloud Free does not analyze feature branches (`branchScoped: false`, `passed: false`), Cycle 1 leaves its verified edit uncommitted on `reponight/night-shift/<wf-1>` (no commit/push occurs because `publish` is blocked). **Cycle 2 onward will throw `"Refusing to create an isolated branch on a dirty workspace"`** in `prepareIsolatedBranch` unless either:
   - the workspace is cleanly reset/stashed or committed locally on Cycle 1's isolated branch (without pushing) before Cycle 2 starts, **or**
   - each cycle creates its own isolated worktree.
   *(Decide before launching the 6-hour run so Cycles 2–N do not all fail cleanly on dirty workspace!)*
2. **SonarQube Cloud Free (`BLOCKED` for branch verification):** Feature branches cannot be gated remotely; `quality` fails closed (`passed: false`) and marks locally verified fixes `needs_human`.
3. **Sleep-time signal latency:** `SIGINT`/`SIGTERM` waits for the active 900s sleep timer to expire before exiting.
4. **Partial CPU offload on 4 GB VRAM:** `num_ctx = 16384` runs ~2.3 min per Tirion coding attempt.
5. **Default `workspace/mnp210__NightShift` lacks `node_modules`:** Use the prepared disposable workspace (or run `npm.cmd ci` in `workspace/mnp210__NightShift` first).
6. **Credential rotation:** Rotate distributed `.env` keys before production use.
