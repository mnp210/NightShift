import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  createOllamaChatProvider,
  createOmega,
  createWorkflowCheckpointer,
  type AgentWorkflowRunOutput,
  type AgentWorkflowStreamEvent,
  type AgentWorkflowRunnerOptions
} from "@future-agi/omega-core";
import type { JsonValue } from "@future-agi/omega-core";
import { DEMO_DURATION_DEFAULT_MINUTES, isLocalOllamaUrl } from "@reponight/shared";
import type {
  AgentActivityEvent,
  AgentRole,
  AgentStageStatus,
  CheckpointSummary,
  MaintenanceTaskKind,
  MorningReport,
  NightShiftConfig,
  NightShiftRun,
  NightShiftStatus
} from "@reponight/shared";
import { RepoNightStateStore, RunLogger } from "@reponight/persistence";
import {
  GitHubPrClient,
  TirionWorker,
  ensureWorkspaceRepository
} from "@reponight/integrations";
import {
  buildMorningReport,
  renderMorningReportMarkdown,
  type CodingWorkerLike
} from "@reponight/agents";
import {
  GitHubIntegrationPort,
  SonarQubeIntegrationPort
} from "./integration-ports.js";
import {
  classifyFailure,
  type WorkflowRun,
  type WorkflowRunResult,
  type WorkflowRunState
} from "./types.js";
import {
  createNightShiftWorkflow,
  type NightShiftWorkflowInput,
  type WorkflowRepositoryInfo,
  type WorkflowStepDependencies
} from "./workflow-definition.js";
import { WorkflowCheckpointStore } from "./checkpoint-store.js";
import type { WorkflowStepName } from "./types.js";

export interface DurableWorkflowEngineOptions {
  stateStore?: RepoNightStateStore;
  github?: GitHubIntegrationPort;
  sonarqube?: SonarQubeIntegrationPort;
  now?: () => number;
  workspaceRoot?: string;
  repoAllowlist?: string[];
  workspacePathAllowlist?: string[];
  githubToken?: string;
  tirionCliPath?: string;
  tirionTimeoutSeconds?: number;
  tirionMaxAttempts?: number;
  tirionInheritEnv?: boolean;
  tirionProviderEnv?: Record<string, string>;
  omegaModelProvider?: string;
  omegaModelId?: string;
  ollamaBaseUrl?: string;
  /** Optional dynamic resolver called at run start so runtime Settings changes apply immediately. */
  getDynamicRuntimeConfig?: () => {
    omegaModelProvider: string;
    omegaModelId: string;
    ollamaBaseUrl: string;
    tirionProviderEnv: Record<string, string>;
    secrets?: string[];
  };
  /** Internal test hook: overrides wall-clock deadline duration in ms (never exposed on HTTP API). */
  deadlineMsOverride?: number;
  sonarqubeFreeTier?: boolean;
  reportsDir?: string;
  logsDir?: string;
  secrets?: string[];
  tirionWorkerFactory?: (workspacePath: string) => CodingWorkerLike;
  prClientFactory?: (owner: string, repo: string) => {
    ensureDraftPr(options: {
      repoPath: string;
      headBranch: string;
      baseBranch: string;
      title: string;
      body: string;
    }): Promise<import("./types.js").PullRequestLite>;
  };
}

/** Generates a deterministic, prefixed workflow run id. */
export function generateWorkflowRunId(): string {
  const stamp = new Date().toISOString().replace(/[^0-9]/g, "").slice(0, 14);
  const random = Math.random().toString(36).slice(2, 8);
  return `wf-${stamp}-${random}`;
}

function toPublicStatus(status: WorkflowRunState["status"]): NightShiftStatus {
  return status as NightShiftStatus;
}

function toPublicRun(state: WorkflowRunState): WorkflowRun {
  return {
    id: state.id,
    repositoryId: state.repositoryId,
    repositoryFullName: state.repositoryFullName,
    branchName: state.branchName,
    status: toPublicStatus(state.status),
    config: state.config,
    startedAt: state.startedAt,
    ...(state.finishedAt ? { finishedAt: state.finishedAt } : {}),
    ...(state.deadlineAt ? { deadlineAt: state.deadlineAt } : {}),
    issuesDiscovered: state.issuesDiscovered,
    fixesProposed: state.fixesProposed,
    testsPassed: state.testsPassed,
    testsFailed: state.testsFailed,
    pendingPullRequests: state.pendingPullRequests,
    qualityGateStatus: state.qualityGateStatus,
    ...(state.checkpoint ? { checkpoint: state.checkpoint } : {}),
    activities: state.activities,
    ...(state.reportId ? { reportId: state.reportId } : {}),
    ...(state.errorMessage ? { errorMessage: state.errorMessage } : {})
  };
}

function createInitialRunState(
  id: string,
  repositoryId: string,
  repositoryFullName: string,
  config: NightShiftConfig,
  now: string
): WorkflowRunState {
  return {
    id,
    runId: id,
    repositoryId,
    repositoryFullName,
    branchName: `reponight/night-shift/${id}`,
    status: "queued",
    config,
    startedAt: now,
    issuesDiscovered: 0,
    fixesProposed: 0,
    testsPassed: 0,
    testsFailed: 0,
    pendingPullRequests: 0,
    qualityGateStatus: "NOT_CONFIGURED",
    activities: [],
    completedSteps: [],
    currentStep: "start",
    restarts: 0,
    resumedFromStep: null,
    cancellationRequested: false,
    maxRetries: 3,
    retryCount: 0,
    lastFailure: null,
    updatedAt: now,
    discoveredIssues: [],
    rawIssues: [],
    decisions: [],
    activeTaskId: null,
    selectedTasks: [],
    workspacePath: null,
    baseCommit: null,
    codingResult: null,
    testResult: null,
    qualityResult: null,
    prInfo: null,
    tirionAttempts: [],
    failedOperations: [],
    recoveredOperations: [],
    humanInterventions: []
  };
}

function withStateDefaults(state: WorkflowRunState): WorkflowRunState {
  return {
    ...state,
    runId: state.id,
    activities: state.activities ?? [],
    completedSteps: state.completedSteps ?? [],
    currentStep: state.currentStep ?? "start",
    restarts: state.restarts ?? 0,
    cancellationRequested: state.cancellationRequested ?? false,
    maxRetries: state.maxRetries ?? 3,
    retryCount: state.retryCount ?? 0,
    lastFailure: state.lastFailure ?? null,
    updatedAt: state.updatedAt ?? state.startedAt,
    discoveredIssues: state.discoveredIssues ?? [],
    rawIssues: state.rawIssues ?? [],
    decisions: state.decisions ?? [],
    activeTaskId: state.activeTaskId ?? null,
    selectedTasks: state.selectedTasks ?? [],
    workspacePath: state.workspacePath ?? null,
    baseCommit: state.baseCommit ?? null,
    codingResult: state.codingResult ?? null,
    testResult: state.testResult ?? null,
    qualityResult: state.qualityResult ?? null,
    prInfo: state.prInfo ?? null,
    tirionAttempts: state.tirionAttempts ?? [],
    failedOperations: state.failedOperations ?? [],
    recoveredOperations: state.recoveredOperations ?? [],
    humanInterventions: state.humanInterventions ?? []
  };
}

/**
 * Durable, crash-safe workflow engine for RepoNight night shifts.
 *
 * Persistence architecture:
 *   - RepoNightStateStore: run registry (night-shift-runs.json) + morning reports
 *   - Omega FileWorkflowRunStore: durable workflow checkpoint log
 *   - Atomic full-state snapshots: runs/checkpoints/<runId>.state.json
 *   - Structured JSONL logs: runs/<runId>.jsonl
 */
export class DurableWorkflowEngine {
  private readonly stateStore: RepoNightStateStore;
  private readonly checkpointStore: WorkflowCheckpointStore;
  private readonly checkpointDir: string;
  private readonly reportsDir: string;
  private readonly logsDir: string;
  private readonly workspaceRoot: string;
  private readonly repoAllowlist: string[];
  private readonly workspacePathAllowlist?: string[];
  private readonly githubToken?: string;
  private readonly tirionCliPath: string;
  private readonly tirionTimeoutSeconds: number;
  private readonly tirionMaxAttempts: number;
  private readonly tirionInheritEnv: boolean;
  private readonly tirionProviderEnv: Record<string, string>;
  private readonly omegaModelProvider: string;
  private readonly omegaModelId: string;
  private readonly ollamaBaseUrl: string;
  private readonly getDynamicRuntimeConfig?: DurableWorkflowEngineOptions["getDynamicRuntimeConfig"];
  private readonly deadlineMsOverride?: number;
  private readonly sonarqubeFreeTier: boolean;
  private readonly secrets: string[];
  private readonly github: GitHubIntegrationPort | null;
  private readonly sonarqube: SonarQubeIntegrationPort | null;
  private readonly tirionWorkerFactory?: (workspacePath: string) => CodingWorkerLike;
  private readonly prClientFactory?: DurableWorkflowEngineOptions["prClientFactory"];

  private readonly inFlight: Map<string, { controller: AbortController; promise: Promise<void> }> = new Map();
  private readonly repoLocks: Map<string, string> = new Map();
  private now: () => number = Date.now;

  constructor(dataDir: string, checkpointDir: string, options?: DurableWorkflowEngineOptions) {
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(checkpointDir, { recursive: true });

    this.stateStore =
      options?.stateStore ?? new RepoNightStateStore(dataDir, path.join(dataDir, "reports"));
    this.checkpointDir = checkpointDir;
    this.checkpointStore = new WorkflowCheckpointStore(checkpointDir);
    this.reportsDir = options?.reportsDir ?? path.join(dataDir, "reports");
    this.logsDir = options?.logsDir ?? dataDir;
    this.workspaceRoot = options?.workspaceRoot ?? path.resolve(process.cwd(), "workspace");
    this.repoAllowlist = options?.repoAllowlist ?? [];
    this.workspacePathAllowlist = options?.workspacePathAllowlist;
    this.githubToken = options?.githubToken;
    this.tirionCliPath = options?.tirionCliPath ?? "tirion";
    this.tirionTimeoutSeconds = options?.tirionTimeoutSeconds ?? 300;
    this.tirionMaxAttempts = options?.tirionMaxAttempts ?? 1;
    this.tirionInheritEnv = options?.tirionInheritEnv ?? true;
    this.tirionProviderEnv = options?.tirionProviderEnv ?? {};
    this.omegaModelProvider = options?.omegaModelProvider ?? "ollama";
    this.omegaModelId = options?.omegaModelId ?? "qwen3.5:2b-q4_K_M";
    this.ollamaBaseUrl = options?.ollamaBaseUrl ?? "http://127.0.0.1:11434";
    this.getDynamicRuntimeConfig = options?.getDynamicRuntimeConfig;
    this.deadlineMsOverride = options?.deadlineMsOverride;
    this.sonarqubeFreeTier = options?.sonarqubeFreeTier ?? true;
    this.secrets = options?.secrets ?? [];
    this.github = options?.github ?? null;
    this.sonarqube = options?.sonarqube ?? null;
    this.tirionWorkerFactory = options?.tirionWorkerFactory;
    this.prClientFactory = options?.prClientFactory;
    if (options?.now) {
      this.now = options.now;
    }
    mkdirSync(this.reportsDir, { recursive: true });
    mkdirSync(this.logsDir, { recursive: true });
  }

  // ------------------------------------------------------------------
  // Run lifecycle
  // ------------------------------------------------------------------

  createRun(input: {
    repositoryId: string;
    repositoryFullName: string;
    taskTypes?: MaintenanceTaskKind[];
    maxFixes?: number;
    maxDurationMinutes?: number;
    daemonId?: string;
    branchName?: string;
    skipIssueIds?: string[];
    priorChangedFiles?: string[];
  }): WorkflowRun {
    const nowMs = this.now();
    const now = new Date(nowMs).toISOString();
    const id = generateWorkflowRunId();

    const existing = this.findActiveRunForRepository(input.repositoryId);
    if (existing) {
      throw new Error(
        `Repository '${input.repositoryId}' already has an active night shift run '${existing.id}' (status: ${existing.status}).`
      );
    }

    if (input.branchName !== undefined) {
      if (input.branchName === "main" || input.branchName === "master") {
        throw new Error("Refusing to run on the default branch directly.");
      }
      if (!input.branchName.startsWith("reponight/")) {
        throw new Error(
          `Refusing to use non-isolated branch '${input.branchName}'; branch name must start with 'reponight/'.`
        );
      }
    }

    const config: NightShiftConfig = {
      repositoryId: input.repositoryId,
      taskTypes: input.taskTypes && input.taskTypes.length > 0 ? input.taskTypes : ["bug", "code_smell"],
      maxFixes: input.maxFixes ?? 5,
      maxDurationMinutes: input.maxDurationMinutes ?? DEMO_DURATION_DEFAULT_MINUTES
    };

    const state = createInitialRunState(id, input.repositoryId, input.repositoryFullName, config, now);
    const deadlineDurationMs =
      this.deadlineMsOverride ?? config.maxDurationMinutes * 60_000;
    state.deadlineAt = new Date(nowMs + deadlineDurationMs).toISOString();
    if (input.daemonId) state.daemonId = input.daemonId;
    if (input.branchName) state.branchName = input.branchName;
    if (input.skipIssueIds && input.skipIssueIds.length > 0) {
      state.skipIssueIds = [...new Set(input.skipIssueIds)];
    }
    if (input.priorChangedFiles && input.priorChangedFiles.length > 0) {
      state.priorChangedFiles = [...new Set(input.priorChangedFiles)];
    }
    this.saveRunState(state);
    emitActivity(state, "orchestrator", "pending", "Night Shift run created and queued.");
    this.saveRunState(state);
    this.saveCheckpointFile(state);

    return toPublicRun(state);
  }

  async startRun(runId: string): Promise<WorkflowRunResult> {
    const state = this.loadRunState(runId);
    if (!state) {
      throw new Error(`Workflow run '${runId}' not found.`);
    }
    if (state.status === "running" && this.inFlight.has(runId)) {
      return { runId, status: "running", resumed: false, ...(state.checkpoint ? { checkpoint: state.checkpoint } : {}) };
    }
    if (state.status === "completed") {
      return { runId, status: "completed", resumed: false, ...(state.checkpoint ? { checkpoint: state.checkpoint } : {}) };
    }
    if (state.status === "stopped") {
      return { runId, status: "stopped", resumed: false, ...(state.checkpoint ? { checkpoint: state.checkpoint } : {}) };
    }
    if (state.status === "failed" && state.restarts >= state.maxRetries) {
      throw new Error(
        `Workflow run '${runId}' has exceeded its retry limit (${state.maxRetries}) and cannot be restarted.`
      );
    }

    const active = this.findActiveRunForRepository(state.repositoryId);
    if (active && active.id !== runId) {
      throw new Error(`Repository '${state.repositoryId}' already has an active run '${active.id}'.`);
    }

    this.repoLocks.set(state.repositoryId, runId);
    const controller = new AbortController();
    state.cancellationRequested = false;
    state.status = "running";
    state.errorMessage = undefined;
    this.saveRunState(state);
    this.saveCheckpointFile(state);

    const promise = this.executeWorkflow(state, controller.signal).catch(() => undefined);
    this.inFlight.set(runId, { controller, promise });

    return { runId, status: "running", resumed: state.restarts > 0, ...(state.checkpoint ? { checkpoint: state.checkpoint } : {}) };
  }

  async cancelRun(runId: string): Promise<boolean> {
    const state = this.loadRunState(runId);
    if (!state) {
      return false;
    }
    const inflight = this.inFlight.get(runId);
    if (inflight) {
      state.cancellationRequested = true;
      state.status = "stopped";
      state.errorMessage = "Cancellation requested by user.";
      emitActivity(state, "orchestrator", "stopped", "Cancellation requested by user.");
      this.saveRunState(state);
      this.saveCheckpointFile(state);
      new RunLogger(this.logsDir, runId, this.secrets).log("orchestrator", "cancellation_requested", {
        completedSteps: state.completedSteps
      });
      inflight.controller.abort();
      return true;
    }
    if (state.status === "queued") {
      state.cancellationRequested = true;
      state.status = "stopped";
      this.saveRunState(state);
      this.saveCheckpointFile(state);
      return true;
    }
    return false;
  }

  getRun(runId: string): WorkflowRun | null {
    const state = this.loadRunState(runId);
    return state ? toPublicRun(state) : null;
  }

  listRuns(): WorkflowRun[] {
    return this.stateStore.listNightShiftRuns().map((r) => ({
      ...r,
      status: r.status as NightShiftStatus
    }));
  }

  getCheckpoints(runId: string): CheckpointSummary[] {
    const state = this.loadRunState(runId);
    if (!state) {
      return [];
    }
    const atomic = this.checkpointStore.loadCheckpoint(runId);
    const summaries: CheckpointSummary[] = [];
    if (atomic) {
      summaries.push({
        workflowRunId: runId,
        phase: atomic.phase,
        superstep: atomic.superstep,
        completedNodeIds: atomic.completedNodeIds,
        nextNodeIds: atomic.nextNodeIds,
        savedAt: atomic.savedAt
      });
    }
    if (state.checkpoint) {
      summaries.push(state.checkpoint);
    }
    return summaries;
  }

  /** Returns runs that were left in a non-terminal state (process interruption). */
  findInterruptedRunIds(): string[] {
    return this.stateStore
      .listNightShiftRuns()
      .filter((run) => (run.status === "running" || run.status === "recovering") && !this.inFlight.has(run.id))
      .map((run) => run.id);
  }

  /**
   * Resume a run after interruption. Idempotent: completed steps are persisted
   * in the full state snapshot and skipped on resume.
   */
  async resumeRun(runId: string): Promise<WorkflowRunResult> {
    const state = this.loadRunState(runId);
    if (!state) {
      throw new Error(`Workflow run '${runId}' not found.`);
    }

    if (state.status === "running" && this.inFlight.has(runId)) {
      return { runId, status: "running", resumed: true, ...(state.checkpoint ? { checkpoint: state.checkpoint } : {}) };
    }
    if (state.status === "completed") {
      return { runId, status: "completed", resumed: false, ...(state.checkpoint ? { checkpoint: state.checkpoint } : {}) };
    }
    if (state.status === "stopped" && state.cancellationRequested) {
      return { runId, status: "stopped", resumed: false, ...(state.checkpoint ? { checkpoint: state.checkpoint } : {}) };
    }
    if (state.status === "failed" && state.restarts >= state.maxRetries) {
      throw new Error(
        `Workflow run '${runId}' has exceeded its retry limit (${state.maxRetries}) and cannot be restarted.`
      );
    }

    const active = this.findActiveRunForRepository(state.repositoryId);
    if (active && active.id !== runId) {
      throw new Error(`Repository '${state.repositoryId}' already has an active run '${active.id}'.`);
    }

    const logger = new RunLogger(this.logsDir, runId, this.secrets);
    const skipped = [...state.completedSteps];
    this.repoLocks.set(state.repositoryId, runId);
    const controller = new AbortController();
    const resumedFromStep = state.currentStep;
    state.status = "recovering";
    state.restarts = (state.restarts ?? 0) + 1;
    state.resumedFromStep = resumedFromStep;
    state.cancellationRequested = false;
    state.errorMessage = undefined;
    state.recoveredOperations = [
      ...(state.recoveredOperations ?? []),
      {
        stage: "recovery",
        reason: `Resumed from step '${resumedFromStep}' after interruption. Skipped completed steps: ${skipped.join(", ") || "none"}.`
      }
    ];
    this.saveRunState(state);
    this.saveCheckpointFile(state);
    logger.log("orchestrator", "run_resumed", {
      resumedFromStep,
      completedSteps: skipped,
      restarts: state.restarts,
      recoveredOperations: 1
    });
    emitActivity(state, "orchestrator", "running", `Resuming run from step '${resumedFromStep}'.`);
    this.saveRunState(state);
    this.saveCheckpointFile(state);

    const promise = this.executeWorkflow(state, controller.signal).catch(() => undefined);
    this.inFlight.set(runId, { controller, promise });

    return {
      runId,
      status: "recovering",
      resumed: true,
      ...(state.checkpoint ? { checkpoint: state.checkpoint } : {})
    };
  }

  /** Wait for an in-flight run to finish (used by CLI runners and tests). */
  async waitForRun(runId: string, timeoutMs = 300_000): Promise<WorkflowRun | null> {
    const inflight = this.inFlight.get(runId);
    if (inflight) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        await Promise.race([
          inflight.promise,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, timeoutMs);
          })
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    return this.getRun(runId);
  }

  // ------------------------------------------------------------------
  // Internal: execution
  // ------------------------------------------------------------------

  private async executeWorkflow(state: WorkflowRunState, signal: AbortSignal): Promise<void> {
    const runId = state.id;
    let dynamicRuntime: ReturnType<NonNullable<DurableWorkflowEngineOptions["getDynamicRuntimeConfig"]>> | undefined;
    try {
      dynamicRuntime = this.getDynamicRuntimeConfig?.();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      state.status = "failed";
      state.errorMessage = `AI provider configuration is invalid: ${reason}`;
      state.finishedAt = new Date(this.now()).toISOString();
      emitActivity(state, "orchestrator", "failed", state.errorMessage);
      this.saveRunState(state);
      this.saveCheckpointFile(state);
      new RunLogger(this.logsDir, runId, this.secrets).log("orchestrator", "run_failed", {
        reason: state.errorMessage
      });
      this.releaseRun(state, runId);
      return;
    }
    const activeProvider = dynamicRuntime?.omegaModelProvider ?? this.omegaModelProvider;
    const activeModelId = dynamicRuntime?.omegaModelId ?? this.omegaModelId;
    const activeOllamaBaseUrl = dynamicRuntime?.ollamaBaseUrl ?? this.ollamaBaseUrl;
    const activeProviderEnv = dynamicRuntime?.tirionProviderEnv ?? this.tirionProviderEnv;
    const activeSecrets = [
      ...new Set([...this.secrets, ...(dynamicRuntime?.secrets ?? [])])
    ].filter(Boolean);

    const logger = new RunLogger(this.logsDir, runId, activeSecrets);
    const startedMs = Date.parse(state.startedAt);
    const deadlineDurationMs =
      this.deadlineMsOverride ?? state.config.maxDurationMinutes * 60_000;
    const deadlineMs = startedMs + deadlineDurationMs;
    if (!state.deadlineAt) {
      state.deadlineAt = new Date(deadlineMs).toISOString();
    }

    // Dedicated abort controller linked to both user cancellation and hard run deadline.
    const runController = new AbortController();
    let deadlineReached = false;
    const onExternalAbort = () => runController.abort();
    signal.addEventListener("abort", onExternalAbort, { once: true });
    if (signal.aborted) {
      runController.abort();
    }
    const remainingMs = Math.max(0, deadlineMs - this.now());
    const deadlineTimer = setTimeout(() => {
      deadlineReached = true;
      logger.log("orchestrator", "deadline_reached", {
        maxDurationMinutes: state.config.maxDurationMinutes,
        deadlineAt: state.deadlineAt,
        completedSteps: state.completedSteps
      });
      runController.abort();
    }, remainingMs);

    let omegaOutput: AgentWorkflowRunOutput | null = null;

    logger.log("orchestrator", state.restarts > 0 ? "workflow_execution_resumed" : "run_started", {
      repository: state.repositoryFullName,
      branch: state.branchName,
      completedSteps: state.completedSteps,
      currentStep: state.currentStep,
      restarts: state.restarts,
      startedAt: state.startedAt,
      deadlineAt: state.deadlineAt,
      maxDurationMinutes: state.config.maxDurationMinutes,
      aiProvider: activeProvider,
      aiModel: activeModelId
    });

    const deps = this.buildWorkflowDependencies(state, logger, runController.signal, activeProviderEnv);

    try {
      const workflow = createNightShiftWorkflow(state, deps, async (completedStep, nextStep, patch) => {
        if (runController.signal.aborted) {
          throw new Error(
            deadlineReached
              ? "Workflow deadline reached during step execution."
              : "Workflow cancelled during step execution."
          );
        }
        Object.assign(state, patch);
        state.currentStep = nextStep;
        state.updatedAt = new Date(this.now()).toISOString();
        this.saveRunState(state);
        this.saveCheckpointFile(state);
        logger.log(completedStep, "checkpoint_saved", {
          completedStep,
          nextStep,
          completedSteps: [...state.completedSteps],
          updatedAt: state.updatedAt
        });
      });

      const omegaProvider =
        activeProvider === "ollama" && isLocalOllamaUrl(activeOllamaBaseUrl)
          ? createOllamaChatProvider({
              model: activeModelId,
              baseUrl: activeOllamaBaseUrl
            })
          : null;
      const app = createOmega(omegaProvider ? { providers: [omegaProvider] } : {});
      if (omegaProvider) {
        logger.log("orchestrator", "omega_local_provider_registered", {
          provider: omegaProvider.id,
          billing: omegaProvider.billing
        });
      }
      const runnerOptions: AgentWorkflowRunnerOptions = {
        durability: "sync",
        maxSupersteps: 64,
        onEvent: (event: AgentWorkflowStreamEvent) => {
          if (runController.signal.aborted) {
            throw new Error(
              deadlineReached ? "Workflow deadline reached on event." : "Workflow cancelled on event."
            );
          }
          if (event.kind === "workflow.checkpointed" && event.checkpoint) {
            const checkpoint: CheckpointSummary = {
              workflowRunId: runId,
              phase: event.checkpoint.phase ?? "unknown",
              superstep: event.checkpoint.superstep ?? 0,
              completedNodeIds: [...(event.checkpoint.completedNodeIds ?? [])],
              nextNodeIds: [...(event.checkpoint.nextNodeIds ?? [])],
              savedAt: event.timestamp ?? new Date(this.now()).toISOString()
            };
            state.checkpoint = checkpoint;
            this.saveCheckpointFile(state);
          }
        },
        now: this.now
      };

      const checkpointer = createWorkflowCheckpointer({
        store: this.checkpointStore.getOmegaStore(),
        durability: "sync"
      });

      const input: NightShiftWorkflowInput = {
        runId,
        repositoryId: state.repositoryId,
        repositoryFullName: state.repositoryFullName,
        taskTypes: state.config.taskTypes,
        maxFixes: state.config.maxFixes,
        maxDurationMinutes: state.config.maxDurationMinutes,
        resumed: state.restarts > 0,
        startedAt: state.startedAt
      };

      omegaOutput = await app.runWorkflow(workflow, input as unknown as JsonValue, {
        threadId: `${runId}-r${state.restarts}`,
        checkpointer,
        ...runnerOptions
      });
    } catch (err) {
      if (deadlineReached) {
        state.status = "timed_out";
        state.errorMessage = `Run reached configured deadline (${state.config.maxDurationMinutes}m); checkpoints saved and remaining work stopped.`;
      } else if (signal.aborted || state.cancellationRequested) {
        state.status = "stopped";
        state.errorMessage = "Workflow run was cancelled.";
      } else {
        const failure = classifyFailure(err);
        state.lastFailure = failure;
        if (failure.retryable) {
          state.retryCount = (state.retryCount ?? 0) + 1;
        }
        state.status = "failed";
        state.errorMessage = err instanceof Error ? err.message : String(err);
        state.failedOperations = [
          ...(state.failedOperations ?? []),
          { stage: state.currentStep, reason: state.errorMessage }
        ];
      }
      state.finishedAt = new Date(this.now()).toISOString();
      state.cancellationRequested = signal.aborted || state.cancellationRequested;
      logger.log(
        "orchestrator",
        state.status === "timed_out"
          ? "run_timed_out"
          : state.status === "stopped"
            ? "run_cancelled"
            : "run_failed",
        {
          error: state.errorMessage,
          currentStep: state.currentStep,
          completedSteps: state.completedSteps,
          failure: state.lastFailure
        }
      );
      emitActivity(
        state,
        "orchestrator",
        state.status === "timed_out" || state.status === "stopped" ? "stopped" : "failed",
        state.errorMessage ?? "Workflow run failed."
      );
      this.ensureReportOnFailure(state, logger);
      this.saveRunState(state);
      this.saveCheckpointFile(state);
      clearTimeout(deadlineTimer);
      signal.removeEventListener("abort", onExternalAbort);
      this.releaseRun(state, runId);
      return;
    }

    clearTimeout(deadlineTimer);
    signal.removeEventListener("abort", onExternalAbort);
    state.finishedAt = new Date(this.now()).toISOString();
    if (deadlineReached) {
      state.status = "timed_out";
      state.errorMessage = `Run reached configured deadline (${state.config.maxDurationMinutes}m); checkpoints saved and remaining work stopped.`;
      logger.log("orchestrator", "run_timed_out", { completedSteps: state.completedSteps });
    } else if (signal.aborted) {
      state.status = "stopped";
      state.cancellationRequested = true;
      state.errorMessage = "Workflow run was cancelled.";
      logger.log("orchestrator", "run_cancelled", { completedSteps: state.completedSteps });
    } else if (omegaOutput?.status === "failed") {
      state.status = "failed";
      state.errorMessage = omegaOutput.statusReason ?? "Omega workflow failed.";
      state.failedOperations = [
        ...(state.failedOperations ?? []),
        { stage: state.currentStep, reason: state.errorMessage }
      ];
      logger.log("orchestrator", "run_failed", {
        error: state.errorMessage,
        currentStep: state.currentStep,
        completedSteps: state.completedSteps
      });
      this.ensureReportOnFailure(state, logger);
    } else {
      state.status = "completed";
      state.currentStep = "output";
      if (!state.completedSteps.includes("output")) {
        state.completedSteps = [...state.completedSteps, "output"];
      }
      const finishedMs = Date.parse(state.finishedAt);
      logger.log("orchestrator", "run_completed", {
        status: "completed",
        completedSteps: state.completedSteps,
        reportId: state.reportId ?? null,
        issuesDiscovered: state.issuesDiscovered,
        fixesProposed: state.fixesProposed,
        testsPassed: state.testsPassed,
        testsFailed: state.testsFailed,
        qualityGateStatus: state.qualityGateStatus,
        pendingPullRequests: state.pendingPullRequests,
        durationMs: Number.isFinite(startedMs) && Number.isFinite(finishedMs) ? finishedMs - startedMs : 0
      });
    }
    state.cancellationRequested = signal.aborted;
    this.saveRunState(state);
    this.saveCheckpointFile(state);

    emitActivity(
      state,
      "orchestrator",
      state.status === "completed" ? "succeeded" : state.status === "stopped" ? "stopped" : "failed",
      `Night Shift run ${state.status}.`,
      { status: state.status, reportId: state.reportId }
    );
    this.saveRunState(state);
    this.saveCheckpointFile(state);
    this.releaseRun(state, runId);
  }

  private releaseRun(state: WorkflowRunState, runId: string): void {
    if (this.repoLocks.get(state.repositoryId) === runId) {
      this.repoLocks.delete(state.repositoryId);
    }
    this.inFlight.delete(runId);
  }

  private ensureReportOnFailure(state: WorkflowRunState, logger: RunLogger): void {
    if (state.reportId) {
      return;
    }
    try {
      const report = buildMorningReport({
        runId: state.id,
        repositoryFullName: state.repositoryFullName,
        startedAt: state.startedAt,
        finishedAt: state.finishedAt ?? new Date(this.now()).toISOString(),
        branchName: state.branchName,
        decisions: state.decisions ?? [],
        selectedTasks: state.selectedTasks ?? [],
        activeTask: state.activeTaskId
          ? state.decisions.find((d) => d.taskId === state.activeTaskId) ?? null
          : null,
        coding: state.codingResult ?? null,
        testing: state.testResult ?? null,
        quality: state.qualityResult ?? null,
        prInfo: state.prInfo ?? null,
        tirionAttempts: state.tirionAttempts ?? [],
        failedOperations: [...(state.failedOperations ?? [])],
        recoveredOperations: [...(state.recoveredOperations ?? [])],
        humanInterventions: [...(state.humanInterventions ?? [])],
        restarts: state.restarts,
        logsPath: logger.filePath
      });
      this.persistReport(report);
      state.reportId = report.id;
      logger.log("reporter", "morning_report_written", {
        reportId: report.id,
        failureRecovery: true,
        failedOperations: report.failedOperations?.length ?? 0
      });
    } catch (error) {
      logger.log("reporter", "report_failed", {
        reason: error instanceof Error ? error.message : String(error)
      });
    }
  }

  private persistReport(report: MorningReport): void {
    this.stateStore.saveMorningReport(report);
    const markdown = renderMorningReportMarkdown(report);
    mkdirSync(this.reportsDir, { recursive: true });
    writeFileSync(path.join(this.reportsDir, `${report.id}.md`), markdown, "utf8");
  }

  private buildWorkflowDependencies(
    state: WorkflowRunState,
    logger: RunLogger,
    signal: AbortSignal,
    providerEnv: Record<string, string> = this.tirionProviderEnv
  ): WorkflowStepDependencies {
    const deps: WorkflowStepDependencies = {
      resolveRepository: async (runState) => this.resolveRepositoryInfo(runState),
      ensureWorkspace: async (owner, repo) => {
        const repoInfo = await this.resolveRepositoryInfo(state);
        return ensureWorkspaceRepository({
          repositoryFullName: `${owner}/${repo}`,
          workspaceRoot: this.workspaceRoot,
          repoAllowlist: this.repoAllowlist,
          ...(this.workspacePathAllowlist ? { pathAllowlist: this.workspacePathAllowlist } : {}),
          defaultBranch: repoInfo.defaultBranch
        });
      },
      listOpenIssues: async (owner, repo) => {
        if (!this.github || typeof this.github.listOpenIssues !== "function") {
          return [];
        }
        const result = await this.github.listOpenIssues(owner, repo, { page: 1, pageSize: 50 });
        return result.items;
      },
      createTirionWorker: (workspacePath) => {
        if (this.tirionWorkerFactory) {
          return this.tirionWorkerFactory(workspacePath);
        }
        return new TirionWorker({
          tirionBin: this.tirionCliPath,
          targetRepoPath: workspacePath,
          allowlist: [workspacePath],
          timeoutSeconds: this.tirionTimeoutSeconds,
          maxAttempts: this.tirionMaxAttempts,
          inheritEnv: this.tirionInheritEnv,
          providerEnv
        });
      },
      prClientFactory: (owner, repo) => {
        if (this.prClientFactory) {
          return this.prClientFactory(owner, repo);
        }
        return new GitHubPrClient({
          ...(this.githubToken ? { token: this.githubToken } : {}),
          owner,
          repo
        });
      },
      saveReport: (report) => {
        this.persistReport(report);
      },
      logsPath: logger.filePath,
      log: (agent, event, fields) => {
        logger.log(agent, event, fields ?? {});
      },
      activity: (agent, status, message, details) => {
        emitActivity(state, agent, status, message, details);
      },
      now: () => new Date(this.now()),
      signal,
      sonarqubeFreeTier: this.sonarqubeFreeTier
    };

    if (this.sonarqube && typeof this.sonarqube.fetchFindings === "function") {
      deps.listSonarFindings = async (projectKey, branch) => {
        const result = await this.sonarqube!.fetchFindings({
          projectKey,
          branch,
          page: 1,
          pageSize: 50
        });
        return result.items;
      };
      if (typeof this.sonarqube.getQualityGateStatus === "function") {
        deps.getSonarQualityGate = async (projectKey, branch) => {
          return this.sonarqube!.getQualityGateStatus({ projectKey, branch });
        };
      }
    }

    return deps;
  }

  private async resolveRepositoryInfo(state: WorkflowRunState): Promise<WorkflowRepositoryInfo> {
    const connection =
      this.stateStore.getRepositoryById(state.repositoryId) ??
      this.stateStore.getRepositoryByFullName(state.repositoryFullName);
    if (connection) {
      return {
        owner: connection.owner,
        repo: connection.name,
        defaultBranch: connection.defaultBranch || "main",
        ...(connection.sonarQube?.projectKey
          ? { sonarProjectKey: connection.sonarQube.projectKey }
          : {}),
        ...(connection.sonarQube?.organization
          ? { organization: connection.sonarQube.organization }
          : {})
      };
    }
    const [owner = "", repo = ""] = state.repositoryFullName.split("/");
    return { owner, repo, defaultBranch: "main" };
  }

  // ------------------------------------------------------------------
  // Persistence helpers
  // ------------------------------------------------------------------

  private saveRunState(state: WorkflowRunState): void {
    const runs = this.stateStore.listNightShiftRuns();
    const index = runs.findIndex((r) => r.id === state.id);
    const publicRun = toPublicRun(state);
    if (index >= 0) {
      runs[index] = publicRun;
    } else {
      runs.push(publicRun);
    }
    this.stateStore.saveNightShiftRuns(runs);
  }

  private saveCheckpointFile(state: WorkflowRunState): void {
    this.checkpointStore.saveStateSnapshot(state.id, state);
    if (!state.checkpoint) {
      return;
    }
    this.checkpointStore.saveCheckpoint(state.id, {
      workflowRunId: state.id,
      superstep: state.checkpoint.superstep,
      phase: state.checkpoint.phase,
      completedNodeIds: state.checkpoint.completedNodeIds,
      nextNodeIds: state.checkpoint.nextNodeIds,
      savedAt: state.checkpoint.savedAt
    });
  }

  private loadRunState(runId: string): WorkflowRunState | null {
    const snapshot = this.checkpointStore.loadStateSnapshot<WorkflowRunState>(runId);
    if (snapshot) {
      return withStateDefaults(snapshot);
    }

    const publicRuns = this.stateStore.listNightShiftRuns();
    const publicRun = publicRuns.find((r) => r.id === runId);
    if (!publicRun) {
      return null;
    }
    const state: WorkflowRunState = withStateDefaults({
      ...publicRun,
      runId: publicRun.id,
      id: publicRun.id,
      status: publicRun.status as WorkflowRunState["status"],
      completedSteps: [],
      currentStep: "start",
      restarts: 0,
      resumedFromStep: null,
      cancellationRequested: false,
      maxRetries: 3,
      retryCount: 0,
      lastFailure: null,
      updatedAt: publicRun.startedAt,
      discoveredIssues: [],
      rawIssues: [],
      decisions: [],
      selectedTasks: []
    });
    const atomic = this.checkpointStore.loadCheckpoint(runId);
    if (atomic) {
      state.currentStep = atomic.nextNodeIds[0] ?? "output";
      const validSteps: WorkflowStepName[] = [
        "start",
        "scout",
        "analyze",
        "coding",
        "testing",
        "quality",
        "publish",
        "report",
        "output"
      ];
      state.completedSteps = atomic.completedNodeIds.filter((id): id is WorkflowStepName =>
        (validSteps as string[]).includes(id)
      );
      state.checkpoint = atomic;
      if (atomic.completedNodeIds.length > 0) {
        state.restarts = 1;
      }
    }
    return state;
  }

  private findActiveRunForRepository(repositoryId: string): NightShiftRun | null {
    const runs = this.stateStore.listNightShiftRuns();
    const active = runs.filter(
      (r) =>
        r.repositoryId === repositoryId &&
        (r.status === "queued" || r.status === "running" || r.status === "recovering")
    );
    return active.length > 0 ? (active[0] ?? null) : null;
  }

  listRunsForRepository(repositoryId: string): WorkflowRun[] {
    return this.listRuns().filter((r) => r.repositoryId === repositoryId);
  }

  hasActiveRun(repositoryId: string): boolean {
    return this.findActiveRunForRepository(repositoryId) !== null;
  }

  setClock(now: () => number): void {
    this.now = now;
  }

  close(): void {
    for (const { controller } of this.inFlight.values()) {
      controller.abort();
    }
    this.inFlight.clear();
    this.repoLocks.clear();
    this.checkpointStore.close();
  }
}

function emitActivity(
  state: WorkflowRunState,
  agent: AgentRole,
  status: AgentStageStatus,
  message: string,
  details?: Record<string, unknown>
): void {
  const event: AgentActivityEvent = {
    id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    runId: state.id,
    timestamp: new Date().toISOString(),
    agent,
    status,
    message,
    ...(details ? { details } : {})
  };
  state.activities.push(event);
}
