# RepoNight — Startup & Demo Guide

## 1. Prerequisites

- **Node.js** `>= 22.18.0` and `npm`
- **Git CLI** installed and on `PATH`
- **Ollama** running on `http://127.0.0.1:11434` with **`qwen3:4b-instruct`** pulled (`ollama pull qwen3:4b-instruct`)
- **Tirion CLI** installed and on `PATH` (or set via `TIRION_CLI_PATH` in `.env`)
- **Local `.env`** created from `.env.example` (never commit `.env` or paste tokens into logs/chat)

## 2. Configuration (`.env` — Non-Secret Reference)

Key settings:
- `PORT=4000` (Backend Express API)
- `REPONIGHT_CORS_ORIGIN=http://localhost:5173` (Frontend Vite UI)
- `REPONIGHT_DATA_DIR=./runs` / `REPONIGHT_REPORTS_DIR=./reports`
- `REPONIGHT_WORKSPACE_DIR=./runs/workspace` (isolated clones only)
- `REPONIGHT_REPO_ALLOWLIST=mnp210/NightShift` (comma-separated allowed `owner/repo` values)
- `OMEGA_MODEL_PROVIDER=ollama`
- `OMEGA_MODEL_ID=qwen3:4b-instruct`
- `OLLAMA_BASE_URL=http://127.0.0.1:11434` (loopback only)
- `SONARQUBE_ORGANIZATION=mnp210` / `SONARQUBE_PROJECT_KEY=mnp210_NightShift`
- `SONARQUBE_FREE_TIER=true` / `SONARQUBE_PUBLIC_READ_ONLY=true`
- `GITHUB_TOKEN=` *(add locally for GitHub API access)*
- `SONARQUBE_TOKEN=` *(optional for authenticated SonarCloud/MCP access; separate from GitHub Actions secret `SONAR_TOKEN`)*

## 3. Starting RepoNight

### Option A — One-Click Launcher (Windows, Recommended)
Double-click or run:
```powershell
.\start.bat
```
`start.bat` checks Node/npm, bootstraps `.env` only if missing, installs deps if `node_modules` is absent, repairs stale `@reponight/*` NTFS junctions if the folder moved, builds workspace libs if missing, starts Ollama if not listening on `:11434`, launches API (`:4000`) + Web UI (`:5173`), waits for both to respond, and opens `http://localhost:5173`.

### Option B — Manual Start (Any OS)
```powershell
# 1. Start Ollama (in a separate terminal if not already running)
ollama serve

# 2. Verify environment & dependencies
npm.cmd run doctor

# 3. Start Backend API (:4000) and Frontend UI (:5173)
npm.cmd run dev
```

| Service | URL |
|---|---|
| Frontend Dashboard (RepoNight 3.0) | `http://localhost:5173` |
| Backend API Health Check | `http://localhost:4000/api/health` |
| Local Ollama Endpoint | `http://127.0.0.1:11434/api/version` |

## 4. Running a Safe Demonstration

1. **Open `http://localhost:5173`** → **01 Operations**. Confirm `API OK` and `WATCH IDLE` in the top command bar, and inspect the Warm Carbon & Signal Amber layout, connected 6-agent orchestration pipeline, metrics ledger, timeline, and separated `Current Host Runtime` vs `Historical Run Snapshot` health panel.
2. **Open `05 Settings`** → click **`Verify Live Status`** under *SonarQube Cloud Status*. Demonstrate the 5 honestly separated states (`Public Read Access`, `Authenticated Access`, `Project Accessibility`, `Analysis Capability`, `Quality-Gate Status`), read-only toolchain probes (`Omega`, `Git CLI`, `Tirion CLI`), and `Active Model ID: Not exposed by /api/health`.
3. **Open `02 Repositories`** → demonstrate search, filter (`All` / `Sonar linked` / `Unlinked`), and click **`Inspect`** on `mnp210/RepoNight-Validation` to load live GitHub issues and SonarQube findings.
4. **Open `04 Morning Reports`** → switch between historical runs (`wf-20261222112903-pupl58` vs `wf-20261223134925-0gko01`) to show honest `FAILED` vs `COMPLETED` verdicts, amber `NOT_CONFIGURED` gate badge, and expandable diagnostic stderr disclosures.
5. **Open `03 Control Center`** → select an allowlisted repository (`mnp210/NightShift`), configure bounded scope/limits, review the safety guardrails (`default branch protected`, `auto-merge disabled`, `isolated branches`), and explain that starting a live run invokes Omega + Tirion on an isolated `reponight/` branch.
6. **Refresh browser** → confirm all stored runs, reports, and checkpoints remain persisted.

### CLI Commands (Safe Read / Bounded Execution)
```powershell
# Environment preflight check
npm.cmd run doctor

# Full automated verification suite
npm.cmd test
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run build

# Single bounded CLI maintenance run
npm.cmd run run -- --repo mnp210/NightShift --sonar-key mnp210_NightShift

# Resume an interrupted run
npm.cmd run run -- --resume --run-id wf-<id>
```
*(Do **not** launch the 6-hour daemon `npm run run:overnight --hours 6` without explicit preparation and a disposable clone.)*

## 5. Stopping RepoNight Cleanly

- In the `start.bat` / `npm run dev` terminal, press **`Ctrl+C`** (terminates both API and Vite).
- If launched separately on Windows, confirm ports `4000` and `5173` are closed:
  ```powershell
  Get-NetTCPConnection -LocalPort 4000,5173 -State Listen -ErrorAction SilentlyContinue
  ```
- Stop Ollama only if you don't want it running in the background (`Stop-Process -Name ollama`).

## 6. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `OMEGA_STORE_KEY_MISMATCH` | Legacy store encrypted with another machine's key | Check `OMEGA_STORAGE_RECOVERY_REPORT.md`; never delete `<USER_HOME>\.omega\store.key` without backing up both keys and stores. |
| `Backend API unreachable` in UI | API server not listening on `:4000` | Run `npm.cmd run dev:api` or `.\start.bat` and verify `http://localhost:4000/api/health`. |
| `Ollama available: false` | `ollama serve` not running | Run `ollama serve` (or let `start.bat` launch it) and confirm `qwen3:4b-instruct` appears in `ollama list`. |
| `Repository '...' is not included in REPONIGHT_REPO_ALLOWLIST` (`403`) | Repo not allowlisted in `.env` | Add `owner/repo` to `REPONIGHT_REPO_ALLOWLIST` in `.env` and restart the API. |
| `SonarQube Auth: MISSING` while issues still load | `SONARQUBE_PUBLIC_READ_ONLY=true` with empty `SONARQUBE_TOKEN` | Add a fresh user token to `SONARQUBE_TOKEN=` in local `.env`; configure `SONAR_TOKEN` separately in GitHub Actions Secrets. |
| `ERR_MODULE_NOT_FOUND` for `@reponight/*` after moving folder | Stale NTFS workspace junctions | Run `.\start.bat` (auto-repairs junctions) or recreate `node_modules/@reponight/*` junctions pointing to the new folder. |
| Slow Tirion coding steps (1–3 min) | 4 GB VRAM GPU with partial CPU offload at `num_ctx=16384` | Expected on 4 GB GPUs; keep `TIRION_TIMEOUT_SECONDS=300` and `TIRION_MAX_ATTEMPTS=1` for bounded runs. |
