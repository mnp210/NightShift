# RepoNight — Live End-to-End Smoke Test Report

**Branch:** `fix/reponight-completion` (original repository and `main` untouched; all 80 pre-existing status entries preserved)  
**Isolated Test Clone:** `%TEMP%\reponight-smoke-live\workspace\mnp210__NightShift` (commit `1386513`, `origin` remote removed so pushing to GitHub was physically impossible, isolated `node_modules` installed via `npm.cmd ci --prefer-offline`)  
**Command Used:** `npx.cmd tsx scripts/overnight-run.ts --repo mnp210/NightShift --hours 0.03 --interval-seconds 60 --max-fixes 1 --sonar-key mnp210_NightShift --daemon-id <id>`  
**Doctor Preflight:** `npm.cmd run doctor` exited `0` (`tirion 0.6.0.998+810b44006d6a`, Ollama `qwen3:4b-instruct`, `localLoopbackOnly: true`, `offlineForOllama: true`)

---

## Overall Status Matrix

| Check | Status | Details |
| --- | --- | --- |
| Preflight (`doctor`, branch, Ollama, Tirion) | **VERIFIED** | All checks passed on `fix/reponight-completion`. |
| Live SonarQube Cloud discovery | **VERIFIED** | Fetched **18** genuine open findings on `mnp210_NightShift` (`main`). |
| Deterministic Analyst risk selection | **VERIFIED** | Selected `1` low-risk (`sonar-AaKZloCN48RJgdbJtexn`), deferred `9` (`maxFixes=1`), skipped `8` by policy (vulnerabilities + `codejanitor/`). |
| Omega workflow & checkpoint persistence | **VERIFIED** | All 9 steps (`start` → `output`) executed and saved atomic checkpoints + timestamped JSONL logs. |
| Real Tirion CLI invocation through Omega | **VERIFIED** | Invoked `<USER_HOME>/AppData/Local/Programs/tirion/tirion.exe` with `expected_sha256` and `qwen3:4b-instruct` (`$0.00`). |
| Tirion `apply_patch` tool-call execution | **VERIFIED** | Runs 2 & 3 executed `apply_patch` on `packages/integrations/src/workspace.ts` (`1 call, 1 success, 0 errors, 0 denials`). |
| Honest rejection of empty/invalid edits | **VERIFIED** | Rejected `no_tool_calls` (Run 1) and no-op empty diffs (`validation_failed`, Runs 2 & 3). Never marked accepted. |
| Morning report metric accuracy | **VERIFIED** | `discovered=18, selected=1, deferred=9, policyRejected=8, attempted=1, accepted=0, rejected=1, fixed=0`. |
| Non-empty authorized source-code diff | **FAILED** | `qwen3:4b-instruct` emitted a no-op patch in Runs 2 & 3 (hallucinated *"already contains the correct code"* despite line 238 being `return Array.from(files).sort();`). |
| Repository tests inside smoke workflow | **NOT TESTED** | Correctly skipped by `testing` step because `coding` failed empty-diff validation. |
| SonarQube branch-scoped verification | **BLOCKED** | SonarQube Cloud Free returns main-branch baseline `OK` only (`branchScoped: false`, `passed: false`). |
| GitHub push / draft PR creation | **NOT TESTED** | Intentionally disabled (`origin` removed from smoke clone; no external GitHub writes performed). |

---

## Live Smoke Runs Summary

| Run | Omega Run ID | Tirion Session | Isolated Branch | Tool Calls | Exit | Validation Outcome | Duration |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 (`smoke-live-1`) | `wf-20261222225258-pavjka` | `sess_c4cd47aef5d909e1` | `reponight/night-shift/wf-20261222225258-pavjka` | `0` (printed valid JSON as text) | `0` | Rejected (`no_tool_calls`, empty diff) | 90.4s |
| 2 (`smoke-live-2`) | `wf-20261222225556-ojbjc4` | `sess_c616178bf75f7337` | `reponight/night-shift/wf-20261222225556-ojbjc4` | `1` call, `1` success, `0` errors | `0` | Rejected (`validation_failed`, empty diff — no-op patch) | 122.1s |
| 3 (`smoke-live-3`) | `wf-20261222225820-mfuzo6` | `sess_b43235e9c11dac9d` | `reponight/night-shift/wf-20261222225820-mfuzo6` | `1` call, `1` success, `0` errors | `0` | Rejected (`validation_failed`, empty diff — no-op patch) | 178.5s |

### Target Issue Selected (All 3 Runs)
- **Key:** `AaKZloCN48RJgdbJtexn` (`sonar-AaKZloCN48RJgdbJtexn`)
- **Rule:** `typescript:S2871` (`CRITICAL`, `BUG`)
- **File:** `packages/integrations/src/workspace.ts:238`
- **Actual Code:** `return Array.from(files).sort();`
- **Message:** *"Provide a compare function that depends on \"String.localeCompare\", to reliably sort elements alphabetically."*
- **Risk Classification:** `low` / `AUTO_FIX` (priority score ranked #1 ahead of `MAJOR` findings; `codejanitor/` findings blocked as `high` risk).

### Code Change Made During Smoke Testing
- **1-line prompt improvement** in [packages/integrations/src/tirion.ts](packages/integrations/src/tirion.ts):
  Added `IMPORTANT: Actually INVOKE the apply_patch tool call now — do NOT print a JSON code block in assistant text instead of calling the tool.`
  - Immediately resolved the Run 1 `no_tool_calls` failure: Runs 2 & 3 both invoked `apply_patch` directly with zero tool errors.

---

## Files Modified & Git Diff Summary

- **Smoke clone source files modified:** `none` (empty diff in all 3 runs; verified via `git status --short` and `git diff`).
- **Unrelated files modified:** `none`.

---

## Morning Report Locations

- Run 1: `%TEMP%\reponight-smoke-live\reports\wf-20261222225258-pavjka.md` (and `.json`)
- Run 2: `%TEMP%\reponight-smoke-live-2\reports\wf-20261222225556-ojbjc4.md` (and `.json`)
- Run 3: `%TEMP%\reponight-smoke-live-3\reports\wf-20261222225820-mfuzo6.md` (and `.json`)
- Logs: matching `.jsonl` files under each run's `runs\` directory.

---

## Root Cause & Remaining Blockers

1. **Local 4B model reasoning reliability (`FAILED` to produce non-empty diff on `workspace.ts:238`):**
   - RepoNight, Omega, SonarQube discovery, branch isolation, Tirion `0.6.0.998`, `expected_sha256`, and `apply_patch` tool execution all work end-to-end.
   - However, `qwen3:4b-instruct` (4B Q4_K_M, default `temperature=0.7` in Ollama) repeatedly applied a **no-op patch** on `workspace.ts:238` while claiming *"already contains the correct code"* — even though in Run 3 it literally printed the exact correct `localeCompare` line in its final text.
   - **Recommended next step (requires user choice before downloading/spending):** Test a stronger coding model (e.g., larger local coding model if hardware allows, or an explicitly approved hosted model) or set a low-temperature Ollama Modelfile/profile (`temperature = 0`) for `qwen3:4b-instruct`.
2. **Partial CPU offload on 4 GB VRAM:** At `num_ctx = 16384`, Tirion warns Ollama runs part of the model on CPU (~1.5–2.8 min per run).
3. **SonarQube Cloud Free (`BLOCKED` for branch verification):** Returns `main` baseline `OK` only (`branchScoped: false`, `passed: false`).
4. **GitHub push / draft PR (`NOT TESTED`):** Requires user authorization.
5. **Six-hour run:** Do not start until a model reliably produces non-empty verified fixes on real SonarQube findings.
