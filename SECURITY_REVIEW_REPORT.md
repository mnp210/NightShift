# RepoNight — Security Review Report

> **Date:** 2026-12-23  
> **Branch:** `fix/reponight-completion`  
> **Scope:** Static audit, API hardening, secret/path scan, dependency audit, Omega encryption verification, and risk-policy verification. No credentials or keys were printed or modified.

---

## 1. Summary Table

| Severity | Finding | Status | Location |
|---|---|---|---|
| **High** | `POST /api/schedules` did not enforce `REPONIGHT_REPO_ALLOWLIST` (unlike `POST /api/night-shifts/start`) | **FIXED** | `apps/api/src/app.ts` |
| **High** *(external dep)* | `zod <4.6.6` advisory `GHSA-mrhx-c7xc-m3w5` (memory exhaustion on oversized constrained collections; fix requires breaking upgrade to `zod@4.6.7`) | **OUTSTANDING (tracked)** | `node_modules/zod` |
| **Medium** | `PATCH /api/schedules/:id` overwrote `taskTypes` to `[]` on partial updates omitting `taskTypes` | **FIXED** | `apps/api/src/app.ts` |
| **Low** | Missing Express global JSON error handler & `x-powered-by` header exposed | **FIXED** | `apps/api/src/app.ts` |
| **Low** | `workspace.ts` `runProcess()` passes `process.env` when running target-repo `git`/test commands (whereas `TirionWorker` uses `inheritEnv: false`) | **OUTSTANDING (defense-in-depth)** | `packages/integrations/src/workspace.ts:32` |
| **Info** | `SONARQUBE_TOKEN` is currently empty in local `.env` (anonymous public read-only mode enabled); GitHub Actions `SONAR_TOKEN` secret must be managed separately | **EXTERNAL CONFIG** | `.env`, `.github/workflows/sonar.yml` |
| **Info** | `.github/workflows/sonar.yml` SHA-pinned to `SonarSource/sonarqube-scan-action@70bad232163b09d998ea0707ee80c0ec80798c16 # v8.5.1` | **VERIFIED** | `.github/workflows/sonar.yml:23` |

---

## 2. Security Control Verification

| Control Area | Result | Evidence |
|---|---|---|
| Hardcoded secrets in `packages/`, `apps/`, `scripts/` | **PASS (`0` hits)** | Pattern scan for `sqp_`, `squ_`, `sqa_`, `ghp_`, `github_pat_`, `sk-`, `AIza` returned `0` hits. |
| `.env` ignored & untracked | **PASS** | `.gitignore:11:.env`; `git ls-files .env` empty. |
| `.env.example` free of credentials | **PASS** | All token/key entries empty; defaults to local Ollama `qwen3:4b-instruct`. |
| Command / code injection primitives (`shell: true`, `eval`, `new Function`, `dangerouslySetInnerHTML`, `child_process.exec`) | **PASS (`0` hits)** | Source scan across `packages/` and `apps/` returned `0` hits. |
| Windows `.cmd`/`.bat` spawn handling | **PASS (bounded)** | `tirion.ts:491` and `workspace.ts:25` invoke `cmd.exe /d /s /c` only for `.cmd`/`.bat` shims (`npm.cmd`) with `shell: false` in `workspace.ts`. |
| Secret isolation from Tirion coding worker | **PASS** | `apps/api/src/app.ts` sets `tirionInheritEnv: false` and `buildTirionProviderEnv()` explicitly omits `GITHUB_TOKEN` and `SONARQUBE_TOKEN`. `TIRION_OFFLINE=1` enforced for local Ollama mode. |
| Loopback-only Ollama enforcement | **PASS** | `isLocalOllamaUrl()` rejects non-loopback `OLLAMA_BASE_URL` values (`tests/shared.test.ts`). |
| Path validation & repository isolation | **PASS** | `repo-path.ts` normalizes/validates paths and blocks traversal; branches restricted to `reponight/` prefix; direct `main`/`master` edits refused (`tests/repair-verification.test.ts`, `tests/policy-security.test.ts`). |
| Severity-hardened risk policy | **PASS** | `CRITICAL`/`BLOCKER`/`VULNERABILITY`/`SECURITY_HOTSPOT`/auth/crypto/CI paths always `high | SKIP`; `MAJOR` always `>= medium | HUMAN_REVIEW`; `18/18` tests in `tests/policy-security.test.ts`. |
| No auto-merge | **PASS** | `SAFETY_POLICY.autoMergeDisabled === true`; publisher creates **draft** PRs only when branch-scoped gate passes. |
| Error redaction | **PASS** | `redactErrorMessage()` scrubs known tokens across API routes, integration failures, and global error handler (`tests/api.test.ts`, `tests/sonarqube-auth-status.test.ts`). |
| Omega encrypted storage | **PASS** | Existing `<USER_HOME>\.omega\store.key` preserved untouched; fresh `runs/checkpoints/omega-workflow-runs.json` has both `.encrypted` sidecars; `plaintextHiddenOnDisk: true`. |
| Retry & timeout bounds | **PASS** | `TIRION_TIMEOUT_SECONDS` clamped `[10, 900]`; `TIRION_MAX_ATTEMPTS` clamped `[1, 2]`; `maxFixes` clamped `[1, 50]`; `maxDurationMinutes` clamped `[5, 480]`; `express.json({ limit: "1mb" })`. |
| SonarQube Free fail-closed protection | **PASS** | `main`-branch baseline (`branchScoped: false`) never certifies feature branches. |
| 5-state SonarQube status honesty | **PASS** | Public read-only access never implies authentication; missing `SONARQUBE_TOKEN` displays `MISSING`. |

---

## 3. Fixes Applied in This Pass (`apps/api/src/app.ts`)

1. **`POST /api/schedules` allowlist enforcement:** Added `isRepositoryAllowed(repo.fullName, config.repoAllowlist)` returning HTTP `403` when a connected repo is outside `REPONIGHT_REPO_ALLOWLIST`.
2. **`PATCH /api/schedules/:id` safe partial update:** Only updates `taskTypes` when explicitly provided (`parsedBody.data.taskTypes !== undefined`), preventing accidental wipe to `[]`.
3. **Hardening headers & global JSON error handler:** Added `app.disable("x-powered-by")` and a final Express error handler returning clean JSON (`400` on invalid JSON, `413` on payloads > 1 MB, secret-redacted `status`/`500` otherwise) without HTML stack traces.
4. **Regression tests added:** `tests/api-phase2.test.ts` covers `x-powered-by` removal, malformed JSON `400`, `POST /api/schedules` allowlist `403`, and `PATCH /api/schedules/:id` `taskTypes` preservation.

---

## 4. Outstanding Risks & Recommendations

1. **Upgrade `zod` v3 → v4 (breaking change):** Plan a dedicated PR to migrate `packages/shared` and `apps/api` to `zod >= 4.6.6` to resolve `GHSA-mrhx-c7xc-m3w5` (`npm audit --omit=dev --audit-level=high`). In the interim, `express.json({ limit: "1mb" })` caps payload size.
2. **Restrict env passed to target-repo test commands (`workspace.ts:32`):** Pass an explicit allowlist of OS/runtime env vars (stripping `GITHUB_TOKEN`, `SONARQUBE_TOKEN`, `OPENAI_API_KEY`, etc.) when executing untrusted repository `npm test` scripts.
3. **Configure replacement SonarQube tokens:** Place a fresh user token in local `.env` (`SONARQUBE_TOKEN=`) and configure `SONAR_TOKEN` in GitHub Actions repository Secrets. Keep previously shared tokens revoked.
4. **API authentication for remote hosting:** The local API assumes loopback single-operator use (`http://localhost:4000`, CORS restricted to `http://localhost:5173`). Add session/API-key auth before binding to any non-loopback network interface.
5. **Sanitize local Settings screenshot before public commit:** `docs/screenshots/v3.0/05-settings-1440x900.png` displays the host's `Tirion CLI` binary path returned by `/api/health`. Omit or redact it prior to publishing.
