# RepoNight — SonarQube Targeted Fix Verification Report

**Branch:** `fix/reponight-completion` (base HEAD `1386513`; `main` untouched; zero pushes, merges, `.env` changes, or threshold weakenings; six-hour run **not** started)  
**Target SonarQube Project:** `mnp210_NightShift` (`https://sonarcloud.io`)  
**Feature-Branch Quality Gate Verification:** **BLOCKED** (SonarQube Cloud Free analyzes `main` only; `branchScoped: false`)

---

## Summary Matrix

| Finding | Rule | File | Local Fix & Tests | SonarCloud Branch Gate |
| --- | --- | --- | --- | --- |
| **A** (`AaKiOyrhbARcHDM4mS7u`) | `typescript:S2871` (`CRITICAL` `BUG`) | `packages/shared/src/repo-path.ts:211` | **VERIFIED** | **BLOCKED** (awaiting approved merge to `main`) |
| **B** (`AaKiOyr6bARcHDM4mS7w`) | `typescript:S1764` (`MAJOR` `BUG`) | `tests/e2e-validation.ts:156` | **VERIFIED** | **BLOCKED** (awaiting approved merge to `main`) |
| **C** (`AaKiOysHbARcHDM4mS7x`) | `githubactions:S7637` (`MAJOR` `VULNERABILITY`) | `.github/workflows/sonar.yml:23` | **VERIFIED** | **BLOCKED** (awaiting approved merge to `main`) |
| **D** (`AaKiOyr0bARcHDM4mS7v`) | `tssecurity:S5145` (`MINOR` `VULNERABILITY`) | `tests/evaluate-findings.ts:34` | **VERIFIED** | **BLOCKED** (awaiting approved merge to `main`) |

---

## Finding A — `typescript:S2871` (`packages/shared/src/repo-path.ts:211`)

- **Original rule:** `typescript:S2871` (`CRITICAL`, `BUG`, `AaKiOyrhbARcHDM4mS7u`)
- **Root cause:** `Array.from(allowed).sort()` omitted an explicit comparator function. Only 1 `.sort()` call existed in `packages/shared/src/repo-path.ts`.
- **Files changed:** `packages/shared/src/repo-path.ts`, `tests/shared.test.ts`
- **Actual correction:** Replaced with an explicit deterministic ordinal UTF-16 code-unit comparator (preserving exact existing runtime ordering across all locales without `localeCompare` collation drift):
  ```ts
  return Array.from(allowed).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  ```
- **Regression test:** `tests/shared.test.ts` — `"sorts companion test paths deterministically in UTF-16 code-unit order (typescript:S2871)"` covering lowercase, uppercase (`'A'` < `'_'`), mixed-case (`'B'` < `'a'`), duplicate elimination, and stable repeated-call ordering.
- **Test result:** **VERIFIED** (`tests/shared.test.ts` 9/9 passed).
- **Remaining verification limitation:** **BLOCKED** — SonarCloud Free cannot re-analyze feature branches; note that Sonar `S2871`'s message mentions `String.localeCompare`, so confirm post-merge on `main` that SonarCloud accepts the explicit ordinal comparator (or switch to `localeCompare` if specifically required by the rule analyzer).

---

## Finding B — `typescript:S1764` (`tests/e2e-validation.ts:156`)

- **Original rule:** `typescript:S1764` (`MAJOR`, `BUG`, `AaKiOyr6bARcHDM4mS7w`)
- **Root cause:** Operator precedence bug in `finished?.issuesDiscovered ?? 0 > 0`. Because `>` binds tighter than `??`, JavaScript parsed it as `finished?.issuesDiscovered ?? (0 > 0)`, evaluating the identical sub-expression `0 > 0` (`false`) and returning a number instead of a boolean when `issuesDiscovered` was defined.
- **Files changed:** `tests/e2e-validation.ts`, `tests/sonar-remediation-regressions.test.ts`
- **Actual correction:** Extracted pure helper `hasDiscoveredSonarQubeFindings(issuesDiscovered?: number): boolean { return (issuesDiscovered ?? 0) > 0; }`, wired line 156 to call it, and guarded `main()` behind a direct-entrypoint check so importing the helper in Vitest never executes `main()`.
- **Regression test:** `tests/sonar-remediation-regressions.test.ts` — tests `undefined` (`false`), `0` (`false`), `1` (`true`), and `23` (`true`).
- **Test result:** **VERIFIED** (`tests/sonar-remediation-regressions.test.ts` 6/6 passed).
- **Remaining verification limitation:** **BLOCKED** — awaiting approved merge to `main` and post-merge SonarCloud analysis.

---

## Finding C — `githubactions:S7637` (`.github/workflows/sonar.yml:23`)

- **Original rule:** `githubactions:S7637` (`MAJOR`, `VULNERABILITY`, `AaKiOysHbARcHDM4mS7x`)
- **Root cause:** `SonarSource/sonarqube-scan-action@v8` referenced a mutable major-version tag instead of an immutable full 40-character commit SHA.
- **Files changed:** `.github/workflows/sonar.yml`
- **Provenance verification:**
  - `git ls-remote https://github.com/SonarSource/sonarqube-scan-action.git refs/tags/v8*` resolved the latest `v8` release tag **`v8.5.1`** to `70bad232163b09d998ea0707ee80c0ec80798c16`.
  - GitHub API `GET /repos/SonarSource/sonarqube-scan-action/commits/70bad232163b09d998ea0707ee80c0ec80798c16` confirmed it is a valid commit object dated `2026-11-23T14:49:21Z` (*"Use binaries.sonarsource.com public key in addition to ubuntu and openpgp"*).
  - *(Note: `v9.0.0` exists as a newer major release published `2026-12-16T13:30:36Z`; stayed on the matching `v8` major line `v8.5.1` to avoid unrequested major-version churn.)*
- **Actual correction:**
  ```yaml
      - name: SonarQube Cloud Scan
        uses: SonarSource/sonarqube-scan-action@70bad232163b09d998ea0707ee80c0ec80798c16 # v8.5.1
  ```
- **Regression test:** **NOT TESTED** (GitHub Actions workflow execution requires pushing/running on GitHub, which was not performed per instructions). Static SHA provenance verified via `git ls-remote` + GitHub REST API.
- **Remaining verification limitation:** **BLOCKED** — requires human approval, push, and live workflow + SonarCloud `main` analysis. *(Also note: line 18 `actions/checkout@v6` was not flagged in the current SonarCloud issue list and was left unchanged to keep this remediation strictly scoped to the 4 identified findings.)*

---

## Finding D — `tssecurity:S5145` (`tests/evaluate-findings.ts:34`)

- **Original rule:** `tssecurity:S5145` (`MINOR`, `VULNERABILITY`, `AaKiOyr0bARcHDM4mS7v`)
- **Root cause:** Untrusted remote JSON property `data.total` was interpolated directly into `console.log(\`Total findings: ${data.total}\n\`)`, enabling log injection if a response contained newlines, terminal-control sequences, or unexpected objects.
- **Files changed:** `tests/evaluate-findings.ts`, `tests/sonar-remediation-regressions.test.ts`
- **Actual correction:** Added strict type/range validator `sanitizeTotalFindings(value: unknown): number | null` requiring `typeof value === "number" && Number.isSafeInteger(value) && value >= 0`, rejecting strings (including ANSI escapes/newlines), negative numbers, floats, `NaN`, `Infinity`, objects, arrays, `null`, and `undefined`. Logs `Total findings: ${totalFindings}\n` when valid or `Total findings: (invalid)\n` otherwise. Guarded `main()` behind a direct-entrypoint check so importing the helper in Vitest never executes `main()`.
- **Regression test:** `tests/sonar-remediation-regressions.test.ts` — validates `0`, `23`, injected newline strings, ANSI escape sequences, string digits, negative numbers, floats, `NaN`, `Infinity`, `undefined`, `null`, objects with custom `toString`, and arrays.
- **Test result:** **VERIFIED** (`tests/sonar-remediation-regressions.test.ts` 6/6 passed).
- **Remaining verification limitation:** **BLOCKED** — awaiting approved merge to `main` and post-merge SonarCloud analysis.

---

## Full Verification Suite Results (All Exit `0`)

| Check | Status | Details |
| --- | --- | --- |
| Focused tests (`tests/shared.test.ts`, `tests/sonar-remediation-regressions.test.ts`) | **VERIFIED** | **2/2 files, 15/15 tests passed** (`15.51s`) |
| Full suite (`npm.cmd test`, incl. `pretest` `build:libs`) | **VERIFIED** | **16/16 files, 111/111 tests passed** (`20.69s` Vitest; includes `policy-security` 18/18, `overnight-scheduler` 3/3, `workflow-recovery` 1/1) |
| Typecheck (`npm.cmd run typecheck`) | **VERIFIED** | Exit `0` (all 7 workspaces + root `tsc --noEmit`) |
| Lint (`npm.cmd run lint`) | **VERIFIED** | Exit `0` (`eslint .`, zero errors / zero warnings) |
| Production build (`npm.cmd run build`) | **VERIFIED** | Exit `0` (5 libs + `@reponight/api` + `@reponight/web` Vite bundle, `1.97s`) |
| SonarQube Cloud feature-branch gate | **BLOCKED** | Free tier analyzes `main` only (`branchScoped: false`). Do **not** claim the feature branch passed its quality gate. |
| Push / merge / GitHub Actions workflow run | **NOT TESTED** | Not performed per instructions. |
| Six-hour unattended execution | **NOT TESTED** | Not started per instructions. |

---

## Ready for Next Step (Human Approval Required)

When approved to publish:
1. Review `git diff` across the modified files on `fix/reponight-completion` (plus policy hardening from the prior step).
2. Commit and open a PR to `main` — never push directly to `main` without review.
3. After merge, allow `.github/workflows/sonar.yml` (now pinned to `v8.5.1` SHA `70bad232...`) or automatic analysis to run on `main`.
4. Verify via SonarCloud API that `new_reliability_rating === "1"`, `new_security_rating === "1"`, `new_maintainability_rating === "1"`, and overall gate status is `"OK"` (checking specifically whether SonarCloud accepts the ordinal comparator for `typescript:S2871`).
