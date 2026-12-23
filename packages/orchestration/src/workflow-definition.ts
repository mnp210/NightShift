import {
  defineWorkflow,
  inputStep,
  outputStep,
  toolStep,
  type OmegaWorkflow
} from "@future-agi/omega-core";
import { tool } from "@future-agi/omega-sdk";
import type { JsonObject } from "@future-agi/omega-core";
import type {
  AgentRole,
  AgentStageStatus,
  GitHubIssueSummary,
  MaintenanceTaskKind,
  MorningReport,
  OperationNote,
  SonarQubeFinding,
  SonarQubeQualityGateResult
} from "@reponight/shared";
import type { PullRequestInfo } from "@reponight/integrations";
import {
  buildMorningReport,
  renderMorningReportMarkdown,
  runAnalystAgent,
  runCodingAgent,
  runQualityAgent,
  runScoutAgent,
  runTestingAgent,
  type CodingWorkerLike
} from "@reponight/agents";
import {
  commitChangesOnFixBranch,
  detectRepoCheckScripts,
  getChangedFiles,
  prepareIsolatedBranch,
  pushFixBranch,
  validateTirionCodingOutcome
} from "@reponight/integrations";
import type { WorkflowRunState, WorkflowStepName } from "./types.js";

export const REPONIGHT_WORKFLOW_ID = "reponight-night-shift-v1";

export interface NightShiftWorkflowInput {
  runId: string;
  repositoryId: string;
  repositoryFullName: string;
  taskTypes: MaintenanceTaskKind[];
  maxFixes: number;
  maxDurationMinutes: number;
  resumed?: boolean;
  startedAt: string;
}

export interface WorkflowRepositoryInfo {
  owner: string;
  repo: string;
  defaultBranch: string;
  sonarProjectKey?: string;
  organization?: string;
}

export interface WorkflowStepDependencies {
  resolveRepository: (state: WorkflowRunState) => Promise<WorkflowRepositoryInfo>;
  ensureWorkspace: (owner: string, repo: string) => Promise<{ workspacePath: string }>;
  listOpenIssues: (owner: string, repo: string) => Promise<GitHubIssueSummary[]>;
  listSonarFindings?: (projectKey: string, branch?: string) => Promise<SonarQubeFinding[]>;
  getSonarQualityGate?: (
    projectKey: string,
    branch?: string
  ) => Promise<SonarQubeQualityGateResult>;
  createTirionWorker: (workspacePath: string) => CodingWorkerLike;
  prClientFactory: (owner: string, repo: string) => {
    ensureDraftPr(options: {
      repoPath: string;
      headBranch: string;
      baseBranch: string;
      title: string;
      body: string;
    }): Promise<PullRequestInfo>;
  };
  saveReport: (report: MorningReport, markdown: string) => void;
  logsPath: string;
  log: (agent: string, event: string, fields?: Record<string, unknown>) => void;
  activity: (agent: AgentRole, status: AgentStageStatus, message: string, details?: Record<string, unknown>) => void;
  now: () => Date;
  signal: AbortSignal;
  /** When true, SonarQube Cloud Free only supports the default branch. */
  sonarqubeFreeTier?: boolean;
}

function ensureNotCancelled(state: WorkflowRunState, signal: AbortSignal): void {
  if (signal.aborted || state.cancellationRequested) {
    throw new Error("Workflow cancelled.");
  }
}

/**
 * Builds the Omega workflow graph for a RepoNight night shift run.
 *
 * Steps map 1:1 to agent responsibilities:
 *   start -> scout -> analyze -> coding -> testing -> quality -> publish -> report -> output
 * Every step is idempotent via `completedSteps`, and every completion persists a full
 * atomic state snapshot so an interrupted process can resume without repeating work.
 */
export function createNightShiftWorkflow(
  state: WorkflowRunState,
  deps: WorkflowStepDependencies,
  onStepCompleted?: (
    completedStep: WorkflowStepName,
    nextStep: WorkflowStepName,
    patch: Partial<WorkflowRunState>
  ) => void | Promise<void>
): OmegaWorkflow {
  const markStep = async (
    completedStep: WorkflowStepName,
    nextStep: WorkflowStepName,
    patch: Partial<WorkflowRunState> = {}
  ): Promise<void> => {
    if (!state.completedSteps.includes(completedStep)) {
      state.completedSteps.push(completedStep);
    }
    state.currentStep = nextStep;
    Object.assign(state, patch);
    await onStepCompleted?.(completedStep, nextStep, patch);
  };

  const activeDecision = () =>
    state.activeTaskId
      ? state.decisions.find((decision) => decision.taskId === state.activeTaskId) ?? null
      : null;

  const rawIssues = () =>
    state.rawIssues && state.rawIssues.length > 0
      ? state.rawIssues
      : state.discoveredIssues.map((issue) => ({
          id: issue.id,
          source: issue.source,
          title: issue.title,
          message: issue.reason
        }));

  // ------------------------------------------------------------------
  // Step 1: start — validate repo allowlist and prepare isolated branch
  // ------------------------------------------------------------------
  const startTool = tool({
    name: "reponight_start",
    description: "Validate repository, resolve local workspace, and create an isolated branch.",
    inputSchema: { runId: "string" },
    execute: async (): Promise<JsonObject> => {
      if (state.completedSteps.includes("start")) {
        return { skipped: true, workspacePath: state.workspacePath ?? null };
      }
      ensureNotCancelled(state, deps.signal);
      deps.activity("orchestrator", "running", "Start step: validating repository and workspace.");
      const repoInfo = await deps.resolveRepository(state);
      const { workspacePath } = await deps.ensureWorkspace(repoInfo.owner, repoInfo.repo);
      const branchName = state.branchName.startsWith("reponight/")
        ? state.branchName
        : `reponight/night-shift/${state.id}`;
      const prepared = await prepareIsolatedBranch({
        repoPath: workspacePath,
        branchName,
        baseBranch: repoInfo.defaultBranch,
        ...(state.baseCommit ? { expectedBaseCommit: state.baseCommit } : {})
      });
      deps.log("orchestrator", "branch_prepared", {
        repository: state.repositoryFullName,
        branch: prepared.branch,
        baseCommit: prepared.baseCommit,
        reused: prepared.reused
      });
      deps.activity("orchestrator", "succeeded", `Isolated branch '${prepared.branch}' ready.`);
      await markStep("start", "scout", {
        workspacePath,
        baseCommit: prepared.baseCommit,
        branchName: prepared.branch
      });
      deps.log("orchestrator", "handoff", { from: "orchestrator", to: "scout" });
      return { skipped: false, workspacePath, branch: prepared.branch };
    }
  });

  // ------------------------------------------------------------------
  // Step 2: scout — discover GitHub issues and SonarQube findings
  // ------------------------------------------------------------------
  const scoutTool = tool({
    name: "reponight_scout",
    description: "Scout agent: read-only discovery of GitHub issues and SonarQube findings.",
    inputSchema: { runId: "string" },
    execute: async (): Promise<JsonObject> => {
      if (state.completedSteps.includes("scout")) {
        return { skipped: true, count: state.discoveredIssues.length };
      }
      ensureNotCancelled(state, deps.signal);
      deps.activity("scout", "running", "Scouting GitHub issues and SonarQube findings (read-only).");
      const repoInfo = await deps.resolveRepository(state);
      const sonarProjectKey = repoInfo.sonarProjectKey;
      const sonarBranch = deps.sonarqubeFreeTier
        ? repoInfo.defaultBranch
        : state.branchName || repoInfo.defaultBranch;
      const scout = await runScoutAgent({
        listIssues: () => deps.listOpenIssues(repoInfo.owner, repoInfo.repo),
        ...(sonarProjectKey && deps.listSonarFindings
          ? {
              listSonarFindings: () =>
                deps.listSonarFindings!(sonarProjectKey, sonarBranch)
            }
          : {})
      });
      const failedOperations: OperationNote[] = [...(state.failedOperations ?? [])];
      for (const error of scout.errors) {
        failedOperations.push({ stage: "scout", reason: error });
        deps.log("scout", "discovery_error", { error });
      }
      const discoveredIssues = scout.issues.map((issue) => ({
        id: issue.id,
        source: issue.source,
        title: issue.title,
        risk: "medium" as const,
        reason: issue.message
      }));
      deps.log("scout", "issues_fetched", {
        total: scout.issues.length,
        githubCount: scout.githubCount,
        sonarCount: scout.sonarCount,
        errors: scout.errors,
        sonarBranch,
        sonarBranchScoped: !deps.sonarqubeFreeTier
      });
      deps.activity(
        "scout",
        "succeeded",
        `Discovered ${scout.issues.length} item(s) (${scout.githubCount} GitHub, ${scout.sonarCount} SonarQube).`
      );
      await markStep("scout", "analyze", {
        discoveredIssues,
        rawIssues: scout.issues,
        issuesDiscovered: scout.issues.length,
        failedOperations
      });
      deps.log("scout", "handoff", { from: "scout", to: "analyst", count: scout.issues.length });
      return {
        skipped: false,
        count: scout.issues.length,
        githubCount: scout.githubCount,
        sonarCount: scout.sonarCount,
        errors: scout.errors
      };
    }
  });

  // ------------------------------------------------------------------
  // Step 3: analyze — deterministic risk classification, select LOW tasks
  // ------------------------------------------------------------------
  const analyzeTool = tool({
    name: "reponight_analyze",
    description: "Analyst agent: classify risk deterministically and select bounded LOW-risk tasks.",
    inputSchema: { runId: "string" },
    execute: async (): Promise<JsonObject> => {
      if (state.completedSteps.includes("analyze")) {
        return { skipped: true, activeTaskId: state.activeTaskId ?? null };
      }
      ensureNotCancelled(state, deps.signal);
      deps.activity("analyst", "running", "Classifying discovered issues by risk.");
      const issues = rawIssues();
      const requiredChecks = state.workspacePath ? detectRepoCheckScripts(state.workspacePath) : [];
      const analyst = runAnalystAgent({
        issues,
        maxFixes: state.config.maxFixes,
        hasExistingTests: requiredChecks.length > 0,
        requiredChecks,
        ...(state.workspacePath ? { repoPath: state.workspacePath } : {}),
        ...(state.skipIssueIds && state.skipIssueIds.length > 0
          ? { skipIssueIds: state.skipIssueIds }
          : {})
      });
      const riskById = new Map(analyst.decisions.map((decision) => [decision.taskId, decision.risk]));
      const discoveredIssues = state.discoveredIssues.map((issue) => ({
        ...issue,
        risk: riskById.get(issue.id) ?? "medium"
      }));
      const selectedTasks = analyst.selectedTasks.map((task) => ({
        id: task.taskId,
        title: task.title,
        source: task.source,
        automated: task.automated,
        reason: task.reason,
        risk: task.risk,
        decision: task.decision,
        expectedFiles: task.expectedFiles,
        requiredChecks: task.requiredChecks
      }));
      const failedOperations = [...(state.failedOperations ?? [])];
      deps.log("analyst", "issues_classified", {
        total: analyst.decisions.length,
        selected: analyst.selectedCount,
        deferred: analyst.deferredCount,
        policyRejected: analyst.policyRejectedCount,
        activeTaskId: analyst.activeTask?.taskId ?? null,
        decisions: analyst.selectedTasks.map((task) => ({
          taskId: task.taskId,
          risk: task.risk,
          decision: task.decision,
          automated: task.automated,
          reason: task.reason
        }))
      });
      deps.activity(
        "analyst",
        "succeeded",
        `Selected ${analyst.selectedCount}, deferred ${analyst.deferredCount}, policy-rejected ${analyst.policyRejectedCount}. Active task: ${analyst.activeTask?.taskId ?? "none"}.`
      );
      await markStep("analyze", "coding", {
        discoveredIssues,
        decisions: analyst.decisions,
        selectedTasks,
        activeTaskId: analyst.activeTask?.taskId ?? null,
        fixesProposed: analyst.selectedCount,
        failedOperations
      });
      deps.log("analyst", "handoff", {
        from: "analyst",
        to: analyst.activeTask ? "coding" : "reporter",
        activeTaskId: analyst.activeTask?.taskId ?? null
      });
      return {
        skipped: false,
        accepted: analyst.acceptedCount,
        rejected: analyst.rejectedCount,
        activeTaskId: analyst.activeTask?.taskId ?? null
      };
    }
  });

  // ------------------------------------------------------------------
  // Step 4: coding — invoke Tirion CLI on the isolated branch
  // ------------------------------------------------------------------
  const codingTool = tool({
    name: "reponight_coding",
    description: "Coding agent: invoke Tirion CLI for the approved LOW-risk task.",
    inputSchema: { runId: "string" },
    execute: async (): Promise<JsonObject> => {
      if (state.completedSteps.includes("coding")) {
        return { skipped: true, ok: state.codingResult?.result?.ok ?? false };
      }
      ensureNotCancelled(state, deps.signal);
      const decision = activeDecision();
      if (!decision || !state.workspacePath) {
        deps.log("coding", "coding_skipped", { reason: "No eligible LOW-risk task selected." });
        await markStep("coding", "testing", { codingResult: null });
        deps.log("coding", "handoff", { from: "coding", to: "testing", skipped: true });
        return { skipped: true };
      }
      const issue = rawIssues().find((candidate) => candidate.id === decision.taskId);
      if (!issue) {
        deps.log("coding", "coding_failed", { reason: "Selected issue missing from scouting state." });
        await markStep("coding", "testing", {
          codingResult: {
            attempted: false,
            result: null,
            attempts: [],
            attemptsUsed: 0,
            error: "Selected issue missing from scouting state."
          }
        });
        return { skipped: false, ok: false };
      }

      deps.activity("coding", "running", `Invoking Tirion CLI for ${decision.taskId}.`);
      deps.log("coding", "tirion_started", {
        taskId: decision.taskId,
        file: decision.expectedFiles[0] ?? null,
        branch: state.branchName,
        workspacePath: state.workspacePath
      });
      const worker = deps.createTirionWorker(state.workspacePath);
      const coding = await runCodingAgent({
        issue,
        decision,
        worker,
        signal: deps.signal,
        onAttempt: (attempt, attemptResult) => {
          deps.log("coding", "tirion_attempt_finished", {
            attempt,
            ok: attemptResult.ok,
            outcome: attemptResult.outcome,
            exitCode: attemptResult.exitCode,
            timedOut: attemptResult.timedOut,
            sessionId: attemptResult.sessionId
          });
        }
      });
      // Strictly validate coding outcome against actual git changed files (never trust exit code 0 alone).
      const failedOperations = [...(state.failedOperations ?? [])];
      if (coding.result) {
        const allChangedFiles = await getChangedFiles(state.workspacePath, state.baseCommit ?? null);
        const priorSet = new Set(state.priorChangedFiles ?? []);
        const currentCycleChangedFiles = allChangedFiles.filter((file) => !priorSet.has(file));
        const validation = validateTirionCodingOutcome({
          result: coding.result,
          changedFiles: currentCycleChangedFiles,
          expectedFiles: decision.expectedFiles
        });
        if (!validation.ok) {
          const reason = validation.reasons.join(" ");
          coding.result = { ...coding.result, ok: false, outcome: coding.result.ok ? "validation_failed" : coding.result.outcome };
          coding.error = coding.error ? `${coding.error} (${reason})` : reason;
          failedOperations.push({ stage: "coding", reason });
        }
      } else if (coding.error) {
        failedOperations.push({ stage: "coding", reason: coding.error });
      }
      const tirionAttempts = [...(state.tirionAttempts ?? []), ...coding.attempts];
      deps.log("coding", "tirion_finished", {
        attempted: coding.attempted,
        ok: coding.result?.ok ?? false,
        outcome: coding.result?.outcome ?? "error",
        attemptsUsed: coding.attemptsUsed,
        sessionId: coding.result?.sessionId ?? null,
        error: coding.error ?? null
      });
      deps.activity(
        "coding",
        coding.result?.ok ? "succeeded" : "failed",
        coding.result?.ok
          ? `Tirion completed (session ${coding.result.sessionId ?? "n/a"}).`
          : `Tirion did not complete: ${coding.error ?? coding.result?.outcome ?? "error"}.`
      );
      await markStep("coding", "testing", { codingResult: coding, tirionAttempts, failedOperations });
      deps.log("coding", "handoff", {
        from: "coding",
        to: "testing",
        ok: coding.result?.ok ?? false
      });
      return { skipped: false, ok: coding.result?.ok ?? false };
    }
  });

  // ------------------------------------------------------------------
  // Step 5: testing — execute repository checks and allowlist validation
  // ------------------------------------------------------------------
  const testingTool = tool({
    name: "reponight_testing",
    description: "Testing agent: execute repository tests and validate changed files.",
    inputSchema: { runId: "string" },
    execute: async (): Promise<JsonObject> => {
      if (state.completedSteps.includes("testing")) {
        return { skipped: true, passed: state.testResult?.passed ?? false };
      }
      ensureNotCancelled(state, deps.signal);
      const decision = activeDecision();
      const codingOk = Boolean(state.codingResult?.result?.ok);
      if (!decision || !codingOk || !state.workspacePath) {
        deps.log("testing", "testing_skipped", {
          reason: !decision
            ? "No active task."
            : !codingOk
              ? "Coding step did not complete cleanly."
              : "Workspace unavailable."
        });
        await markStep("testing", "quality", { testResult: null, testsPassed: 0, testsFailed: 0 });
        deps.log("testing", "handoff", { from: "testing", to: "quality", skipped: true });
        return { skipped: true, passed: false };
      }

      deps.activity("testing", "running", "Running repository tests and changed-file checks.");
      const testing = await runTestingAgent({
        repoPath: state.workspacePath,
        expectedFiles: decision.expectedFiles,
        ...(state.priorChangedFiles && state.priorChangedFiles.length > 0
          ? { priorChangedFiles: state.priorChangedFiles }
          : {}),
        requiredChecks: decision.requiredChecks,
        baseCommit: state.baseCommit ?? null
      });
      const failedOperations = [...(state.failedOperations ?? [])];
      if (!testing.passed) {
        const reason =
          testing.error ??
          testing.summary?.reasons.join("; ") ??
          "Local checks did not pass.";
        failedOperations.push({ stage: "testing", reason });
        deps.log("testing", "testing_failed", { reasons: testing.summary?.reasons ?? [reason] });
      }
      const testsPassed = testing.testsExecuted.filter((test) => test.passed > 0).length;
      const testsFailed = testing.testsExecuted.filter((test) => test.failed > 0).length;
      deps.log("testing", "tests_executed", {
        passed: testing.passed,
        changedFiles: testing.summary?.changedFiles ?? [],
        commands: testing.testsExecuted,
        reasons: testing.summary?.reasons ?? []
      });
      deps.activity(
        "testing",
        testing.passed ? "succeeded" : "failed",
        testing.passed
          ? `Tests passed (${testing.summary?.changedFiles.length ?? 0} changed file(s)).`
          : `Tests rejected the change: ${testing.error ?? testing.summary?.reasons.join("; ") ?? "failed"}.`
      );
      await markStep("testing", "quality", {
        testResult: testing,
        testsPassed,
        testsFailed,
        failedOperations
      });
      deps.log("testing", "handoff", {
        from: "testing",
        to: "quality",
        passed: testing.passed
      });
      return { skipped: false, passed: testing.passed };
    }
  });

  // ------------------------------------------------------------------
  // Step 6: quality — evaluate SonarQube Cloud quality gate (fail-closed)
  // ------------------------------------------------------------------
  const qualityTool = tool({
    name: "reponight_quality",
    description: "Quality agent: evaluate SonarQube Cloud quality gate.",
    inputSchema: { runId: "string" },
    execute: async (): Promise<JsonObject> => {
      if (state.completedSteps.includes("quality")) {
        return { skipped: true, status: state.qualityResult?.status ?? "NOT_CONFIGURED" };
      }
      ensureNotCancelled(state, deps.signal);
      deps.activity("quality", "running", "Checking SonarQube Cloud quality gate.");
      const repoInfo = await deps.resolveRepository(state);
      const sonarBranch = deps.sonarqubeFreeTier
        ? repoInfo.defaultBranch
        : state.branchName || repoInfo.defaultBranch;
      const quality = await runQualityAgent({
        ...(repoInfo.sonarProjectKey ? { projectKey: repoInfo.sonarProjectKey } : {}),
        ...(repoInfo.sonarProjectKey && deps.getSonarQualityGate
          ? {
              getQualityGate: (projectKey: string) =>
                deps.getSonarQualityGate!(projectKey, sonarBranch)
            }
          : {}),
        evaluatedBranch: sonarBranch,
        branchScoped: !deps.sonarqubeFreeTier
      });
      const failedOperations = [...(state.failedOperations ?? [])];
      if (quality.error) {
        failedOperations.push({ stage: "quality", reason: quality.error });
      }
      deps.log("quality", "quality_gate_checked", {
        projectKey: repoInfo.sonarProjectKey ?? null,
        status: quality.status,
        passed: quality.passed,
        conditions: quality.conditions.length,
        summary: quality.summary,
        branch: sonarBranch,
        branchScoped: !deps.sonarqubeFreeTier
      });
      deps.activity(
        "quality",
        quality.passed ? "succeeded" : "failed",
        `Quality gate: ${quality.status}.`
      );
      await markStep("quality", "publish", {
        qualityResult: quality,
        qualityGateStatus: quality.status,
        failedOperations
      });
      deps.log("quality", "handoff", {
        from: "quality",
        to: quality.passed ? "publisher" : "reporter",
        status: quality.status
      });
      return { skipped: false, status: quality.status };
    }
  });

  // ------------------------------------------------------------------
  // Step 7: publish — commit, push, and open a draft PR only if verified
  // ------------------------------------------------------------------
  const publishTool = tool({
    name: "reponight_publish",
    description: "Publish verified changes as a draft pull request for human review (never merge).",
    inputSchema: { runId: "string" },
    execute: async (): Promise<JsonObject> => {
      if (state.completedSteps.includes("publish")) {
        return { skipped: true, prUrl: state.prInfo?.url ?? null };
      }
      ensureNotCancelled(state, deps.signal);
      const decision = activeDecision();
      const codingOk = Boolean(state.codingResult?.result?.ok);
      const testsPassed = Boolean(state.testResult?.passed);
      const qualityPassed = Boolean(state.qualityResult?.passed);
      const changedFiles = state.testResult?.summary?.changedFiles ?? [];
      const eligible = Boolean(
        decision && state.workspacePath && codingOk && testsPassed && qualityPassed && changedFiles.length > 0
      );

      if (!eligible) {
        const reasons: string[] = [];
        if (!decision) reasons.push("no active task");
        if (!codingOk) reasons.push("coding did not complete cleanly");
        if (!testsPassed) reasons.push("tests did not pass");
        if (!qualityPassed) reasons.push(`quality gate is ${state.qualityResult?.status ?? "NOT_CONFIGURED"}`);
        if (changedFiles.length === 0) reasons.push("no changed files");
        const reason = `Publish blocked: ${reasons.join("; ")}.`;
        deps.log("publisher", "publication_blocked", { reasons });
        deps.activity("orchestrator", "skipped", reason);
        const humanInterventions = [...(state.humanInterventions ?? [])];
        if (decision && codingOk && testsPassed) {
          humanInterventions.push({ stage: "publish", reason });
        }
        await markStep("publish", "report", { prInfo: null, pendingPullRequests: 0, humanInterventions });
        deps.log("publisher", "handoff", { from: "publisher", to: "reporter", published: false });
        return { skipped: true, published: false, reason };
      }

      deps.activity("orchestrator", "running", "Committing verified change and opening a draft PR.");
      try {
        const repoInfo = await deps.resolveRepository(state);
        const commit = await commitChangesOnFixBranch({
          repoPath: state.workspacePath!,
          branch: state.branchName,
          message: `fix: ${decision!.title} [reponight ${state.id}]`
        });
        await pushFixBranch(state.workspacePath!, state.branchName);
        const prClient = deps.prClientFactory(repoInfo.owner, repoInfo.repo);
        const prTitle = `fix: ${decision!.title}`;
        const gateScope =
          state.qualityResult?.branchScoped === false
            ? `main branch (${state.qualityResult?.evaluatedBranch ?? repoInfo.defaultBranch}); SonarQube Cloud Free does not analyze feature branches`
            : state.qualityResult?.evaluatedBranch
              ? `branch ${state.qualityResult.evaluatedBranch}`
              : "working branch";
        const prBody = [
          `Automated maintenance change prepared by **RepoNight** (run \`${state.id}\`).`,
          "",
          `- Task: \`${decision!.taskId}\` (${decision!.risk} risk)`,
          `- Rationale: ${decision!.reason}`,
          `- Changed files: ${changedFiles.join(", ")}`,
          `- Tirion session: \`${state.codingResult?.result?.sessionId ?? "n/a"}\``,
          `- Tests: passed`,
          `- SonarQube quality gate (${gateScope}): \`${state.qualityResult?.status ?? "UNKNOWN"}\``,
          "",
          "_Draft pull request awaiting human review. RepoNight never auto-merges._"
        ].join("\n");
        const prInfo = await prClient.ensureDraftPr({
          repoPath: state.workspacePath!,
          headBranch: state.branchName,
          baseBranch: repoInfo.defaultBranch,
          title: prTitle,
          body: prBody
        });
        deps.log("publisher", "draft_pr_created", {
          prNumber: prInfo.number,
          prUrl: prInfo.url,
          branch: state.branchName,
          commitSha: commit.commitSha,
          createdNow: prInfo.createdNow
        });
        deps.activity("orchestrator", "succeeded", `Draft PR ready for human review: ${prInfo.url}`);
        await markStep("publish", "report", { prInfo, pendingPullRequests: 1 });
        deps.log("publisher", "handoff", { from: "publisher", to: "reporter", published: true });
        return { skipped: false, prNumber: prInfo.number, prUrl: prInfo.url };
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        const failedOperations = [...(state.failedOperations ?? []), { stage: "publish", reason }];
        const humanInterventions = [...(state.humanInterventions ?? []), { stage: "publish", reason }];
        deps.log("publisher", "publish_failed", { reason });
        deps.activity("orchestrator", "failed", `Publish failed: ${reason}`);
        await markStep("publish", "report", {
          prInfo: null,
          pendingPullRequests: 0,
          failedOperations,
          humanInterventions
        });
        deps.log("publisher", "handoff", { from: "publisher", to: "reporter", published: false });
        return { skipped: false, published: false, error: reason };
      }
    }
  });

  // ------------------------------------------------------------------
  // Step 8: report — Reporter Agent writes the honest morning report
  // ------------------------------------------------------------------
  const reportTool = tool({
    name: "reponight_report",
    description: "Reporter agent: generate the morning report from verified execution facts.",
    inputSchema: { runId: "string" },
    execute: async (): Promise<JsonObject> => {
      if (state.completedSteps.includes("report")) {
        return { skipped: true, reportId: state.reportId ?? null };
      }
      deps.activity("reporter", "running", "Writing the morning report.");
      const finishedAt = deps.now().toISOString();
      const report = buildMorningReport({
        runId: state.id,
        repositoryFullName: state.repositoryFullName,
        startedAt: state.startedAt,
        finishedAt,
        branchName: state.branchName,
        decisions: state.decisions ?? [],
        selectedTasks: state.selectedTasks ?? [],
        activeTask: activeDecision(),
        coding: state.codingResult ?? null,
        testing: state.testResult ?? null,
        quality: state.qualityResult ?? null,
        prInfo: state.prInfo ?? null,
        tirionAttempts: state.tirionAttempts ?? [],
        failedOperations: [...(state.failedOperations ?? [])],
        recoveredOperations: [...(state.recoveredOperations ?? [])],
        humanInterventions: [...(state.humanInterventions ?? [])],
        restarts: state.restarts,
        logsPath: deps.logsPath
      });
      const markdown = renderMorningReportMarkdown(report);
      deps.saveReport(report, markdown);
      deps.log("reporter", "morning_report_written", {
        reportId: report.id,
        issuesFixed: report.issuesFixedCount,
        failedOperations: report.failedOperations?.length ?? 0,
        humanInterventions: report.humanInterventionRequired.length,
        qualityGate: report.sonarQubeGateStatus
      });
      deps.activity("reporter", "succeeded", `Morning report generated: ${report.id}.`);
      await markStep("report", "output", { reportId: report.id, finishedAt, qualityGateStatus: report.sonarQubeGateStatus });
      deps.log("reporter", "handoff", { from: "reporter", to: "orchestrator", reportId: report.id });
      return { skipped: false, reportId: report.id, issuesFixed: report.issuesFixedCount };
    }
  });

  return defineWorkflow({
    id: REPONIGHT_WORKFLOW_ID,
    name: "RepoNight Night Shift",
    description:
      "Durable night shift orchestration: Scout -> Analyst -> Coding (Tirion) -> Testing -> Quality -> Publisher -> Reporter.",
    steps: [
      inputStep("input"),
      toolStep("start", startTool, { arguments: { runId: state.runId } }),
      toolStep("scout", scoutTool, { arguments: { runId: state.runId } }),
      toolStep("analyze", analyzeTool, { arguments: { runId: state.runId } }),
      toolStep("coding", codingTool, { arguments: { runId: state.runId } }),
      toolStep("testing", testingTool, { arguments: { runId: state.runId } }),
      toolStep("quality", qualityTool, { arguments: { runId: state.runId } }),
      toolStep("publish", publishTool, { arguments: { runId: state.runId } }),
      toolStep("report", reportTool, { arguments: { runId: state.runId } }),
      outputStep("output")
    ]
  });
}
