/**
 * RepoNight overnight unattended loop.
 *
 * Usage:
 *   tsx scripts/overnight-run.ts --repo owner/name [--minutes 5-10] [--interval-seconds 900]
 *                                [--sonar-key key] [--max-fixes 1] [--daemon-id id]
 *                                [--max-cycles n] [--max-issue-attempts 2]
 *                                [--hours n  (future longer runs only)]
 *
 * Default duration is read from the persisted Settings value (default 8 minutes,
 * bounded to 5–10 minutes in demo mode). An explicit --hours value is still
 * accepted for future long runs, but is never used as a silent default.
 *
 * Reliability guarantees:
 *   1. Reuses one daemon-specific isolated branch (`reponight/daemon/<daemonId>`) across all cycles.
 *      Never resets, cleans, stashes, discards, pushes, or merges changes automatically.
 *   2. Persists daemon state (`<dataDir>/<daemonId>.daemon-state.json`) including base commit,
 *      accumulated verified changed files, and per-issue attempts (bounded retries, no duplicate
 *      attempts of already locally-verified issues).
 *   3. Resumes any interrupted workflow run without repeating completed steps.
 *   4. Uses interruptible cross-platform sleep woken immediately by SIGINT, SIGTERM, or SIGBREAK.
 *
 * Logs are appended to `<dataDir>/<daemonId>.jsonl` with real ISO timestamps.
 * No timestamps are fabricated and no fake success events are emitted.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { loadConfig, materializeRuntimeTirionEnv } from "@reponight/shared";
import { RepoNightStateStore, RuntimeSettingsStore } from "@reponight/persistence";
import {
  DurableWorkflowEngine,
  createInitialDaemonState,
  getDaemonSkipIssueIds,
  interruptibleSleep,
  loadDaemonState,
  recordDaemonCycleResult,
  saveDaemonState,
  type WorkflowRunState
} from "@reponight/orchestration";
import { GitHubService, SonarQubeService, isRepositoryInAllowlist } from "@reponight/integrations";

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith("--")) {
      flags[key] = next;
      i++;
    } else {
      flags[key] = true;
    }
  }
  return flags;
}

function numFlag(flags: Record<string, string | boolean>, key: string, fallback: number): number {
  const raw = flags[key];
  if (typeof raw !== "string") return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function loadRunSnapshot(dataDir: string, runId: string): WorkflowRunState | null {
  const snapPath = path.join(dataDir, "checkpoints", `${runId}.state.json`);
  if (!existsSync(snapPath)) return null;
  try {
    return JSON.parse(readFileSync(snapPath, "utf8")) as WorkflowRunState;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const flags = parseArgs(process.argv.slice(2));
  const config = loadConfig();
  const repoFullName = typeof flags.repo === "string" ? flags.repo : "";
  if (repoFullName.split("/").length !== 2) {
    console.error(
      "Usage: tsx scripts/overnight-run.ts --repo owner/name [--minutes 5-10] [--interval-seconds 900]"
    );
    process.exitCode = 1;
    return;
  }
  if (!isRepositoryInAllowlist(repoFullName, config.repoAllowlist)) {
    console.error(`Refusing to run: '${repoFullName}' is not in REPONIGHT_REPO_ALLOWLIST.`);
    process.exitCode = 1;
    return;
  }

  const runtimeSettingsStore = new RuntimeSettingsStore(config.resolvedDataDir, {
    aiProviderMode: "ollama",
    ollamaBaseUrl: config.OLLAMA_BASE_URL,
    ollamaModel: config.OMEGA_MODEL_ID
  });
  let minutes = runtimeSettingsStore.getSettings().runDurationMinutes;
  if (typeof flags.minutes === "string") {
    minutes = Number(flags.minutes);
    if (!Number.isFinite(minutes) || minutes < 5 || minutes > 10) {
      console.error("--minutes must be between 5 and 10 for demo runs.");
      process.exitCode = 1;
      return;
    }
  }
  const hoursFlag = typeof flags.hours === "string" ? Number(flags.hours) : null;
  if (hoursFlag !== null && (!Number.isFinite(hoursFlag) || hoursFlag <= 0)) {
    console.error("--hours must be a positive number.");
    process.exitCode = 1;
    return;
  }
  const intervalSeconds = numFlag(flags, "interval-seconds", 60);
  const maxFixes = numFlag(flags, "max-fixes", config.NIGHT_SHIFT_MAX_FIXES);
  const maxCycles = typeof flags["max-cycles"] === "string" ? numFlag(flags, "max-cycles", 1000) : Infinity;
  const maxIssueAttempts = numFlag(flags, "max-issue-attempts", 2);
  const daemonId =
    typeof flags["daemon-id"] === "string"
      ? flags["daemon-id"]
      : `overnight-${new Date().toISOString().replace(/[^0-9]/g, "").slice(0, 14)}`;
  const durationMinutes = hoursFlag !== null ? hoursFlag * 60 : minutes;
  const durationLabel = hoursFlag !== null ? `${hoursFlag}h` : `${minutes}m`;
  const deadline = Date.now() + durationMinutes * 60 * 1000;

  mkdirSync(config.resolvedDataDir, { recursive: true });
  const logPath = path.join(config.resolvedDataDir, `${daemonId}.jsonl`);
  const log = (event: string, fields: Record<string, unknown> = {}) => {
    const record = { time: new Date().toISOString(), runId: daemonId, agent: "orchestrator", event, ...fields };
    appendFileSync(logPath, `${JSON.stringify(record)}\n`, "utf8");
  };

  let daemonState =
    loadDaemonState(config.resolvedDataDir, daemonId, repoFullName) ??
    createInitialDaemonState({
      daemonId,
      repositoryFullName: repoFullName,
      maxAttemptsPerIssue: maxIssueAttempts
    });
  saveDaemonState(config.resolvedDataDir, daemonState);

  const stateStore = new RepoNightStateStore(config.resolvedDataDir, config.resolvedReportsDir);
  const resolvedProvider = materializeRuntimeTirionEnv(
    config.resolvedDataDir,
    config,
    runtimeSettingsStore.getSettings(),
    runtimeSettingsStore.getSessionCloudApiKey()
  );
  const github = new GitHubService({ token: config.GITHUB_TOKEN });
  const sonarqube = new SonarQubeService({
    token: config.SONARQUBE_TOKEN,
    hostUrl: config.SONARQUBE_HOST_URL,
    mcpUrl: config.SONARQUBE_MCP_URL,
    organization: config.SONARQUBE_ORGANIZATION,
    projectKey: config.SONARQUBE_PROJECT_KEY,
    publicReadOnly: config.SONARQUBE_PUBLIC_READ_ONLY
  });
  const engine = new DurableWorkflowEngine(
    config.resolvedDataDir,
    path.join(config.resolvedDataDir, "checkpoints"),
    {
      stateStore,
      github,
      sonarqube,
      workspaceRoot: config.resolvedWorkspaceDir,
      repoAllowlist: config.repoAllowlist,
      githubToken: config.GITHUB_TOKEN,
      tirionCliPath: config.TIRION_CLI_PATH,
      tirionTimeoutSeconds: config.TIRION_TIMEOUT_SECONDS,
      tirionMaxAttempts: config.TIRION_MAX_ATTEMPTS,
      tirionInheritEnv: false,
      tirionProviderEnv: resolvedProvider.env,
      getDynamicRuntimeConfig: () => {
        const resolved = materializeRuntimeTirionEnv(
          config.resolvedDataDir,
          config,
          runtimeSettingsStore.getSettings(),
          runtimeSettingsStore.getSessionCloudApiKey()
        );
        return {
          omegaModelProvider: resolved.provider,
          omegaModelId: resolved.modelId,
          ollamaBaseUrl: resolved.ollamaBaseUrl,
          tirionProviderEnv: resolved.env,
          secrets: resolved.secrets
        };
      },
      omegaModelProvider: resolvedProvider.provider,
      omegaModelId: resolvedProvider.modelId,
      ollamaBaseUrl: resolvedProvider.ollamaBaseUrl,
      sonarqubeFreeTier: config.SONARQUBE_FREE_TIER,
      reportsDir: config.resolvedReportsDir,
      logsDir: config.resolvedDataDir,
      secrets: [config.GITHUB_TOKEN, config.SONARQUBE_TOKEN].filter(Boolean)
    }
  );

  let stopping = false;
  let activeRunId: string | null = null;
  const sleepController = new AbortController();
  const requestShutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    log("daemon_signal", {
      signal,
      activeRunId,
      cyclesCompleted: daemonState.cyclesCompleted,
      branch: daemonState.branchName
    });
    saveDaemonState(config.resolvedDataDir, daemonState);
    sleepController.abort();
    if (activeRunId) {
      void engine.cancelRun(activeRunId);
    }
  };
  process.once("SIGINT", () => requestShutdown("SIGINT"));
  process.once("SIGTERM", () => requestShutdown("SIGTERM"));
  if (process.platform === "win32") {
    process.once("SIGBREAK", () => requestShutdown("SIGBREAK"));
  }

  log("daemon_started", {
    repository: repoFullName,
    branch: daemonState.branchName,
    baseCommit: daemonState.baseCommit,
    hours: hoursFlag ?? minutes / 60,
    durationMinutes,
    duration: durationLabel,
    aiProvider: resolvedProvider.provider,
    aiModel: resolvedProvider.modelId,
    intervalSeconds,
    maxFixes,
    maxIssueAttempts: daemonState.maxAttemptsPerIssue,
    allowlist: config.repoAllowlist,
    tirionBinary: config.TIRION_CLI_PATH,
    priorTrackedIssues: Object.keys(daemonState.issueAttempts).length,
    startedAt: new Date().toISOString()
  });

  let cycle = 0;
  while (!stopping && Date.now() < deadline && cycle < maxCycles) {
    cycle++;
    log("cycle_started", {
      cycle,
      branch: daemonState.branchName,
      skipIssueCount: getDaemonSkipIssueIds(daemonState).length,
      accumulatedChangedFiles: daemonState.accumulatedChangedFiles
    });
    try {
      const interrupted = engine.findInterruptedRunIds();
      let runId: string;
      if (interrupted.length > 0) {
        runId = interrupted[0]!;
        activeRunId = runId;
        log("cycle_recovering_interrupted_run", { cycle, runId, interrupted });
        const resumed = await engine.resumeRun(runId);
        log("cycle_resume_requested", { cycle, runId, status: resumed.status, resumed: resumed.resumed });
      } else {
        if (stopping) break;
        const existing = stateStore.getRepositoryByFullName(repoFullName);
        const connection = existing ?? {
          id: `gh-${repoFullName.replace("/", "-")}`,
          owner: repoFullName.split("/")[0]!,
          name: repoFullName.split("/")[1]!,
          fullName: repoFullName,
          defaultBranch: "main",
          htmlUrl: `https://github.com/${repoFullName}`,
          connectedAt: new Date().toISOString(),
          sonarQube: null,
          openIssuesCount: 0,
          sonarFindingsCount: 0
        };
        const sonarKey =
          typeof flags["sonar-key"] === "string"
            ? flags["sonar-key"]
            : connection.sonarQube?.projectKey || config.SONARQUBE_PROJECT_KEY;
        if (sonarKey && !connection.sonarQube) {
          connection.sonarQube = {
            projectKey: sonarKey,
            organization: config.SONARQUBE_ORGANIZATION,
            hostUrl: config.SONARQUBE_HOST_URL,
            qualityGateStatus: "NONE"
          };
        }
        if (!existing || sonarKey) {
          stateStore.upsertRepository(connection);
        }
        const skipIssueIds = getDaemonSkipIssueIds(daemonState);
        const remainingMinutes = Math.max(1, Math.ceil((deadline - Date.now()) / 60_000));
        const run = engine.createRun({
          repositoryId: connection.id,
          repositoryFullName: connection.fullName,
          maxFixes,
          maxDurationMinutes: Math.min(remainingMinutes, Math.max(1, Math.round(durationMinutes))),
          daemonId,
          branchName: daemonState.branchName,
          skipIssueIds,
          priorChangedFiles: daemonState.accumulatedChangedFiles
        });
        runId = run.id;
        activeRunId = runId;
        log("cycle_run_created", {
          cycle,
          runId,
          branch: run.branchName,
          reusingBranch: daemonState.baseCommit !== null,
          skipIssueIds
        });
        await engine.startRun(runId);
      }

      const waitLimitMs = Math.max(
        5_000,
        Math.min(30 * 60 * 1000, deadline - Date.now() + 10_000)
      );
      const finished = await engine.waitForRun(runId, waitLimitMs);
      activeRunId = null;

      const snapshot = loadRunSnapshot(config.resolvedDataDir, runId);
      const activeDecision = snapshot?.activeTaskId
        ? snapshot.decisions.find((d) => d.taskId === snapshot.activeTaskId)
        : undefined;
      const rawIssue = snapshot?.activeTaskId
        ? snapshot.rawIssues?.find((i) => i.id === snapshot.activeTaskId)
        : undefined;

      daemonState = recordDaemonCycleResult(daemonState, {
        runId,
        baseCommit: snapshot?.baseCommit ?? daemonState.baseCommit,
        activeTaskId: snapshot?.activeTaskId ?? null,
        activeTaskRule: rawIssue?.rule,
        activeTaskFilePath: rawIssue?.filePath ?? activeDecision?.expectedFiles[0],
        codingAttempted: Boolean(snapshot?.codingResult?.attempted),
        codingOk: Boolean(snapshot?.codingResult?.result?.ok),
        testsPassed: Boolean(snapshot?.testResult?.passed),
        qualityBranchScoped: snapshot?.qualityResult?.branchScoped ?? false,
        qualityPassed: Boolean(snapshot?.qualityResult?.passed),
        prCreated: Boolean(snapshot?.prInfo),
        changedFiles: snapshot?.testResult?.summary?.changedFiles ?? [],
        reason: snapshot?.codingResult?.error ?? snapshot?.testResult?.error ?? snapshot?.errorMessage
      });
      saveDaemonState(config.resolvedDataDir, daemonState);

      log("cycle_finished", {
        cycle,
        runId,
        branch: daemonState.branchName,
        baseCommit: daemonState.baseCommit,
        status: finished?.status ?? "unknown",
        issuesDiscovered: finished?.issuesDiscovered ?? 0,
        fixesProposed: finished?.fixesProposed ?? 0,
        testsPassed: finished?.testsPassed ?? 0,
        testsFailed: finished?.testsFailed ?? 0,
        qualityGateStatus: finished?.qualityGateStatus ?? "NOT_CONFIGURED",
        accumulatedChangedFiles: daemonState.accumulatedChangedFiles,
        trackedIssuesCount: Object.keys(daemonState.issueAttempts).length,
        reportId: finished?.reportId ?? null,
        errorMessage: finished?.errorMessage ?? null
      });
    } catch (error) {
      activeRunId = null;
      log("cycle_error", {
        cycle,
        error: error instanceof Error ? error.message : String(error)
      });
    }

    const remainingMs = deadline - Date.now();
    if (stopping || remainingMs <= 0 || cycle >= maxCycles) break;
    const waitMs = Math.min(intervalSeconds * 1000, remainingMs);
    log("cycle_waiting", { cycle, waitMs, resumeAt: new Date(Date.now() + waitMs).toISOString() });
    const completedSleep = await interruptibleSleep(waitMs, sleepController.signal);
    if (!completedSleep) {
      log("cycle_wait_interrupted", { cycle, reason: "shutdown_signal" });
      break;
    }
  }

  saveDaemonState(config.resolvedDataDir, daemonState);
  log("daemon_finished", {
    cycles: cycle,
    cyclesCompleted: daemonState.cyclesCompleted,
    stopping,
    branch: daemonState.branchName,
    baseCommit: daemonState.baseCommit,
    accumulatedChangedFiles: daemonState.accumulatedChangedFiles,
    trackedIssuesCount: Object.keys(daemonState.issueAttempts).length,
    finishedAt: new Date().toISOString(),
    logPath
  });
  engine.close();
  await sonarqube.close().catch(() => undefined);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
