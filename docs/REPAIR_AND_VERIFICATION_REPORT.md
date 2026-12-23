# RepoNight — Repair and Verification Report

**Active Branch:** `fix/reponight-completion` (created from `main` at `1386513`; all pre-existing uncommitted teammate changes preserved; `main` was not modified and nothing was pushed or merged).

**Security Notice:** `.env` exists locally and contains teammate-machine paths (`<USER_HOME>/AppData/Local/Programs/tirion/tirion.exe`, `<TIRION_HOME>`) plus credential keys (`GITHUB_TOKEN`, `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET`, `SONARQUBE_TOKEN`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_API_KEY`). No secret values were read or printed. Because `.env` appears to have been copied across environments, **rotate all distributed credentials**.

---

## 1. Problems Fixed

- **P1 — Tirion context window, tool restrictions, and patch validation (`VERIFIED` in mocked/fixture tests; live binary `BLOCKED`):**
  - Denied `grep` and `glob` in addition to `shell`, `repo_map`, `callee_trace`, `caller_trace`, `definition_search`, `reference_search`, `delegate`, and `explore`.
  - Reduced default context excerpt radius (`20` lines), excerpt cap (`4,000` chars), and added a hard prompt cap (`7,500` chars) with bounded stdout/stderr buffering (`512,000` chars).
  - Removed inline line-number prefixes from file excerpts so small models can copy `apply_patch` `search` text verbatim.
  - Documented exact allowed `apply_patch` fields (`path`, `search`, `replace`, `start_line`) and native JSON array format in the prompt.
  - Updated `parseTirionResultJson` and `validateTirionCodingOutcome` to reject malformed non-JSON output (`malformed_output`), zero tool calls (`no_tool_calls`), and all-failed tool calls (`all_tool_calls_failed`), while extracting context-window warnings and tool error summaries from `stderr` for bounded retry feedback.
  - Wired `validateTirionCodingOutcome` directly into the Omega `coding` step against actual Git changed files so exit code `0` or prose claims can never pass without a valid authorized diff.
- **P2 — Reporting metrics (`VERIFIED`):**
  - Separated counts in `MorningReport` and `renderMorningReportMarkdown`: `issuesDiscoveredCount`, `issuesSelectedCount` (low-risk within `maxFixes`), `issuesDeferredCount` (capped by `maxFixes` / single-active-task), `issuesSkippedByPolicyCount` (high/medium risk), `changesAttempted`, `issuesAccepted` (verified fixes only), `issuesRejected` (failed/blocked attempts), and `issuesFixedCount`.
  - Low-risk classification is no longer counted as an accepted or fixed issue.
  - Updated `runAnalystAgent`, `buildMorningReport`, `workflow-definition.ts`, and `workflow-engine.ts` (`ensureReportOnFailure`) to pass `selectedTasks` and track deferral accurately.
- **P3 — Verification & SonarQube scoping (`VERIFIED` locally; live branch-scoped SonarCloud `BLOCKED`):**
  - Updated `getChangedFiles` to include staged changes (`git diff --cached --name-only`) in addition to unstaged, untracked, and committed-since-base files.
  - Fixed `runQualityAgent` so a main-branch baseline quality gate on SonarQube Cloud Free (`branchScoped: false`) **never** returns `passed: true` as proof that a feature branch passed.
- **P4 — GitHub isolated branch & draft PR workflow (`VERIFIED` via mocked tests; live GitHub push/PR `NOT TESTED`):**
  - Fixed `prepareIsolatedBranch` to reject both `main`/`master` and any branch without the `reponight/` prefix (previously a redundant nested `if` bypassed prefix enforcement).
  - Verified `commitChangesOnFixBranch`, `pushFixBranch` (refuses `main`/`master`), and `GitHubPrClient.ensureDraftPr` (`draft: true`, never auto-merges) with mocked REST tests.
- **Environment fix — Workspace package links (`VERIFIED`):**
  - Replaced 7 stale directory copies under `node_modules/@reponight/*` with proper NTFS junctions pointing to `packages/*` and `apps/*` so rebuilds propagate immediately to TypeScript and Vitest.

---

## 2. Important Files Changed

- `packages/integrations/src/tirion.ts`
- `packages/integrations/src/workspace.ts`
- `packages/shared/src/types.ts`
- `packages/agents/src/agents.ts`
- `packages/orchestration/src/workflow-definition.ts`
- `packages/orchestration/src/workflow-engine.ts`
- `tests/tirion-worker.test.ts`
- `tests/ollama-integration.test.ts`
- `tests/fixtures/recovery-worker.ts`
- `tests/repair-verification.test.ts` (new)

---

## 3. Tests Executed and Results

| Check | Result | Details |
| --- | --- | --- |
| Full test suite (`npm.cmd test`) | **VERIFIED** | 14 test files passed, 99 tests passed (`vitest run`, 17.20s). |
| Focused P2/P3/P4 tests (`tests/repair-verification.test.ts`) | **VERIFIED** | 2/2 passed after narrowing fix (1.51s). |
| Workspace + root typecheck (`npm.cmd run typecheck` + `npx.cmd tsc -p tsconfig.json --noEmit`) | **VERIFIED** | All 7 workspaces passed; root `tsc` exited `0` after fixing `postedBody` narrowing in `tests/repair-verification.test.ts`. |
| Lint (`npm.cmd run lint` + scoped `eslint`) | **VERIFIED** | Exited `0` with no errors. |
| Production build (`npm.cmd run build`) | **VERIFIED** | All 5 libs + `@reponight/api` + `@reponight/web` Vite bundle built cleanly (2.13s). |

---

## 4. Actual Tirion Execution Outcome

- **Mocked/fixture Tirion worker & outcome validation:** **VERIFIED** — `tests/tirion-worker.test.ts` (8/8 passed) verified denied tools (`grep`, `glob`, `shell`, etc.), prompt cap, verbatim unnumbered excerpts, malformed JSON rejection, all-failed tool call rejection, stderr diagnostics extraction, and real file modification validation on a disposable fixture.
- **Live Tirion CLI execution (`tirion.exe`):** **BLOCKED** — `<USER_HOME>/AppData/Local/Programs/tirion/tirion.exe` does not exist on this host, `tirion` is not in `PATH` or installed under local user directories, and `TIRION_HOME` (`<TIRION_HOME>`) does not exist.
- **Local Ollama model mismatch:** **BLOCKED** — Ollama is installed with `qwen3:4b-instruct` and `qwen2.5vl:3b`, whereas `.env` configures `OMEGA_MODEL_ID=qwen3.5:2b-q4_K_M`.

---

## 5. Omega Recovery Outcome

- **Controlled crash recovery (`tests/workflow-recovery.test.ts`):** **VERIFIED** — Spawned real worker process, forcefully killed it (`taskkill /F /T`) mid-`coding`, confirmed persisted snapshot had `completedSteps: ["start", "scout", "analyze"]` and `currentStep: "coding"`, restarted in a new process, resumed to `completed`, confirmed zero repeated completed steps (`sonar.fetchFindings`, `github.listOpenIssues`, `sonar.getQualityGateStatus`, `pr.ensureDraftPr` each ran once), verified timestamped JSONL logs and JSON/Markdown morning reports, and produced a committed modification to `src/calc.ts` on an isolated branch.
- **Note:** Omega printed non-fatal warning `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT`; RepoNight's own idempotent `completedSteps` + atomic `.state.json` snapshot prevented duplicate execution.

---

## 6. SonarQube Verification Outcome

- **Read-only MCP/REST client & fail-closed scoping (`tests/sonarqube-integration.test.ts`, `tests/ollama-integration.test.ts`):** **VERIFIED** — Main-branch baseline gate on SonarQube Cloud Free (`branchScoped: false`) now returns `passed: false` and never certifies an unanalyzed feature branch.
- **Live branch-scoped SonarCloud analysis on feature branches:** **BLOCKED** — `.env` has `SONARQUBE_FREE_TIER=true` and `SONARQUBE_PUBLIC_READ_ONLY=true`; SonarQube Cloud Free does not analyze feature branches.

---

## 7. GitHub Integration Outcome

- **Isolated branch guard, commit on fix branch, refusal to push `main`, and mocked draft PR creation (`tests/repair-verification.test.ts`, `tests/github-integration.test.ts`):** **VERIFIED**.
- **Live GitHub push / draft PR creation:** **NOT TESTED** — No external GitHub write operations were performed (awaiting user authorization).

---

## 8. Remaining Blockers

1. **Missing `tirion.exe` binary on this host** — Install Tirion locally and update `TIRION_CLI_PATH` and `TIRION_HOME` in `.env`.
2. **Ollama model mismatch** — Either pull `qwen3.5:2b-q4_K_M` or update `OMEGA_MODEL_ID` to an installed model (e.g., `qwen3:4b-instruct`), and configure Ollama `num_ctx` in Tirion's profile to keep the model on GPU.
3. **SonarQube Cloud Free branch limitation** — Branch-scoped SonarQube verification requires a SonarQube plan supporting branch/PR analysis (or a local SonarQube instance); until then, feature branches fail closed for SonarQube gating and rely on local tests/typecheck/lint/build plus human review.
4. **Credential rotation** — Rotate all secrets in `.env` that were shared across machines.
5. **External GitHub write authorization** — Needed before testing live branch pushes and draft PR creation.
6. **Six-hour unattended execution:** **NOT TESTED** — Cannot be claimed complete until actually executed for 6 hours with `tirion.exe` installed.

---

## 9. Six-Hour Execution Instructions

Once `tirion.exe` is installed, Ollama is running with the configured model, and credentials are rotated:

1. Verify environment without exposing secrets:
   ```powershell
   npm.cmd run doctor
   ```
2. Run a single smoke cycle on an allowlisted repository first:
   ```powershell
   npx.cmd tsx scripts/overnight-run.ts --repo <owner/name> --hours 0.25 --interval-seconds 60 --max-fixes 1
   ```
3. Launch the real 6-hour unattended run:
   ```powershell
   npx.cmd tsx scripts/overnight-run.ts --repo <owner/name> --hours 6 --interval-seconds 900 --max-fixes 1 --daemon-id overnight-6h
   ```
4. Monitor timestamped logs in `runs/overnight-6h.jsonl`, atomic checkpoints in `runs/checkpoints/`, and accurate morning reports in `reports/`.
5. Do not claim 6-hour completion until the process runs the full 6 hours and produces verified logs/reports.
