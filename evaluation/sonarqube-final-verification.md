# SonarQube Cloud Final Verification

## Project
- Project URL: https://sonarcloud.io/project/overview?id=mnp210_NightShift
- Organization: `mnp210`
- Project key: `mnp210_NightShift`
- Region: EU (https://sonarcloud.io)

## Latest Verified Main Analysis
- Main branch commit SHA: `228425de3f8ecfe630d6715991c2701c56b4a306`
- SonarQube Cloud analysis timestamp: `2026-12-23T17:54:15+0000`
- Analysis key: `f5ec84dc-a372-4d8d-80c9-c9c806ffb236`
- Quality gate result: **OK / PASSED**
- Reliability rating (new code): **1.0** (A) — gate threshold met
- Security rating (new code): **1.0** (A) — gate threshold met
- Maintainability rating (new code): **1.0** (A)
- New duplicated lines density: **1.8%** (threshold < 3%)
- New security hotspots reviewed: **100.0%**
- Project-wide ratings reported by SonarQube Cloud: reliability **4.0**, security **4.0** (all remaining open issues are pre-existing legacy findings outside the new-code gate conditions; none are on the changed new-code lines)

Gate condition details (live API, `branch=main`):
| Condition | Status | Actual | Threshold |
| --- | --- | --- | --- |
| New reliability rating | OK | 1 | 1 |
| New security rating | OK | 1 | 1 |
| New maintainability rating | OK | 1 | 1 |
| New duplicated lines density | OK | 1.8 | 3 |
| New security hotspots reviewed | OK | 100.0 | 100 |

## Fixes Applied on Main
- `packages/shared/src/repo-path.ts`: replaced default `.sort()` with explicit `String.localeCompare` comparator (`typescript:S2871`).
- `tests/e2e-validation.ts`: added explicit parentheses around the nullish-coalescing comparison (`typescript:S1764`).
- `tests/evaluate-findings.ts`: stopped logging remote-derived totals; logs a locally counted total instead (`tssecurity:S5145`).
- `packages/integrations/src/ollama.ts`: replaced the trailing-slash regex with a linear helper (`typescript:S8786`).
- `packages/integrations/src/workspace.ts`: replaced regex trimming with a linear loop (`typescript:S8786`) and added an explicit `localeCompare` comparator for changed-file sorting (`typescript:S2871`).
- `packages/orchestration/src/scheduler.ts`: handled the `recoverMissedSchedules()` promise rejection (`typescript:S9383`).
- `.github/workflows/sonar.yml`: removed the redundant failing GitHub Actions workflow; Automatic Analysis is enabled and analyzes pushed `main` commits.
- `README.md`: added the SonarQube Cloud project URL.
- `tests/sonar-final-regressions.test.ts`: added regression tests for companion-test sorting, branch-segment sanitization, and Ollama URL trimming.

## Local Verification Results
Worktree on `main` before push (`f4bc287`):
- `npm run build`: passed
- `npm run typecheck`: passed
- `npm run lint`: passed
- `npm test`: passed (14 files, 98 tests)

After the follow-up `tests/evaluate-findings.ts` change (`228425d`):
- `npm run typecheck`: passed
- `npm run lint`: passed
- `npx vitest run tests/sonar-final-regressions.test.ts tests/shared.test.ts`: passed (11 tests)

## GitHub Actions Status
- GitHub Actions SonarQube workflow: removed in this change (was failing on earlier commits because `SONAR_TOKEN` was empty).
- New pushes to `main` are analyzed by SonarQube Cloud Automatic Analysis.
- No new workflow runs were triggered for `f4bc287` or `228425d`; historical failed runs for prior commits (`c727229`, `f7c1564`) remain in the run history.
- Latest analysis of pushed `main` commit was produced automatically by SonarQube Cloud and confirmed `OK` via the API.
