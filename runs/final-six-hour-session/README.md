# Final Six-Hour Unattended Run — Evidence Package

This directory is reserved for **one genuine, uninterrupted six-hour unattended RepoNight run**. It currently contains preparation files only. **No qualifying run has been recorded yet.**

> **Status: PENDING — NOT YET QUALIFIED.** Do not claim the six-hour requirement is met until a real daemon run completes and `verify-six-hour-run.mjs` returns `PASS`.

## 1. Requirement

- **Duration:** at least **6 consecutive hours** (21,600 seconds) between the recorded `daemon_started` and `daemon_finished` timestamps in the daemon JSONL log.
- **Genuine activity:** real workflow/agent execution (SonarQube discovery, Tirion coding, tests, quality checks, reports) with timestamped events throughout the run — not only a heartbeat or an idle scheduler process.
- **No fabrication:** never create, edit, backfill, simulate, or reconstruct events, timestamps, checkpoints, reports, or success logs.
- **Continuity:** one uninterrupted attempt. An interruption, restart, or long event gap breaks continuity and fails verification.

## 2. Required Evidence Format

A genuine qualifying run writes all of the following into this directory using the real daemon (`scripts/overnight-run.ts`):

| Evidence | Path pattern | Produced by |
| --- | --- | --- |
| Daemon event log | `overnight-6h-<id>.jsonl` | `overnight-run.ts` (`daemon_started`, `cycle_started`, `cycle_finished`, `cycle_waiting`, `daemon_finished`, etc.) |
| Daemon state | `overnight-6h-<id>.daemon-state.json` | `saveDaemonState` after each cycle |
| Per-cycle workflow logs | `wf-*.jsonl` | `DurableWorkflowEngine` run logger |
| Per-cycle checkpoints | `checkpoints/<runId>.checkpoint.json` and `<runId>.state.json` | Workflow engine checkpoint persistence |
| Final/Morning reports | `reports/<runId>.md` and `reports/<runId>.json` | Workflow reporting stage |
| Run summary | `night-shift-runs.json`, `repositories.json` | Persistence store |

All timestamps must be real ISO-8601 UTC times written by the running application.

## 3. Directory Layout

```text
runs/final-six-hour-session/
├── README.md                      # this file
├── SUBMISSION_STATUS.md           # current status (PENDING — NOT YET QUALIFIED)
├── launch-six-hour-run.ps1        # launches the real daemon for >= 6 hours
├── verify-six-hour-run.mjs        # read-only evidence verifier (Node, no dependencies)
├── checkpoints/                   # daemon writes checkpoints here (empty until a run)
│   └── .gitkeep
└── reports/                       # daemon writes Morning Reports here (empty until a run)
    └── .gitkeep
```

After a genuine run completes, the directory will also contain `overnight-6h-<id>.jsonl`, `overnight-6h-<id>.daemon-state.json`, `wf-*.jsonl`, generated checkpoints/reports, and `night-shift-runs.json`.

## 4. Before Launching (Late-Submission Window)

Run these steps on the machine with Ollama (`qwen3:4b-instruct`), Tirion CLI, GitHub access, and a valid local `.env` (never commit `.env`). Keep the computer awake and powered for the full run.

```powershell
# 1. Prepare a clean disposable workspace (does NOT touch D:\NightShift V1)
$ws = Join-Path $env:TEMP "reponight-final-verify\workspace"
$repoDir = Join-Path $ws "mnp210__NightShift"
New-Item -ItemType Directory -Force $ws | Out-Null
if (-not (Test-Path (Join-Path $repoDir ".git"))) {
  git clone https://github.com/mnp210/NightShift.git $repoDir
}
git -C $repoDir checkout main
git -C $repoDir pull --ff-only
# clean ONLY this disposable clone if a prior test left changes
git -C $repoDir clean -fd
Set-Location $repoDir
npm.cmd ci

# 2. Return to the project root
Set-Location "D:\NightShift V1"

# 3. Optional environment check
npm.cmd run doctor
```

Open a dedicated terminal for the run. Do not close it and do not let the computer sleep.

## 5. Starting the Genuine Run

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\runs\final-six-hour-session\launch-six-hour-run.ps1
```

The script:

- Checks Node/npm, `.env`, a clean `main` workspace with `node_modules`, and that this evidence directory has no existing run logs.
- Sets `REPONIGHT_DATA_DIR` to this directory, `REPONIGHT_REPORTS_DIR` to `reports\`, and `REPONIGHT_WORKSPACE_DIR` to the disposable workspace root.
- Runs the real daemon: `npx tsx scripts/overnight-run.ts --repo mnp210/NightShift --hours 6 --interval-seconds 900 --max-fixes 1 --max-issue-attempts 2 --sonar-key mnp210_NightShift --daemon-id <id>`.
- Uses a fresh `overnight-6h-<timestamp>` daemon ID by default.
- Runs verification after the daemon exits and returns the verifier's exit code.

Optional parameters: `-DaemonId`, `-WorkspaceDir`, `-Hours` (must be at least 6), `-IntervalSeconds`, `-MaxFixes`, `-MaxIssueAttempts`, `-SkipDoctor`, `-SkipVerify`, `-PreflightOnly`.

The script **does not start the run automatically** and does not create fake evidence.

### Interruption and recovery safety

- Pressing `Ctrl+C` (or terminating the process) is handled by the daemon: it logs `daemon_signal`, saves daemon state, cancels the active run, writes `daemon_finished`, and exits. Checkpoints and state files remain on disk.
- Logs are append-only and files are never overwritten by the launch script.
- On a later start with the same daemon state, the engine can resume an interrupted workflow run from saved checkpoints (`findInterruptedRunIds` / `resumeRun`).
- **An interruption breaks the six-hour continuous window.** Do not edit logs to hide it. Preserve the incomplete attempt as-is and start a new attempt with a fresh daemon ID and clean evidence directory (archive the incomplete files elsewhere first if needed). Verification rejects restarts, multiple `daemon_started` events, and continuity gaps.

## 6. Verification Procedure

Run the read-only verifier:

```powershell
node .\runs\final-six-hour-session\verify-six-hour-run.mjs
```

Or with an explicit daemon ID and directory:

```powershell
node .\runs\final-six-hour-session\verify-six-hour-run.mjs --dir .\runs\final-six-hour-session --daemon-id overnight-6h-20261223
```

The verifier parses only the files on disk and never modifies them. It checks:

1. **Daemon lifecycle:** exactly one `daemon_started` as first event and one `daemon_finished` as last event; valid JSONL and monotonic ISO timestamps.
2. **Duration:** elapsed time between `daemon_started.time` and `daemon_finished.time` is at least `6 × 3600 = 21,600` seconds; daemon was configured for at least the required duration.
3. **Event continuity:** no gap between daemon events exceeds the configured wait window plus tolerance (`cycle_waiting.waitMs + 300 s`), and no other daemon or workflow gap exceeds 2,700 seconds. Waits and workflow logs must stay consistent.
4. **Genuine activity:** each recorded workflow run has a valid `wf-<runId>.jsonl` log inside the daemon cycle window, with real agent activity (`issues_fetched`, Tirion coding, testing, `run_completed`); at least one cycle completed the full workflow.
5. **Checkpoints:** completed cycles have `checkpoints/<runId>.checkpoint.json` with `phase: finished`, all 10 workflow nodes completed, and a `savedAt` time consistent with the workflow log.
6. **Daemon state and final report:** `<daemonId>.daemon-state.json` matches the start/end and cycle count, and `reports/<reportId>.md`/`.json` exist for completed cycles.

Exit code `0` and `RESULT: PASS` mean the evidence qualifies. Any missing or failed check returns `PENDING — NOT YET QUALIFIED` and exit code `1`.

You can check the existing genuine 12-minute run with the same read-only verifier for comparison:

```powershell
node .\runs\final-six-hour-session\verify-six-hour-run.mjs --dir .\runs\ten-minute-test --daemon-id overnight-10m-20261223
```

That check reports the structural evidence as valid but the duration as **FAIL** because 725.93 s is less than six hours.

## 7. After a Successful Run

1. Run the verifier and confirm `RESULT: PASS` with elapsed time ≥ 21,600 s.
2. Update `SUBMISSION_STATUS.md` with the real run ID, timestamps, duration, and verification output.
3. Review the new log files for local paths/secrets before publishing.
4. Commit and push only the genuine evidence files. Do not claim qualification before verification passes.
