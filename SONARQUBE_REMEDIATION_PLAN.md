# RepoNight — SonarQube Main Quality Gate Remediation Plan

**Project:** `mnp210_NightShift` (`https://sonarcloud.io`)  
**Analyzed Branch:** `main` only (`isMain: true`, `branchScoped: false` on SonarQube Cloud Free)  
**Latest Analysis Revision:** `c72722948d98b64b8b6b8318fe5a9f5284a36087` (`2026-12-23T09:32:03+0000`, key `e9023b90-2214-4e74-97a8-1eb9cee31cb0`)  
**New-Code Period:** `previous_version` starting `2026-12-21T17:11:20+0000` (revision `bbdad578a6ae5ea57f61c5413f5eb3475997cce8`)  
**Local Working Branch:** `fix/reponight-completion` (HEAD `1386513`; `main` untouched; zero pushes, merges, or threshold weakenings; six-hour run **not** started)

---

## 1. Exact Failed Quality-Gate Conditions

Source: `GET https://sonarcloud.io/api/qualitygates/project_status?projectKey=mnp210_NightShift&branch=main` and `api/measures/component`.

| Metric | Status | Comparator | Required | Actual | New-Code Measure | Overall Measure |
| --- | --- | --- | --- | --- | --- | --- |
| **`new_reliability_rating`** | **`ERROR`** | `GT` | `1` (A) | **`4` (D)** | `new_bugs = 2` | `bugs = 5` |
| **`new_security_rating`** | **`ERROR`** | `GT` | `1` (A) | **`3` (C)** | `new_vulnerabilities = 2` | `vulnerabilities = 8` |
| `new_maintainability_rating` | `OK` | `GT` | `1` (A) | `1` (A) | `new_code_smells = 1` | `code_smells = 10` |
| `new_duplicated_lines_density` | `OK` | `GT` | `3%` | `1.8%` (`1.7825%`) | — | — |
| `new_security_hotspots_reviewed` | `OK` | `LT` | `100%` | `100.0%` | — | — |

---

## 2. Exact Mapping: Contributing Findings (New Code vs. Overall Code)

Although `api/issues/search?inNewCodePeriod=true` returned all `23` open issues on this project, **`api/measures/component` proves only `5` issues belong to the new-code period** (`new_bugs = 2`, `new_vulnerabilities = 2`, `new_code_smells = 1`) — precisely the **`5` issues created on `2026-12-23T09:27:52+0000`** (after the `2026-12-21T17:11:20+0000` `previous_version` baseline):

| Gate Condition | Issue Key | Rule | Severity | Type | File & Line | Creation Date | Drives Failure? |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **`new_reliability_rating` (`4` / D)** | **`AaKiOyrhbARcHDM4mS7u`** | `typescript:S2871` | **`CRITICAL`** | **`BUG`** | `packages/shared/src/repo-path.ts:211` | `2026-12-23T09:27:52Z` | **YES — primary (`CRITICAL` bug → Rating `4` / D)** |
| **`new_reliability_rating` (`4` / D)** | **`AaKiOyr6bARcHDM4mS7w`** | `typescript:S1764` | **`MAJOR`** | **`BUG`** | `tests/e2e-validation.ts:156` | `2026-12-23T09:27:52Z` | **YES — secondary (`MAJOR` bug → Rating `3` / C even after #1 is fixed)** |
| **`new_security_rating` (`3` / C)** | **`AaKiOysHbARcHDM4mS7x`** | `githubactions:S7637` | **`MAJOR`** | **`VULNERABILITY`** | `.github/workflows/sonar.yml:23` | `2026-12-23T09:27:52Z` | **YES — primary (`MAJOR` vuln → Rating `3` / C)** |
| **`new_security_rating` (`3` / C)** | **`AaKiOyr0bARcHDM4mS7v`** | `tssecurity:S5145` | **`MINOR`** | **`VULNERABILITY`** | `tests/evaluate-findings.ts:34` | `2026-12-23T09:27:52Z` | **YES — secondary (`MINOR` vuln → Rating `2` / B even after #3 is fixed)** |
| `new_maintainability_rating` (`1` / A, `OK`) | `AaKiOyq6bARcHDM4mS7t` | `typescript:S8786` | `MAJOR` | `CODE_SMELL` | `packages/integrations/src/ollama.ts:32` | `2026-12-23T09:27:52Z` | No (maintainability rating remains `1` / A) |

### Overall-Code Findings (Created `2026-12-21T13:48:05+0000`, Do **NOT** Cause Current New-Code Gate Failure)

The remaining **`18`** open findings predate the `2026-12-21T17:11:20+0000` baseline (`3` overall-only bugs, `6` overall-only vulnerabilities, `9` overall-only code smells):

- **Overall bugs (`3`):** `AaKZloCN48RJgdbJtexn` (`CRITICAL`, `typescript:S2871`, `packages/integrations/src/workspace.ts`), `AaKZloC748RJgdbJtex1` (`CRITICAL`, `typescript:S2871`, `codejanitor/src/integrations/github/index.ts`), `AaKZloA448RJgdbJtexk` (`MAJOR`, `typescript:S9383`, `packages/orchestration/src/scheduler.ts`).
- **Overall vulnerabilities (`6`):** `AaKZloCT48RJgdbJtexo`/`p`/`q`/`r` (`CRITICAL`, `typescript:S5443`, `packages/integrations/src/tirion.ts`), `AaKZloCT48RJgdbJtexs` (`MINOR`, `typescript:S4036`, `packages/integrations/src/tirion.ts`), `AaKZloCN48RJgdbJtexl` (`MINOR`, `typescript:S4036`, `packages/integrations/src/workspace.ts`).
- **Overall code smells (`9`):** `AaKZloCb48RJgdbJtext` (`App.tsx`), `AaKZloCg48RJgdbJtexu`/`v`/`w` (`ControlCenterSection.tsx`), `AaKZloCr48RJgdbJtexx`/`y`/`z` (`RepositoriesSection.tsx`), `AaKZloC748RJgdbJtex0` (`codejanitor/src/integrations/github/index.ts`), `AaKZloCN48RJgdbJtexm` (`packages/integrations/src/workspace.ts`).

> **Key conclusion:** Fixing **only** the `4` new-code bugs/vulnerabilities (`repo-path.ts:211`, `tests/e2e-validation.ts:156`, `.github/workflows/sonar.yml:23`, `tests/evaluate-findings.ts:34`) is the **smallest safe set** required to move `new_reliability_rating` from `4`→`1` and `new_security_rating` from `3`→`1` on the next `main` analysis (assuming no new issues are introduced). Notice the two `apps/web` UI files (`ControlCenterSection.tsx`, `RepositoriesSection.tsx`) and `App.tsx` were already fixed on `fix/reponight-completion` in the RepoNight 2.0 redesign.

---

## 3. P2 Audit: Severity-Risk Mismatches & Implemented Policy Fixes

### Root Cause Found in `packages/agents/src/policy.ts`
- `evaluateIssuePolicy()` previously **ignored `issue.severity`** when assigning `risk` and `decision`, using it only to boost `priorityScore` (`CRITICAL` got `+3` points — actively prioritizing `CRITICAL` bugs **first** for unattended editing!).
- `SECURITY_RULES` omitted `githubactions:s7637`, `tssecurity:s5145`, `typescript:s5443`, `typescript:s4036`, and did not match the `tssecurity:*` rule prefix.
- Consequently, during the 10-minute run, **all `13` `low | AUTO_FIX` findings were `CRITICAL` (`2`) or `MAJOR` (`11`)**.

### Fixes Implemented (`packages/agents/src/policy.ts`)
1. **`CRITICAL` and `BLOCKER`:** Always `risk: "high"`, `decision: "SKIP"`, `automated: false` (requires human approval; never bypassed by benign rule or file path).
2. **Vulnerabilities & security rules (`type === VULNERABILITY | SECURITY_HOTSPOT`, expanded `SECURITY_RULES`, and `tssecurity:*` prefix):** Always `risk: "high"`, `decision: "SKIP"`, `automated: false`.
3. **Authentication, authorization, and cryptographic code:** Expanded `HIGH_RISK_KEYWORDS` with `authn`, `authz`, `hmac`, `bcrypt`, `argon2`, `scrypt`, `pbkdf2` (alongside existing `auth`, `authentication`, `authorization`, `oauth`, `jwt`, `crypto`, `cipher`, `encrypt`, `decrypt`, `hash`, `tls`, `ssl`, `certificate`, `permission`, `rbac`, `acl`). Always `high | SKIP`.
4. **`MAJOR`:** Always at least `risk: "medium"`, `decision: "HUMAN_REVIEW"`, `automated: false` (never `low` / `AUTO_FIX`).
5. **`MINOR` (and `INFO`):** Retains normal rule/path-based classification (eligible for `low | AUTO_FIX` only with an authorized source file, no security/high/medium triggers, and available local tests).

### Verified Before vs. After Risk Distribution (All 23 Live Findings)

| Bucket | Before Fix | After Fix |
| --- | --- | --- |
| `high \| SKIP` (`automated: false`) | `10` | **`12`** *(all `7` `CRITICAL`, all `8` `VULNERABILITY`, and `2` protected `codejanitor/` paths)* |
| `medium \| HUMAN_REVIEW` (`automated: false`) | `0` | **`11`** *(all remaining `MAJOR` `BUG`/`CODE_SMELL` findings)* |
| `low \| AUTO_FIX` (`automated: true`) | `13` *(2 `CRITICAL` + 11 `MAJOR`!)* | **`0`** *(zero `CRITICAL`/`MAJOR`/`VULNERABILITY` bypasses)* |

---

## 4. P3 Targeted Remediation Plan (Smallest Safe Set — Not Auto-Applied)

| Priority | Finding & File | Root Cause | Recommended Minimal Fix | Risk | Can Tirion Safely Fix? |
| --- | --- | --- | --- | --- | --- |
| **1** | **`AaKiOyrhbARcHDM4mS7u`** (`CRITICAL` `BUG`, `typescript:S2871`) — `packages/shared/src/repo-path.ts:211` | `Array.from(allowed).sort()` omits a comparator function. | Replace with `Array.from(allowed).sort((a, b) => a.localeCompare(b))` to satisfy `typescript:S2871` literally *(note: `localeCompare` is locale-sensitive vs UTF-16 code-unit order `(a, b) => (a < b ? -1 : a > b ? 1 : 0)`; confirm preference with maintainer — Sonar `S2871` explicitly asks for `localeCompare`)*. | High (policy override — human approval) | **Yes, with human review** (already demonstrated cleanly in 10-min Cycle 1 `sess_9dbbd43dae20074c`, all 4 local checks passed). |
| **2** | **`AaKiOyr6bARcHDM4mS7w`** (`MAJOR` `BUG`, `typescript:S1764`) — `tests/e2e-validation.ts:156` | Operator precedence bug: `finished?.issuesDiscovered ?? 0 > 0` parses as `finished?.issuesDiscovered ?? (0 > 0)` (`0 > 0` is identical sub-expression bug). | Parenthesize: `(finished?.issuesDiscovered ?? 0) > 0`. | Medium (`MAJOR`) | **Yes, with human review** (1-line localized fix; excluded from unattended run by new `MAJOR` policy). |
| **3** | **`AaKiOysHbARcHDM4mS7x`** (`MAJOR` `VULNERABILITY`, `githubactions:S7637`) — `.github/workflows/sonar.yml:23` *(and verify line 18 `actions/checkout@v6`)* | Uses mutable major version tag `SonarSource/sonarqube-scan-action@v8` instead of a pinned full 40-char commit SHA. | Look up the verified release commit SHA for `SonarSource/sonarqube-scan-action@v8` (and `actions/checkout@v6`) via GitHub releases / `git ls-remote`, then pin as `<action>@<40-char-sha> # v8`. **Never invent a SHA.** | High (CI workflow + `VULNERABILITY`) | **NO** — `.github/workflows/` and `VULNERABILITY` findings are strictly forbidden for unattended editing. Human edit required. |
| **4** | **`AaKiOyr0bARcHDM4mS7v`** (`MINOR` `VULNERABILITY`, `tssecurity:S5145`) — `tests/evaluate-findings.ts:34` | Logs untrusted remote JSON field `data.total` directly (`console.log(\`Total findings: ${data.total}\n\`)`), triggering log-injection rule `S5145`. | Coerce/validate as integer before logging: `const total = Number.isFinite(Number(data.total)) ? Math.trunc(Number(data.total)) : 0; console.log(\`Total findings: ${total}\n\`);`. | High (`VULNERABILITY` / `tssecurity:S5145`) | **NO** — `VULNERABILITY` requires human security review. |
| **5 *(optional, not blocking gate)*** | `AaKiOyq6bARcHDM4mS7t` (`MAJOR` `CODE_SMELL`, `typescript:S8786`) — `packages/integrations/src/ollama.ts:32` | `baseUrl.replace(/\/+$/, "")` triggers regex backtracking rule `S8786`. | Replace with a linear loop trimming trailing `/` characters (no regex backtracking). | Medium (`MAJOR`) | **Yes, with human review** (does not block current gate since `new_maintainability_rating = 1`). |

> **Do NOT fix by exclusion:** Never add `packages/shared/src/repo-path.ts`, `tests/`, or `.github/workflows/` to `sonar.exclusions` just to hide findings, and never weaken SonarCloud quality gate thresholds.

---

## 5. Regression Tests & Verification Results

- **Added / updated tests:**
  - `tests/policy-security.test.ts` — updated `S6853` (`MAJOR`) expectation to `medium | HUMAN_REVIEW`, and added comprehensive regression test covering: `CRITICAL` benign rule → `high | SKIP`, `BLOCKER` benign rule → `high | SKIP`, `MINOR` `VULNERABILITY` (`tssecurity:S5145`) → `high | SKIP`, `githubactions:S7637` without `VULNERABILITY` type → `high | SKIP`, `MINOR` crypto keyword (`hmac`) → `high | SKIP`, `MAJOR` benign `CODE_SMELL` (`S1481`) → `medium | HUMAN_REVIEW`, `MINOR` isolated `CODE_SMELL` (`S1481`) → `low | AUTO_FIX`, plus `runAnalystAgent` asserting `activeTask === null` when only `CRITICAL`/`MAJOR`/`codejanitor` findings exist.
  - `tests/overnight-scheduler.test.ts` — updated dummy scheduler fixtures (`S-1`, `S-2`) from `CRITICAL`/`MAJOR` to `MINOR` so the 3-cycle branch-reuse test exercises genuinely authorized `MINOR` fixes.
  - `tests/repair-verification.test.ts` — updated dummy bucket fixture `sonar-low-1` from `MAJOR` to `MINOR`.
- **Executed verification commands (all exit `0`):**
  - `npm.cmd test`: **PASS** — **15/15 test files, 104/104 tests passed** (`21.75s` Vitest duration; `policy-security.test.ts` `18/18`, `overnight-scheduler.test.ts` `3/3`, `repair-verification.test.ts` `3/3`, `workflow-recovery.test.ts` `1/1`). *(Note: 2 non-fatal `[OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT]` warnings expected.)*
  - `npm.cmd run typecheck`: **PASS** (all 7 workspaces + root `tsc --noEmit`).
  - `npm.cmd run lint`: **PASS** (`eslint .`, zero errors / zero warnings).
  - `npm.cmd run build`: **PASS** (5 libs + `@reponight/api` + `@reponight/web` Vite bundle `2.20s`).
- **Live simulation against all 23 SonarCloud findings:** `{"high | SKIP":12,"medium | HUMAN_REVIEW":11}`, **`AUTO_FIX COUNT: 0`**.

---

## 6. Remaining Subscription Limitations

- **SonarQube Cloud Free tier:** Analyzes **`main` only** (`branchScoped: false`). Feature branches and pull requests cannot receive branch-scoped quality gate verdicts remotely.
- **Implication for RepoNight:** RepoNight continues to fail closed (`sonarVerified: false`, `passed: false`, no auto-publish) on feature branches until a SonarQube plan supporting branch/PR analysis (or a self-hosted SonarQube instance with branch analysis) is configured.
- **Implication for `new_*` metrics:** Under `previous_version`, `api/issues/search?inNewCodePeriod=true` can list older open issues alongside new ones; always cross-check `api/measures/component` (`new_bugs`, `new_vulnerabilities`, `new_code_smells`) and `creationDate` against `periods[0].date`.

---

## 7. Safe Release & Re-Analysis Procedure (Requires Explicit Human Approval)

1. **Create/use a clean feature branch** (never commit directly to `main`).
2. **Apply the 4 minimal remediation edits** from Section 4 manually or via reviewed commits (pinning the real 40-character SHA for `SonarSource/sonarqube-scan-action@v8` in `.github/workflows/sonar.yml` after checking GitHub directly).
3. **Optionally apply** the 1-line `ollama.ts:32` regex cleanup and inspect whether the `workspace.ts` / `repo-path.ts` comparator uses `localeCompare` (satisfies Sonar `S2871` literally) vs ordinal sorting.
4. **Run full local verification before merge:** `npm.cmd test`, `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run build`.
5. **Review `git diff` and open a PR** for human approval; verify zero secrets, zero unintended edits, and preserved `codejanitor/` attribution.
6. **Merge to `main` only after explicit approval.**
7. **Trigger/wait for SonarQube Cloud `main` analysis** (`.github/workflows/sonar.yml` or automatic analysis).
8. **Verify post-merge gate directly via SonarCloud API:**
   - `new_reliability_rating === "1"` (`new_bugs === 0`)
   - `new_security_rating === "1"` (`new_vulnerabilities === 0`)
   - `new_maintainability_rating === "1"`
   - Overall quality gate `status === "OK"` on the new analysis revision and timestamp.
9. **Only after `main` gate is `OK` and branch-analysis constraints are accepted**, decide separately whether to authorize any future six-hour run.
