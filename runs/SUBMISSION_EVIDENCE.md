# RepoNight — Unattended Run Evidence Audit

**Repository:** `mnp210/NightShift`  
**Audit date:** 2026-12-23  
**Six-hour requirement:** **NOT MET (FAIL)** — the longest genuine run is **12 min 5.930 s**, not 6 hours.  
**Data integrity:** Original logs and timestamps were not modified. No events were added or reconstructed.

## 1. Longest genuine unattended execution

- **Run / daemon ID:** `overnight-10m-20261223`
- **Repository:** `mnp210/NightShift` (base commit `0330f92971382c4615b58439d65fbe0f689a9322`)
- **Daemon branch:** `reponight/daemon/overnight-10m-20261223`
- **Start:** `2026-12-23T11:43:55.282Z` (`daemon_started`)
- **End:** `2026-12-23T11:56:01.212Z` (`daemon_finished`)
- **Actual duration:** **725.930 s = 12 min 5.930 s = 0.2016 h**
- **Configured duration:** 10 minutes (`hours: 0.1666667`) with a 60 s interval between cycles.
- **Shortfall against 6 hours (21,600 s):** 5 h 47 min 54.070 s.

This is the longest timestamp span across `D:\NightShift`, `D:\NightShift V1`, and the Git history of `mnp210/NightShift`.

**Longest single workflow run:** `wf-20261222120921-x0ku18`, `2026-12-22T12:09:21.405Z` → `2026-12-22T12:19:33.451Z` = **612.046 s = 10 min 12.046 s** (0.1700 h). It is committed on `main` at [`runs/wf-20261222120921-x0ku18.jsonl`](wf-20261222120921-x0ku18.jsonl).

## 2. Activity in the longest run

The daemon run completed **2 real workflow cycles**. Each cycle ran all agents and stages:

`input → start → scout → analyze → coding → testing → quality → publish → report → output`

All 10 nodes completed (`superstep: 9`, `phase: finished`) in both cycles. Agents recorded in the logs: `orchestrator`, `start`, `scout`, `analyst`/`analyze`, `coding`, `testing`, `quality`, `publisher`/`publish`, `reporter`/`report`.

| Cycle | Workflow run ID | Start (UTC) | End (UTC) | Duration | Result |
| --- | --- | --- | --- | --- | --- |
| 1 | `wf-20261223114355-n7scui` | 2026-12-23T11:43:55.284Z | 2026-12-23T11:49:27.793Z | 332.50 s (5 m 32.5 s) | completed |
| 2 | `wf-20261223115027-u6d8da` | 2026-12-23T11:50:27.813Z | 2026-12-23T11:56:01.194Z | 333.37 s (5 m 33.4 s) | completed |

Between cycles, the daemon logged `cycle_waiting` from `11:49:27.806Z` until `cycle_started` at `11:50:27.810Z`.

**Genuine work performed (from JSONL events and Morning Reports):**

- **Scout/analyst:** fetched and classified **23 real SonarQube Cloud findings** for `mnp210/NightShift`; applied policy skips for high-risk and protected `codejanitor/` items.
- **Coding (Tirion CLI + local Ollama `qwen3:4b-instruct`):**
  - Cycle 1: `tirion_started` `11:43:56.905Z` → `tirion_finished` `11:47:02.213Z`; session `sess_9dbbd43dae20074c`, exit 0; edited `packages/shared/src/repo-path.ts` for `sonar-AaKiOyrhbARcHDM4mS7u` (`typescript:S2871`).
  - Cycle 2: `tirion_started` `11:50:29.187Z` → `tirion_finished` `11:53:29.531Z`; session `sess_2ac729854a0c441b`, exit 0; edited `packages/integrations/src/workspace.ts` and carried the cycle-1 change to `packages/shared/src/repo-path.ts` for `sonar-AaKZloCN48RJgdbJtexn` (`typescript:S2871`).
- **Testing:** `npm test`, `npm run typecheck`, `npm run lint`, and `npm run build` all passed in both cycles (`testsPassed: 4`, `testsFailed: 0`).
- **Quality/publish:** quality gate checked and correctly blocked publication because the SonarQube Cloud Free main gate was `ERROR` and branch-scoped verification was unavailable. No pull requests were created.
- **Reporting:** a Morning Report was written for each cycle.

This was **not** a scheduler heartbeat or idle process: the logs show continuous timestamped events, real LLM/Tirion coding attempts, workspace diffs, test execution, and reports.

## 3. Checkpoint and recovery evidence

- Each cycle saved **8 checkpoints** (`checkpoint_saved`) for `start`, `scout`, `analyze`, `coding`, `testing`, `quality`, `publish`, and `report`.
- Final Omega checkpoint files: `phase: finished`, `superstep: 9`, `completedNodeIds` includes all 10 nodes, `savedAt`:
  - Cycle 1: `2026-12-23T11:49:27.760Z`
  - Cycle 2: `2026-12-23T11:56:01.160Z`
- Full state snapshots record `completedSteps` for all 10 nodes and `restarts: 0`.
- **Recovery:** no crash or resume occurred in this run. Morning Reports list `Restarts / recoveries: 0`, `Failed operations: None`, and `Recovered operations: None`. Cycle 2 did reuse the daemon branch and skipped the issue already attempted in cycle 1 (`reusingBranch: true`).

## 4. Six-hour requirement status: FAIL

| Check | Result |
| --- | --- |
| Recorded start-to-end span ≥ 6 continuous hours | **NO** — longest is 12 min 5.930 s |
| Genuine agent/workflow activity (not only heartbeat) | **YES** for the 12-minute daemon run |
| Timestamped events throughout execution | **YES** — 9 daemon events and 29 events per workflow cycle |
| Evidence from hackathon dates | **YES** — 2026-12-22 and 2026-12-23 |
| Six-hour run present in Git history or remote branches | **NO** |
| Fabricated or backfilled timestamps | **None found** |

- `runs/final-six-hour-session/` exists but contains only empty `checkpoints/` and `reports/` directories. It has no execution logs.
- Repository reports explicitly say the six-hour run was not started: `docs/SIX_HOUR_RUN_PRECHECK.md` (“READY FOR REVIEW (NOT STARTED)”), `README.md` (“Six-hour unattended execution | NOT TESTED | Not launched yet”), and `FINAL_PROJECT_READINESS_REPORT.md` (“6-hour unattended daemon: NOT EXECUTED”).
- All run logs in both local workspaces were audited. `D:\NightShift\runs` contains the same 9 committed workflow logs as the `main` branch; its longest run is `wf-20261222120921-x0ku18` at 10 min 12.046 s. The longest daemon span in either workspace is the 12 min 5.930 s run documented above.

## 5. Original evidence files

All files are original and were not edited for this submission.

**Longest unattended execution (`overnight-10m-20261223`):**
- [Daemon JSONL log](ten-minute-test/overnight-10m-20261223.jsonl) — 9 lifecycle events (`daemon_started` → `daemon_finished`)
- [Daemon state](ten-minute-test/overnight-10m-20261223.daemon-state.json) — `startedAt`, `updatedAt`, `cyclesCompleted: 2`, issue attempts
- [Cycle 1 JSONL](ten-minute-test/wf-20261223114355-n7scui.jsonl) — 29 events
- [Cycle 2 JSONL](ten-minute-test/wf-20261223115027-u6d8da.jsonl) — 29 events
- [Cycle 1 checkpoint](ten-minute-test/checkpoints/wf-20261223114355-n7scui.checkpoint.json)
- [Cycle 2 checkpoint](ten-minute-test/checkpoints/wf-20261223115027-u6d8da.checkpoint.json)
- [Cycle 1 full state snapshot](ten-minute-test/checkpoints/wf-20261223114355-n7scui.state.json)
- [Cycle 2 full state snapshot](ten-minute-test/checkpoints/wf-20261223115027-u6d8da.state.json)
- [Cycle 1 Morning Report](ten-minute-test/reports/wf-20261223114355-n7scui.md)
- [Cycle 2 Morning Report](ten-minute-test/reports/wf-20261223115027-u6d8da.md)
- [Run summary JSON](ten-minute-test/night-shift-runs.json)

**Longest committed single workflow run:**
- [wf-20261222120921-x0ku18.jsonl](wf-20261222120921-x0ku18.jsonl) — 10 min 12.046 s, committed on `main`

**How to verify:** parse each JSONL line as JSON and compare the first and last `time` (or `timestamp`) values; checkpoint `savedAt` values match the cycle end times above. The daemon log spans `2026-12-23T11:43:55.282Z` to `2026-12-23T11:56:01.212Z` (725.930 s).
