# RepoNight — Six-Hour Final Launch Checklist

**Status:** **AWAITING USER APPROVAL (NOT LAUNCHED)**  
**Fresh Daemon ID:** `overnight-6h-20261223`  
**Log & Checkpoint Directory:** `<REPO_ROOT>\runs\final-six-hour-session` (empty, ready)

---

## 1. Preflight Verification Matrix

| # | Check | Status | Verified Details |
| --- | --- | --- | --- |
| 1 | Active branch is `fix/reponight-completion` | **VERIFIED** | `fix/reponight-completion` (base `1386513`; `main` untouched). |
| 2 | Existing teammate changes preserved | **VERIFIED** | `89` status entries preserved (83 prior + approved repair files/reports; nothing reset, reverted, or discarded). |
| 3 | Disposable workspace is clean on `main` | **BLOCKED (prep needed before launch)** | `%TEMP%\reponight-final-verify\workspace\mnp210__NightShift` is currently on `reponight/night-shift/wf-20261223042311-voo0i9` (`0330f92`) with `1` modified file (`packages/integrations/src/workspace.ts` from `final-verify-2`). Clean/switch **that disposable temp clone only** back to `main` (or clone a fresh disposable workspace) before Cycle 1. |
| 4 | Workspace dependencies installed | **VERIFIED** | `node_modules` present (`WS_NODE_MODULES: True`). |
| 5 | Tirion CLI works | **VERIFIED** | `tirion 0.6.0.998+810b44006d6a` at `<USER_HOME>/AppData/Local/Programs/tirion/tirion.exe`. |
| 6 | Ollama and `qwen3:4b-instruct` available | **VERIFIED** | Ollama `0.40.25` running at `http://127.0.0.1:11434`; installed models: `qwen3:4b-instruct, qwen2.5vl:3b`. |
| 7 | `temperature=0` and `num_ctx=16384` remain configured | **VERIFIED** | Confirmed in `<USER_HOME>\AppData\Local\Tirion\config\user-settings.toml`; `tirion config validate --strict` passed (`config OK`); `tirion config explain model_profiles.local.temperature` returned `0`. |
| 8 | `npm.cmd run doctor` passes | **VERIFIED** | Exit `0` (`omega`, `git`, `tirion`, `ollama`, `credentials`, `localLoopbackOnly: true`, `offlineForOllama: true`). |
| 9 | No stale daemon state for `overnight-6h-20261223` | **VERIFIED** | `<REPO_ROOT>\runs\final-six-hour-session` contains only empty `checkpoints` and `reports` directories. |
| 10 | Genuine eligible SonarQube findings exist | **VERIFIED** | `18` open findings on `mnp210_NightShift` (`main`), including `10` non-security, non-`codejanitor/` candidates. |
| 11 | Persistent daemon branch can be created safely | **VERIFIED** (after Check #3) | No `reponight/daemon/*` branch exists yet in the disposable workspace; once on clean `main`, Cycle 1 creates `reponight/daemon/overnight-6h-20261223` with no Git remote (`WS_REMOTES: ''`). |
| 12 | Three-cycle scheduler tests remain passing | **VERIFIED** | `tests/overnight-scheduler.test.ts` passed **3/3** (15.67s) during the latest regression run with zero subsequent source edits. |
| 13 | Log and checkpoint directories ready | **VERIFIED** | `<REPO_ROOT>\runs\final-six-hour-session`, `...\checkpoints`, and `...\reports` all exist and are empty. |
| 14 | No automatic GitHub publishing or merging | **VERIFIED** | Disposable workspace has no Git remote (`origin` removed); `SONARQUBE_FREE_TIER=true` blocks auto-publish (`branchScoped=false`, `passed=false`); auto-merge is permanently disabled. |
| 15 | Scheduler stops gracefully when interrupted | **VERIFIED** (unit) / **NOT TESTED** (live OS signal) | `interruptibleSleep` aborted a `900,000 ms` delay in `26 ms`; `SIGINT`, `SIGTERM`, and Windows `SIGBREAK` handlers persist state and flush JSONL logs immediately. |

---

## 2. Windows Power / Sleep Settings (Read-Only)

- **Active scheme:** `Turbo` (`6fecc5ae-f350-48a5-b669-b472cb895ccf`)
- **Sleep (`STANDBYIDLE`):** AC = `0x00000000` (Never) · DC = `0x00000000` (Never)
- **Hibernate (`HIBERNATEIDLE`):** AC = `0x00000000` (Never) · DC = `0x00000000` (Never)
- **Assessment:** **VERIFIED** — The system will remain awake during the 6-hour run. Keep AC power connected so the battery does not deplete (no system power settings were changed).

---

## 3. Timing Semantics Verification (`scripts/overnight-run.ts`)

- **Six-hour deadline:** `deadline = Date.now() + hours * 3600 * 1000` → `--hours 6` is exactly **21,600,000 ms (6 hours)**.
- **900-second interval:** `--interval-seconds 900` sleeps **900 seconds (15 minutes) after each cycle finishes**, clamped to `remainingMs = deadline - Date.now()`.
- **Max fixes:** `--max-fixes 1` selects at most **1** low-risk eligible issue per cycle.
- **No mocks:** Invokes live SonarQube Cloud REST/MCP, real Omega orchestration, and live `tirion.exe` + Ollama `qwen3:4b-instruct`.

---

## 4. Exact PowerShell Launch Command (Await Approval Before Running)

*(Step 1 resets **only** the disposable `%TEMP%\reponight-final-verify\workspace\mnp210__NightShift` clone back to its clean `main` baseline `0330f92` — it never touches `<REPO_ROOT>`.)*

```powershell
# 1. Prepare clean disposable workspace on main (does NOT touch <REPO_ROOT>)
$ws = "$env:TEMP\reponight-final-verify\workspace\mnp210__NightShift"
git -C $ws checkout -f main
git -C $ws clean -fd

# 2. Configure environment for 6-hour unattended session
$env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
$env:REPONIGHT_DATA_DIR = "<REPO_ROOT>\runs\final-six-hour-session"
$env:REPONIGHT_REPORTS_DIR = "<REPO_ROOT>\runs\final-six-hour-session\reports"
$env:REPONIGHT_WORKSPACE_DIR = "$env:TEMP\reponight-final-verify\workspace"
$env:TIRION_MAX_ATTEMPTS = "1"
$env:TIRION_TIMEOUT_SECONDS = "300"

# 3. Launch genuine 6-hour unattended execution
npx.cmd tsx scripts/overnight-run.ts `
  --repo mnp210/NightShift `
  --hours 6 `
  --interval-seconds 900 `
  --max-fixes 1 `
  --max-issue-attempts 2 `
  --sonar-key mnp210_NightShift `
  --daemon-id overnight-6h-20261223
```

---

## 5. Logs & Monitoring Paths

- Daemon log: `<REPO_ROOT>\runs\final-six-hour-session\overnight-6h-20261223.jsonl`
- Daemon state: `<REPO_ROOT>\runs\final-six-hour-session\overnight-6h-20261223.daemon-state.json`
- Per-cycle logs: `<REPO_ROOT>\runs\final-six-hour-session\wf-*.jsonl`
- Checkpoints: `<REPO_ROOT>\runs\final-six-hour-session\checkpoints\`
- Morning reports: `<REPO_ROOT>\runs\final-six-hour-session\reports\`

---

## 6. Known Limitations

- **SonarQube Cloud Free (`BLOCKED` for branch verification):** Feature branches cannot be gated remotely; verified local patches are saved as `locally_verified` with `sonarVerified: false` and never auto-pushed.
- **Partial CPU offload on 4 GB VRAM:** ~2.3 min per Tirion coding call at `num_ctx = 16384`.
- **Credential rotation:** Rotate distributed `.env` keys before production use.
