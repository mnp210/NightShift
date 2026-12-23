# RepoNight — Demo Features Implementation Report

**Scope:** Configurable 5–10 minute run duration + AI model provider settings (Local Ollama / OpenAI-compatible Cloud API), wired to the real code path.
**Date:** 2026-12-23
**Project:** `<REPO_ROOT>`

---

## 1. Run-duration implementation

| Item | Value / Behavior |
| --- | --- |
| Default | 8 minutes |
| Minimum / Maximum (Settings + API) | 5 / 10 minutes |
| Persistence | `runs/runtime-settings.json` (non-secret, atomic write) |
| API validation | `PUT /api/settings` returns 400 for `<5` or `>10`; `POST /api/night-shifts/start` returns 400 for out-of-range values |
| Settings UI | `Settings → Execution`: presets 5m–10m, number input (min 5, max 10), default 8 |
| Start display | Control Center duration input shows configured minutes; start feedback shows “with a N-minute deadline” |
| Live timer | Control Center telemetry shows `Elapsed / Remaining` (1 s tick) from persisted `startedAt` / `deadlineAt` |
| Actual runtime | `DurableWorkflowEngine` stores `deadlineAt = startedAt + maxDurationMinutes × 60 s` and arms a hard-deadline `AbortController` timer per run |
| Deadline behavior | At deadline: logs `deadline_reached`, aborts the in-flight step and child Tirion process (`taskkill /F /T` on Windows), stops scheduling new work, saves atomic state + checkpoint, and marks the run `timed_out` with message containing the configured minutes |
| Graceful stop | `POST /api/night-shifts/:id/stop` marks `stopped`, saves checkpoint, aborts |
| Completed work preserved | Per-step checkpoints + full state snapshot are written before/after each step; history stays in `runs/` and reports |
| Daemon (`scripts/overnight-run.ts`) | Default duration now comes from persisted Settings (8 min). Supports `--minutes 5–10`. At the deadline the daemon stops creating cycles, cancels the active run, and saves daemon state. `--hours n` is still accepted only when passed explicitly for future long runs — never a silent default |
| Scheduler defaults | `ScheduleService` and `WorkflowEngine.createRun` default to 8 minutes (no 60-minute or 6-hour default) |
| CLI runner | `scripts/night-shift-runner.ts` uses Settings duration by default; `--minutes` accepts 5–480 for future longer runs |
| `.env` / `.env.example` | `NIGHT_SHIFT_MAX_DURATION_MINUTES=8` |

Accelerated fixture test (`deadlineMsOverride: 80`) verifies: hard deadline fires, status becomes `timed_out`, message names the `8m` deadline, and `runs/checkpoints/<runId>.state.json` exists.

---

## 2. Provider settings implementation

### Backend
- `RuntimeSettingsStore` (`packages/persistence/src/runtime-settings-store.ts`) persists only non-secret fields:
  `runDurationMinutes`, `aiProviderMode`, `ollamaBaseUrl`, `ollamaModel`, `cloudProviderPreset`, `cloudProviderName`, `cloudBaseUrl`, `cloudModelId`.
- Endpoints:
  - `GET /api/settings`
  - `PUT /api/settings` (Zod validation; URL/preset checks; cloud key stored in session memory only)
  - `DELETE /api/settings/cloud-key`
  - `GET /api/settings/ollama/models?baseUrl=...`
  - `POST /api/settings/test-provider`
- Response includes `cloudApiKeyConfigured`, `cloudApiKeySource`, `cloudCredentialStorage: "session_memory"`, `effectiveProvider`, `effectiveModel`, and `lastTestResult`.
- Saving provider settings clears `lastTestResult`; a provider is never marked “connected” just because a key was saved.
- Truthful states: `connected`, `disconnected`, `invalid_api_key`, `model_unavailable`, `unsupported_format`, `connection_error`.
- API binds to `127.0.0.1` (`apps/api/src/index.ts`); Vite proxy and `start.bat` health checks use `127.0.0.1:4000`.

### UI (`Settings` page)
- **Current status strip:** Active Provider, Active Model, Connection State, Run Duration.
- **Execution:** 5–10 minute selector/default 8.
- **AI Model:**
  - Mode toggle: `Local Model — Ollama` / `Cloud API — OpenAI-Compatible`.
  - Ollama: editable base URL (loopback enforced), Fetch Models from `/api/tags`, installed-model dropdown (or text input), Test Connection, model availability/status.
  - Cloud: preset dropdown, provider name, API base URL, model ID, masked API key field with Show/Hide, Clear Key, Test Connection, Save Configuration.
  - Security note discloses session-memory credential storage.

---

## 3. Supported cloud API formats

Preset provider IDs match **real built-in Tirion provider profiles** (verified with `tirion providers list/show` on the installed binary):

| Preset | Tirion profile | Base URL | Supported |
| --- | --- | --- | --- |
| OpenAI | `openai` | `https://api.openai.com/v1` | Yes (real Tirion profile) |
| OpenRouter | `openrouter` | `https://openrouter.ai/api/v1` | Yes (real Tirion profile) |
| Groq | `groq` | `https://api.groq.com/openai/v1` | Yes (real Tirion profile) |
| DeepSeek | `deepseek` | `https://api.deepseek.com/v1` | Yes (real Tirion profile) |
| Mistral | `mistral` | `https://api.mistral.ai/v1` | Yes (real Tirion profile) |
| Together | `together` | `https://api.together.xyz/v1` | Yes (real Tirion profile) |
| Custom OpenAI-compatible | `openai_compatible` + `base_url` | user-provided | Yes, config-level (requires a tool-calling capable model) |

Test Connection checks `GET <baseUrl>/models` with Bearer auth and classifies auth/format/model errors honestly. Provider execution requires the selected model to support tool calling; only tool-capable models should be used.

---

## 4. Local Ollama verification

Verified live against Ollama at `http://127.0.0.1:11434`:

- `GET /api/settings/ollama/models` → `available: true`, 4 installed models: `nomic-embed-text:latest`, `qwen2.5-coder:3b`, `qwen3.5:2b-q4_K_M`, `qwen3:4b`.
- `POST /api/settings/test-provider` with installed `qwen3:4b` → `state: "connected"`.
- Non-loopback Ollama URLs are refused (existing test).
- Default model remains `qwen3:4b-instruct` per requirement. **It is not currently installed on this machine**, so the UI truthfully shows “model not installed” until the user selects an installed model (e.g. `qwen3:4b`) or pulls it manually with `ollama pull qwen3:4b-instruct`. RepoNight never downloads models.

---

## 5. Secure credential storage method

- **Method used:** session-only backend process memory (`RuntimeSettingsStore.sessionCloudApiKey`).
- Not written to disk, not returned to the frontend, not logged, not included in error responses; error messages are redacted with the submitted key.
- `.env` remains git-ignored; `runs/tirion-home/` (generated Tirion config) is git-ignored.
- **Disclosed limitation:** Windows OS credential store (Credential Manager) integration was not implemented in the available time. Cloud API keys are cleared when the API process restarts, and the UI/API disclose this (`cloudCredentialStorage: "session_memory"`).
- The Omega encryption key and Omega storage are untouched.
- Generated Tirion config stores only the **environment variable name** (`REPONIGHT_LLM_API_KEY`), never the key value.

---

## 6. Actual worker-provider routing verification

**Root cause found:** Tirion does not automatically use exported API key environment variables. It requires an explicit provider profile with an authentication binding (and `base_url` for custom endpoints). The previous env-only approach would not have routed cloud providers.

**Fix implemented:**
- `buildRuntimeTirionProviderEnv` / `materializeRuntimeTirionEnv` (`packages/shared/src/config.ts`) generate a managed `user-settings.toml` under `runs/tirion-home/<profile>/config/` and set `TIRION_HOME` in the worker environment.
- Generated profile includes:
  - Ollama: `[provider_profiles.ollama]` with `source = "none"`, configured base URL + `/api`, `num_ctx = 16384`, model profile with `temperature = 0`, `roles.build = reponight`.
  - Built-in cloud presets: `[provider_profiles.<preset>]` with `authentication = { primary = { source = "environment", name = "REPONIGHT_LLM_API_KEY" } }`.
  - Custom endpoint/edited base URL: `[provider_profiles.openai_compatible]` with `base_url` and the same env binding.
- The API and CLI/daemon resolve provider settings dynamically at run start (`getDynamicRuntimeConfig`), so a saved Settings change reaches the coding worker without restart. `TirionWorker` receives the env with `inheritEnv: false`; GitHub/SonarQube tokens are never passed.
- Invalid provider configs fail the run explicitly instead of leaving it running.

**Verified with the real installed Tirion binary (`0.5.0.983+a793bae22837`):**
- Generated Ollama config: `tirion config validate --strict` → `config OK`; `tirion providers show ollama` → status `+ ok`, base URL `http://127.0.0.1:11434/api`.
- Generated OpenRouter config (fake test key, no real cloud call): `config validate --strict` → `config OK`; `providers show openrouter` → status `+ ok`, env `REPONIGHT_LLM_API_KEY`.
- Generated custom endpoint config: `config validate --strict` → only the expected custom-URL warning; `providers show openai_compatible` → status `+ ok`, env `REPONIGHT_LLM_API_KEY`, base URL as configured.
- No secret string appears in any generated file.

**Honest status:** Local Ollama path is fully configured and previously verified end-to-end with Tirion (real patching runs recorded in existing run logs). **Cloud coding execution is NOT declared ready:** no real cloud API key was available, so no real cloud model/tool-calling run was executed. The provider profile wiring is validated with real Tirion at config level; Test Connection was verified with mocks and against an unreachable local endpoint (key redacted). A real end-to-end cloud coding run is still required before claiming cloud execution readiness.

---

## 7. Test results

| Check | Result |
| --- | --- |
| `npm test` | **PASS** — 18 test files, 127/127 tests (includes 9 tests in `tests/demo-settings-and-deadline.test.ts`) |
| `npm run build` | **PASS** (all libs + API + Vite web build) |
| `npm run typecheck` | **PASS** |
| `npm run lint` | **PASS** |
| Settings persistence | Verified by test and live: PUT 10 → 200, PUT 8 → 200, disk file stores 8; reload preserves non-secret fields, session key lost on reload |
| Invalid API-key handling / redaction | Verified: mocked 401 → `invalid_api_key`, API response/disk never contain submitted key; live bad endpoint → `connection_error`, key redacted |
| Ollama detection & model discovery | Verified live: 4 installed models listed; installed `qwen3:4b` → `connected` |
| Selected provider reaches worker | Verified: env + generated Tirion config tests; real Tirion validates generated configs with `+ ok` |
| Duration validation 5/8/10 | Verified via API tests and live proxy (10/8 → 200; 4/360 → 400) |
| Graceful deadline + checkpoint | Verified with accelerated `deadlineMsOverride: 80` fixture: status `timed_out`, message contains `8m`, state snapshot file exists |

Note: during one full parallel run, two pre-existing git-heavy tests timed out once (`workflow-recovery.test.ts` in an earlier baseline run and `repair-verification.test.ts` in another); each passed standalone, and the final full suite passed 127/127. These are timing flakes unrelated to the changed code.

---

## 8. Known limitations

1. **Cloud provider end-to-end execution not verified with a real key.** Config format and routing are validated with real Tirion, but no real cloud completion/tool-call was run. Do not present cloud execution as verified until tested with a real provider connection.
2. **Credentials are session-only**, not stored in Windows Credential Manager. They are lost when the API restarts. This is disclosed in UI and API.
3. **Default Ollama model `qwen3:4b-instruct` is not installed on this host.** Select an installed tool-capable model (`qwen3:4b`) in Settings, or pull the default manually.
4. **Tirion version mismatch with older docs:** installed binary reports `0.5.0.983+a793bae22837` (older reports claimed `0.6.0.998`). All config validation was done with the installed binary.
5. **Stale process from another folder:** a process from `<REPO_ROOT>` (PID may vary) was listening on `0.0.0.0:4000` and `[::]:4000`. RepoNight now binds `127.0.0.1:4000` and the Vite proxy targets `127.0.0.1:4000` to avoid conflict. Use `http://127.0.0.1:4000` for direct API checks (not `localhost:4000`, which can hit the other process). The other process was not stopped.
6. **Custom OpenAI-compatible endpoints:** Tirion warns that custom URLs bypass its provider allow-list; use only trusted endpoints and tool-capable models.
7. **Longer runs:** the Settings API/UI enforces 5–10 minutes. Future longer runs are still possible through explicit CLI/daemon `--hours`/`--minutes` (up to 480 minutes) and schedule fields; they are never a silent default.

---

## 9. Exact instructions for demonstrating both features

### Start RepoNight
```bat
cd /d "<REPO_ROOT>"
start.bat
```
(or `npm run dev`, then open `http://localhost:5173`)

### Settings navigation path
Left sidebar → **05 · Settings**

### Configure Ollama
1. Open **Settings → AI Model**.
2. Select **Local Model — Ollama**.
3. Confirm base URL `http://127.0.0.1:11434` (loopback only).
4. Click **Fetch Models** → installed models appear.
5. Select an installed tool-capable model, for example `qwen3:4b`.
6. Click **Test Connection** → status `CONNECTED` and message `model 'qwen3:4b' is installed`.
7. Click **Save Configuration**.

### Configure a cloud API key
1. Open **Settings → AI Model**.
2. Select **Cloud API — OpenAI-Compatible**.
3. Choose a preset (OpenAI, OpenRouter, Groq, DeepSeek, Mistral, Together) or **Custom OpenAI-Compatible** (enter provider name + base URL).
4. Enter the **Model ID** (must support tool calling).
5. Paste the API key into the masked field (use the eye button to Show/Hide).
6. Click **Test Connection** → truthful status (`CONNECTED`, `INVALID API KEY`, `MODEL UNAVAILABLE`, `UNSUPPORTED FORMAT`, `CONNECTION ERROR`).
7. Click **Save Configuration**.
   - The key stays in backend session memory only; the field clears; status is not marked connected just because the key was saved.
   - **Clear Key** removes the session key.
   - Validate a real cloud coding run before claiming cloud execution works.

### Start an 8-minute run
1. **Settings → Execution** → select **8m** → **Save Configuration**.
2. Left sidebar → **03 · Control Center**.
3. Choose the allowlisted repository, confirm **Duration (5–10m)** shows `8`, set Max Fixes, choose task scope.
4. Click **Start Night Shift** → feedback confirms “with an 8-minute deadline”.
5. Watch **Execution Telemetry → Elapsed / Remaining** count down; at 0 the run stops scheduling, saves checkpoints, and ends as `TIMED_OUT`.

### Recommended demonstration sequence (about 4–5 minutes)
1. Show **Settings → Current status** and **Execution** (8m default, 5–10 range).
2. **AI Model → Local Ollama**: Fetch Models, select `qwen3:4b`, Test Connection (`CONNECTED`), Save.
3. Show **Cloud API** form: preset, masked key + Show/Hide, Test Connection with an invalid/empty key (`INVALID API KEY`/redacted), Clear Key; explain session-only storage disclosure. Do not display any real key on screen.
4. Set duration to 8 minutes and save; confirm `runs/runtime-settings.json` persists it.
5. Go to **Control Center**, show duration 8 and provider/model, start the run, show Elapsed/Remaining and event log.
6. Optional (time permitting): show a previous completed/timed-out run report and checkpoint in `runs/checkpoints/`.
