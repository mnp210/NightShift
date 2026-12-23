# Tirion Installation & Configuration Report

**Host:** Windows 11 Home Single Language 10.0.26300 (64-bit) · 13.76 GB RAM (3.28 GB free at inspection) · NVIDIA GeForce RTX 3050 Laptop GPU (4 GB VRAM, 3.2 GiB available) · Non-Administrator PowerShell  
**Project Branch:** `fix/reponight-completion` (`.env` verified ignored by `.gitignore:11:.env` and untracked; no secrets displayed or modified)

---

## Summary Table

| # | Item | Status | Verified Details |
| --- | --- | --- | --- |
| 1 | Tirion version installed | **VERIFIED** | `tirion 0.6.0.998+810b44006d6a` (official `install.ps1`, manifest + SonarSource Authenticode verified) |
| 2 | Actual executable location | **VERIFIED** | `<USER_HOME>\AppData\Local\Programs\tirion\tirion.exe` |
| 3 | Desktop installation status | **VERIFIED** | Installed at `<USER_HOME>\AppData\Local\Programs\Tirion Desktop\tirion-desktop.exe` (398,927,192 bytes) |
| 4 | Tirion configuration location | **VERIFIED** | `<USER_HOME>\AppData\Local\Tirion\config\user-settings.toml` (default home: `<USER_HOME>\AppData\Local\Tirion`, via `tirion storage paths`) |
| 5 | Ollama server status | **VERIFIED** | Ollama `0.40.25` running at `http://127.0.0.1:11434` (started as background daemon) |
| 6 | Selected model | **VERIFIED** | `qwen3:4b-instruct` (4.0B `Q4_K_M`, capabilities: `tools, thinking, completion`). `qwen2.5vl:3b` only supports `completion, vision` (not used). |
| 7 | Configured context window | **VERIFIED** | `num_ctx = 16384` in `[provider_profiles.ollama]`. Verified `tirion config validate` OK. (`4096` failed with `context_overflow` because Tirion ask-mode minimum is `7,395` tokens; `16384` runs reliably below the 65,536 default.) |
| 8 | Tool-calling test result | **VERIFIED** | Direct Ollama `/api/chat` test (`qwen3:4b-instruct`, `num_ctx=4096`) returned a valid native JSON array `apply_patch` call in 8.78s. Live Tirion `apply_patch` call succeeded when `expected_sha256` was provided. |
| 9 | Headless execution result | **VERIFIED** | `tirion --mode ask --access manual --ephemeral --format result-json` returned `exit_code: 0`, `final_text: "tirion-ok"`, `provider: "ollama"`, `effective_model: "qwen3:4b-instruct"`, 9,339 input / 5 output tokens, 21s model time, `$0.00` (session `sess_0ebf46810d6ef888`). |
| 10 | Isolated file-editing test result | **VERIFIED** | Disposable `greet.ts` edited from `export const greeting = "hello";` to `export const greeting = "tirion-ok";` with `exit_code: 0`, `outcome: completed`, `tools: { calls: 2, successes: 1, errors: 0, denials: 1 }`, 94.5s, `$0.00`, no extra files modified (session `sess_ecb238b0ed41597b`). Denied `shell` call (`git status --short`) was properly blocked by `--deny-tool shell`. |
| 11 | RepoNight `doctor` result | **VERIFIED** | `npm.cmd run doctor` exited `0`: `tirion.available=true` (`0.6.0.998+810b44006d6a`), `ollama.available=true`, `modelAvailable=true` (`qwen3:4b-instruct`), `localLoopbackOnly=true`, `offlineForOllama=true`, `home=null`. |
| 12 | Tirion integration test result | **VERIFIED** | `npm.cmd test -- --run tests/tirion-worker.test.ts` exited `0`: 8/8 passed. |
| 13 | Remaining blockers | **BLOCKED / NOT TESTED** | See Section 4 below. |

---

## 1. Environment Changes Made

- **RepoNight `.env` (in-place, no secrets printed, preserved 49/49 lines):**
  - `TIRION_CLI_PATH=<USER_HOME>/AppData/Local/Programs/tirion/tirion.exe`
  - `TIRION_HOME=` (cleared stale `<TIRION_HOME>` so Tirion uses default `<USER_HOME>\AppData\Local\Tirion`)
  - `OMEGA_MODEL_ID=qwen3:4b-instruct` (required because `packages/shared/src/config.ts` passes `OMEGA_MODEL_ID` to `TIRION_BUILD_BASE_MODEL`, Omega's Ollama provider, and `probeOllama`)
- **Tirion `<USER_HOME>\AppData\Local\Tirion\config\user-settings.toml` (merged, preserving `schema_version = 1` and `[update]`):**
  ```toml
  schema_version = 1

  [update]
  channel = "release"

  [provider_profiles.ollama]
  authentication = { primary = { source = "none" } }
  base_url = "http://localhost:11434/api"
  num_ctx = 16384

  [model_profiles.local]
  provider_profile = "ollama"
  base_model = "qwen3:4b-instruct"

  [roles]
  build = "local"
  ```
- **RepoNight `packages/integrations/src/tirion.ts`:**
  - Added SHA-256 computation (`createHash("sha256")`) for each authorized file excerpt and included it in `TirionFileContext` and the prompt so Tirion `0.6.0.998` accepts `apply_patch` directly via `expected_sha256` without requiring a prior `read_slice`.
  - Updated `tests/tirion-worker.test.ts` assertion to include `expected_sha256`.

---

## 2. Key Technical Findings During Isolated Edit Tests

1. **Attempt 1 (`num_ctx=4096`, ask mode):** Failed with `context_overflow` (`exit_code: 1`); Tirion requires at least `7,395` tokens with reply headroom even in ask mode. Raised to `16384` (still far below the `65536` default).
2. **Attempt 2 (`build` mode, `read_slice` allowed):** `qwen3:4b-instruct` wasted calls on `read_slice` with `symbol_id: "greet.ts:1:1"` (`symbol_id stale`) and called `apply_patch` in create mode (`create_file target already exists`).
3. **Attempt 3 (`build` mode, `read_slice` denied, no SHA-256):** Tirion returned the exact requirement:
   - `apply_patch`: *"expected_sha256 not provided and no read_slice snapshot found"*
   - `write_file`: *"write_file acts on the whole of greet.ts, which needs a read_slice of the file first"*
4. **Attempt 4 (`build` mode, `expected_sha256` provided):** **VERIFIED PASS** — `apply_patch` succeeded on the first call, modified `greet.ts` verbatim, touched no other files, and exited `0` (`session sess_ecb238b0ed41597b`).

*(Note: `--writes-in` is only accepted before `app-server`, not with `--prompt`.)*

---

## 3. Environment Note

- Ollama is currently running as a background daemon started during this session (`http://127.0.0.1:11434`). After reboot or ending this session, ensure Ollama is running before running RepoNight.
- Temporary installer download remains only in `%TEMP%\tirion-install\install.ps1`; all disposable test folders and scripts (`tirion-ro-test`, `tirion-edit-test`, `tirion-edit-test-sha`, `run-tirion-edit.mjs`) were cleaned up.

---

## 4. Remaining Blockers

1. **Partial CPU offload on 4 GB VRAM:** At `num_ctx=16384`, Tirion warns that Ollama runs part of `qwen3:4b-instruct` on CPU, so single edits take ~1.5 min (acceptable for bounded overnight runs, though slower than GPU-only).
2. **Full RepoNight live pipeline (`NOT TESTED`):** Not run yet per instructions ("Do not run the six-hour workflow yet. Do not push to GitHub or create a real pull request.").
3. **SonarQube Cloud Free (`BLOCKED` for feature branches):** Main-branch baseline only; feature branches cannot be gated remotely on the Free plan.
4. **Browser screenshot warning in `tirion doctor`:** `qwen3:4b-instruct` is text-only (expected; does not affect coding workflows).
5. **Credential rotation:** Rotate keys in `.env` that were shared across machines before production/external use.
