# Six-Hour Run Submission Status

**Current status: PENDING — NOT YET QUALIFIED**

> **WARNING:** No qualifying six-hour run has been recorded yet. This directory contains preparation files only. There are no run logs, daemon records, checkpoints, reports, or success evidence here. Do not claim the six-hour requirement is satisfied until a real unattended run completes and the verification script returns `PASS`.

## Requirement

- **Required duration:** 6 consecutive hours (21,600 seconds) between the recorded start and end of one uninterrupted, genuine unattended run.
- **Required evidence:**
  - Timestamped JSONL events (daemon log `overnight-6h-<id>.jsonl` and per-cycle `wf-*.jsonl` logs)
  - Daemon state (`overnight-6h-<id>.daemon-state.json`)
  - Checkpoints (`checkpoints/<runId>.checkpoint.json` and state snapshots)
  - Final / Morning Reports (`reports/<runId>.md` and `.json`)
- **Integrity rules:** No fabricated, backfilled, simulated, or reconstructed events or timestamps. No heartbeat-only evidence.

## Current Evidence

| Field | Value |
| --- | --- |
| Run ID | Not recorded — pending genuine run |
| Start timestamp (UTC) | Not recorded |
| End timestamp (UTC) | Not recorded |
| Elapsed duration | `0 s` recorded; required `21,600 s` |
| Daemon state | Missing — daemon has not been started for this session |
| Checkpoints | None |
| Final report | None |
| Verification result | **PENDING — NOT YET QUALIFIED** |
| Required action | Start the genuine run with `launch-six-hour-run.ps1`, wait at least 6 continuous hours, then run `verify-six-hour-run.mjs` |

## How Qualification Is Determined

`verify-six-hour-run.mjs` reads the original files in this directory without modifying them. It returns `PASS` only when all checks pass:

1. One uninterrupted daemon session (`daemon_started` first, `daemon_finished` last, no restarts).
2. Elapsed time from recorded start to end is at least 21,600 seconds.
3. Events are timestamped, ordered, continuous, and show real workflow/agent activity.
4. Daemon state, checkpoints, workflow logs, and final reports exist and agree with the recorded lifecycle.

Until then, the status remains **PENDING — NOT YET QUALIFIED**.
