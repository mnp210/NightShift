# RepoNight — Omega Workflow Storage Recovery Report

> **Security notice:** No encryption keys, key contents, key hashes, or credentials were printed, logged, regenerated, replaced, or exposed. Encryption remained **enabled** throughout, and `<USER_HOME>\.omega\store.key` was **never** modified.

---

## 1. Outcome Summary

**Status: RECOVERED & VERIFIED (Option B — user-approved)**

The legacy encrypted Omega workflow store from Dec 21–22, 2026 (encrypted with an unrecoverable key from an earlier machine/profile) was safely backed up, SHA-256 verified, and **archived** without deletion. A fresh encrypted `omega-workflow-runs.json` store was initialized using the **existing** host key (`<USER_HOME>\.omega\store.key`) and passed all startup, workflow creation, checkpoint persistence, restart/re-read, interrupted recovery, and historical preservation checks.

---

## 2. Root Cause

- `@future-agi/omega-core` (`store-encryption.js:25–26, 226–228`) loads the store key from `process.env.OMEGA_STORE_KEY`, else `<$OMEGA_HOME or ~/.omega>/store.key`.
- `packages/shared/src/config.ts` does not declare, load, or override `OMEGA_STORE_KEY` or `OMEGA_HOME`.
- Neither `process.env.OMEGA_STORE_KEY`, `.env`, nor `process.env.OMEGA_HOME` is set on this host.
- All Dec 21–22 legacy files in `runs/checkpoints/` carried timestamp `2026-12-22 21:18:30 UTC` — **21 minutes before** the current host key `<USER_HOME>\.omega\store.key` (`2026-12-22T21:39:09.0244223Z`) was created.
- No alternate `store.key` or `.omega` directory exists on this host.

---

## 3. Actions Executed (Option B)

1. **Stopped all API/Omega/Node processes accessing the store:**
   - Stopped API listener PID `9644` (port `4000`) and related RepoNight watcher processes (`3012`, `12488`, `51412`, `56324`).
   - Verified `PORT_4000_STILL_LISTENING=False`.
2. **Verified pre-recovery backup (`runs/checkpoints/backup-pre-recovery-20261223/`) via SHA-256 before moving anything** — all 3 matched originals exactly.
3. **Confirmed archive destination (`runs/checkpoints/legacy-pre-20261222/`) did not exist** (never overwrote any existing archive).
4. **Moved only the 3 legacy encrypted files** from `runs/checkpoints/` into `runs/checkpoints/legacy-pre-20261222/`:
   - `omega-workflow-runs.json`
   - `omega-workflow-runs.json.encrypted`
   - `omega-workflow-runs.json.checkpoints.jsonl.encrypted`
5. **Confirmed all 3 legacy files are absent from active `runs/checkpoints/`** and preserved all other files untouched.
6. **Initialized a fresh encrypted store** (`runs/checkpoints/omega-workflow-runs.json`) using the **existing** `<USER_HOME>\.omega\store.key` by running a harmless 2-step no-op Omega workflow (`reponight-recovery-verify`: `input -> step1 -> step2 -> output`). No repository, GitHub, SonarQube, Tirion, or Ollama calls were made.
7. **Confirmed encryption sidecars and ciphertext protection:**
   - `omega-workflow-runs.json` (`25,265` B)
   - `omega-workflow-runs.json.encrypted` (`138` B)
   - `omega-workflow-runs.json.checkpoints.jsonl.encrypted` (`138` B)
   - Plaintext marker string inside `step1` output is **absent** on disk (`plaintextHiddenOnDisk: true`).

---

## 4. SHA-256 Integrity Verification

*(Hashes are for encrypted store files only — `<USER_HOME>\.omega\store.key` was never hashed or read.)*

| File | Size (B) | SHA-256 | Backup Match | Archive Match |
|---|---:|---|:---:|:---:|
| `omega-workflow-runs.json` | `645,213` | `E3F2486A4E78B81E894B8727D1667D671DC2B56C5A3799C8CA56CC3ADC64A941` | **PASS** | **PASS** |
| `omega-workflow-runs.json.encrypted` | `138` | `E8E61838C9121D6FDAC4BB2D257154C06A778FDA911A27DAB145B6B7C0E8CBC2` | **PASS** | **PASS** |
| `omega-workflow-runs.json.checkpoints.jsonl.encrypted` | `138` | `E8E61838C9121D6FDAC4BB2D257154C06A778FDA911A27DAB145B6B7C0E8CBC2` | **PASS** | **PASS** |

---

## 5. Verification Results

| # | Check | Status | Evidence |
|---|---|---|---|
| 1 | Legacy files archived & hashes match | **VERIFIED** | 3/3 files in `legacy-pre-20261222/` match original & backup SHA-256. |
| 2 | Existing encryption key untouched | **VERIFIED** | `<USER_HOME>\.omega\store.key` metadata unchanged (`45` B, created & modified `2026-12-22T21:39:09.0244223Z`). |
| 3 | Harmless workflow creation (no repo changes) | **VERIFIED** | `reponight-recovery-verify` succeeded (`workflow_run_0cba1340-0ad1-4deb-9069-bb9d1e466227`, `status: "succeeded"`). |
| 4 | Encryption active on fresh store | **VERIFIED** | Both `.encrypted` sidecars created (`138` B each); `plaintextHiddenOnDisk: true`. |
| 5 | Checkpoint persistence & readability | **VERIFIED** | `5` checkpoints read from `r.run.checkpoints`: `after_superstep` 0 (`[input]`), 1 (`[input, step1]`), 2 (`[input, step1, step2]`), 3 (`[input, step1, step2, output]`), `finished` 3. |
| 6 | API start, health, stop, restart & re-read | **VERIFIED** | Cycle 1 (`START_1`) and Cycle 2 (`RESTART_2`) both started cleanly, returned `status: "ok"`, `omegaLoaded: true`, `runsVisible: 11`, and both pre-restart & post-restart reads returned `activeCount: 1`, `status: "succeeded"`. Port `4000` cleanly stopped afterward (`PORT_4000_CLEAN=True`). |
| 7 | Interrupted workflow recovery | **VERIFIED** | `npx.cmd vitest run tests/workflow-recovery.test.ts` — **`1 passed (1)` in `10.23s`** (forced process termination + resume without repeating completed steps). |
| 8 | Ten-minute test store still readable | **VERIFIED** | `runs/ten-minute-test/checkpoints/omega-workflow-runs.json` opened cleanly (`tenMinuteTestRuns: 2`). |
| 9 | Plaintext historical snapshots & reports intact | **VERIFIED** | `11/11` `wf-*.state.json` snapshots parsed OK; `11` `reports/wf-*.json` files intact; `runs/night-shift-runs.json` unchanged (`57,182` B, SHA-256 `6DB37E68040AE3C36579A16036DAC7EEA7D01889DB4999C27F42A5ADD8D79A4E`). |

---

## 6. Final Storage Paths

| Purpose | Path |
|---|---|
| Active encrypted Omega store (current key) | `runs/checkpoints/omega-workflow-runs.json` (+ `.encrypted` & `.checkpoints.jsonl.encrypted`) |
| Legacy encrypted store archive (preserved) | `runs/checkpoints/legacy-pre-20261222/` (3 files) |
| Pre-recovery safety backup (preserved) | `runs/checkpoints/backup-pre-recovery-20261223/` (3 files) |
| Readable historical state snapshots (preserved) | `runs/checkpoints/wf-*.state.json` (11 files) & `wf-*.checkpoint.json` (9 files) |
| Historical run registry (preserved unchanged) | `runs/night-shift-runs.json` |
| Historical audit reports (preserved unchanged) | `reports/wf-*.json` (11 files) |
| Ten-minute test encrypted store (readable) | `runs/ten-minute-test/checkpoints/omega-workflow-runs.json` (2 runs) |
| Encryption key file (untouched) | `<USER_HOME>\.omega\store.key` |

*(Note: No real maintenance cycle, GitHub mutation, `main` change, push, 10-minute run, or 6-hour daemon was executed. One harmless verification run record `workflow_run_0cba1340-0ad1-4deb-9069-bb9d1e466227` resides in the fresh encrypted store.)*
