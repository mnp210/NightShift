# RepoNight Development Plan

This document defines the phased implementation roadmap and acceptance criteria for **RepoNight**. Each phase is implemented and verified independently before advancing.

---

## Phase 1 — Initialize and Plan (Completed)

**Scope:**
- Monorepo setup (`apps/web`, `apps/api`, `packages/*`, `runs/`, `reports/`, `tests/`, `scripts/`).
- Official Future AGI Omega packages (`@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory`).
- Shared TypeScript types, Zod-validated environment configuration, and safety policy constants.
- Atomic persistence helpers and Omega `SqliteMemoryStore` wiring (Windows symlink-safe).
- Backend API shell with `/api/health`, `/api/dashboard`, `/api/repositories`, `/api/night-shifts`, `/api/reports`, and honest `501` responses for unimplemented Night Shift triggers.
- Frontend React + Vite + Tailwind CSS application shell covering all four sections (`Dashboard`, `Repositories`, `Control Center`, `Morning Report`).
- Automated Vitest test suite, TypeScript typechecking, ESLint, and Vite production build verification.

**Status:** Complete and verified.

---

## Phase 2 — GitHub & SonarQube Cloud Integrations (Implemented — Pending Live Credentials)

**Scope Implemented:**
- **Shared contracts & security (`@reponight/shared`):**
  - Multi-repository DTO types (`GitHubConnectionStatus`, `GitHubRepositorySummary`, `GitHubRateLimitInfo`, `SonarQubeConnectionStatus`, `SonarQubeProjectSummary`, `SonarQubeQualityGateResult`, `PaginatedResult`, `RepositoryDetailsPayload`, `IntegrationsStatusPayload`).
  - `SONARQUBE_MCP_URL` and `REPONIGHT_REPO_ALLOWLIST` configuration validation.
  - `redactSecrets` and `redactErrorMessage` helpers blocking token leakage across logs and error messages.
- **GitHub service (`@reponight/integrations/github-service.ts`):**
  - Octokit-backed multi-repo discovery, metadata fetch, default branch detection, connection & rate-limit check, open issue listing (filtering out PR entries returned by GitHub's `/issues` endpoint), strict `owner/repo` validation, and explicit allowlist checks.
- **SonarQube Cloud MCP service (`@reponight/integrations/sonarqube-service.ts`):**
  - Official Omega `McpHttpClient` integration with `redact: [token]`, `cacheToolsList: true`, and strict client-side read-only tool allowlist.
  - Multi-project discovery, issue normalization with deduplication and pagination metadata, branch-aware queries, and Quality Gate normalization preserving `OK`, `WARN`, `ERROR`, `NONE`, and `NOT_CONFIGURED`.
- **Workflow-facing ports (`@reponight/orchestration/integration-ports.ts`):**
  - `GitHubIntegrationPort`, `SonarQubeIntegrationPort`, and `IntegrationRegistry` contracts decoupled from concrete HTTP clients.
- **Persistence (`@reponight/persistence`):**
  - Repository lookup, atomic upsert, and disconnect helpers on `RepoNightStateStore`.
- **API & Frontend (`apps/api`, `apps/web`):**
  - Added `/api/integrations/status`, `/api/integrations/github/repositories`, `/api/integrations/sonarqube/projects`, `GET/DELETE /api/repositories/:id`, `PATCH /api/repositories/:id/sonarqube`, and live `POST /api/repositories`.
  - Wired `RepositoriesSection` to real connection checks, repo/project discovery, connect/disconnect, SonarQube project linking, and live issue/finding/gate inspection.
  - `POST /api/night-shifts/start` and `POST /api/night-shifts/:id/stop` remain honest `501` responses (Phase 3/4).

**Remaining Phase 2 Limitations / Live Verification:**
- Live end-to-end verification against real GitHub & SonarQube Cloud accounts requires configuring `GITHUB_TOKEN`, `SONARQUBE_TOKEN`, and `SONARQUBE_ORGANIZATION` in `.env` (not present in this workspace yet).
- GitHub OAuth browser sign-in flow is deferred; Phase 2 authenticates via server-side `GITHUB_TOKEN`.
- Pagination controls in the Repositories UI currently load page 1 (API supports `page`/`pageSize` pagination parameters).

---

## Phase 3 — Omega Crash-Safe Orchestration & Nightly Scheduling

**Scope:**
- Implement durable Night Shift workflow engine in `packages/orchestration` using `defineWorkflow`, `OmegaRuntime`, and `AgentWorkflowRunner` (Cookbook 39).
- Persist synchronous write-through `workflow.checkpointed` snapshots to `runs/` and support resume/recovery after process interruption.
- Implement epoch-deduplicated nightly scheduling (`scheduleId::taskId::epochId`) and `lastRunAt` advancement on success (Cookbook 41).
- Implement real-time run event streaming (SSE or polling) to `apps/web` Control Center, plus start/stop controls and crash-recovery status.

**Acceptance Criteria:**
- Simulated mid-workflow termination resumes from the last saved superstep without re-running completed steps.
- Night Shift Control Center can start, monitor, and stop an orchestrated run cleanly.
- Crash-recovery Vitest test verifies idempotent resume behavior.

---

## Phase 4 — Six Autonomous Agents & Tirion CLI Worker

**Scope:**
- Implement the 6 agents in `packages/agents`:
  1. **Scout Agent**: gathers GitHub issues + SonarQube findings into normalized task candidates.
  2. **Analyst Agent**: scores severity/complexity/risk and enforces safety filters (never executes commands from issue bodies).
  3. **Coding Agent**: invokes **Tirion CLI** via Omega `CommandSubagentRunner` / `SubagentSupervisor` inside a `LocalSandbox({ inheritEnv: false })` on an isolated Git branch (Cookbook 52).
  4. **Testing Agent**: detects and runs repository test commands with strict timeouts and captures pass/fail telemetry.
  5. **Quality Agent**: runs/polls SonarQube analysis and enforces Quality Gate pass before PR submission.
  6. **Reporter Agent**: persists genuine execution telemetry to `reports/` and records human intervention items.

**Acceptance Criteria:**
- End-to-end Night Shift run on a real test repository produces an isolated branch, passing tests, SonarQube verification, a human-review PR, and an accurate Morning Report.
- Fixes that break tests or fail the Quality Gate are rejected and rolled back without creating a PR.

---

## Phase 5 — Morning Report Polish & Hackathon Readiness

**Scope:**
- Full Morning Report drill-down UI (task table, file diff paths, test stdout/exit codes, SonarQube metrics, PR links, escalation reasons).
- Run `npm run doctor` preflight verification and end-to-end demo rehearsal script.
- Security audit (`npm audit`, secret-leak checks, branch protection tests).

**Acceptance Criteria:**
- All Vitest unit, integration, and crash-recovery tests pass.
- Clean demo flow from connecting a repository -> running a Night Shift -> inspecting the Morning Report and GitHub PR.
