import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  FileWorkflowRunStore,
  createWorkflowCheckpointer,
  defineWorkflow,
  inputStep,
  outputStep,
  toolStep,
  type JsonObject,
} from "@future-agi/omega-core";
import {
  createOmega,
  tool,
} from "@future-agi/omega-sdk";
import type { AppConfig } from "../config/index.js";
import { collectSecretsFromConfig } from "../config/index.js";
import {
  createCodeJanitorAgents,
  createModelProvider,
  planIssuesDeterministically,
  verifyFixDeterministically,
} from "../agents/index.js";
import {
  GitHubPrClient,
  commitChangesOnFixBranch,
  createOrSwitchFixBranch,
  detectRepoCheckScripts,
  ensureSafeBranchStart,
  pushFixBranch,
  resolveGitHubRepo,
  runLocalVerificationChecks,
} from "../integrations/github/index.js";
import { SonarMcpAdapter } from "../integrations/sonar/index.js";
import { TirionWorker } from "../integrations/tirion/index.js";
import { JsonlLogger, formatIsoTimestampWithOffset } from "../logging/index.js";
import { writeMorningReport } from "../reports/index.js";
import {
  CheckpointStore,
  WORKFLOW_ID,
  createInitialCheckpoint,
} from "../state/index.js";
import type {
  CheckpointState,
  LocalCheckSummary,
  PullRequestInfo,
  SonarGateResult,
  SonarIssue,
  VerificationResult,
  WorkflowStepName,
} from "../types/index.js";

export type SonarClientLike = Pick<
  SonarMcpAdapter,
  "fetchOpenIssues" | "getQualityGateStatus" | "close"
>;

export type TirionClientLike = Pick<TirionWorker, "runFixWithRetry" | "maxAttempts">;

export type GitOperationsLike = {
  ensureSafeBranchStart: typeof ensureSafeBranchStart;
  createOrSwitchFixBranch: typeof createOrSwitchFixBranch;
  detectRepoCheckScripts: typeof detectRepoCheckScripts;
  runLocalVerificationChecks: typeof runLocalVerificationChecks;
  commitChangesOnFixBranch: typeof commitChangesOnFixBranch;
  pushFixBranch: typeof pushFixBranch;
};

export type PrClientLike = Pick<
  GitHubPrClient,
  "findExistingPr" | "ensureDraftPr" | "markReadyForReview"
>;

export type WorkflowDependencies = {
  sonar?: SonarClientLike;
  tirion?: TirionClientLike;
  git?: GitOperationsLike;
  prClient?: PrClientLike;
  onBeforeStep?: (step: WorkflowStepName, state: CheckpointState) => Promise<void> | void;
  onAfterStep?: (step: WorkflowStepName, state: CheckpointState) => Promise<void> | void;
};

export type RunNightShiftOptions = {
  config: AppConfig;
  runId?: string;
  resume?: boolean;
  deps?: WorkflowDependencies;
};

export type RunNightShiftResult = {
  checkpoint: CheckpointState;
  reportPath: string;
  logPath: string;
  resumed: boolean;
};

export function generateRunId(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    "-",
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join("");
  return `run-${stamp}`;
}

function ensureLocalOmegaStoreKey(stateDir: string): void {
  if (process.env.OMEGA_STORE_KEY?.trim()) {
    return;
  }
  const omegaHome = process.env.OMEGA_HOME?.trim() || path.join(stateDir, ".omega");
  process.env.OMEGA_HOME = omegaHome;
  const keyPath = path.join(omegaHome, "store.key");
  if (fs.existsSync(keyPath)) {
    const existing = fs.readFileSync(keyPath, "utf8").trim();
    if (existing) {
      process.env.OMEGA_STORE_KEY = existing;
      return;
    }
  }
  fs.mkdirSync(omegaHome, { recursive: true });
  const generated = crypto.randomBytes(32).toString("base64");
  const tmpPath = `${keyPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, `${generated}\n`, "utf8");
  fs.renameSync(tmpPath, keyPath);
  process.env.OMEGA_STORE_KEY = generated;
}

export async function runNightShiftCycle(
  options: RunNightShiftOptions,
): Promise<RunNightShiftResult> {
  const { config } = options;
  const checkpointStore = new CheckpointStore(config.stateDir);
  const secrets = collectSecretsFromConfig(config);

  let state: CheckpointState;
  let resumed = false;

  if (options.resume) {
    const existing = options.runId
      ? checkpointStore.load(options.runId)
      : checkpointStore.loadLatest();
    if (!existing) {
      const freshId = options.runId ?? generateRunId();
      state = createInitialCheckpoint(freshId);
      checkpointStore.save(state);
    } else if (
      existing.status === "COMPLETED" ||
      existing.status === "SKIPPED"
    ) {
      const reportPath = writeMorningReport({
        reportsDir: config.reportsDir,
        checkpoint: existing,
        events: new JsonlLogger(config.runsDir, existing.runId, secrets).readAll(),
        sonarProjectKey: config.sonarQubeProjectKey,
        repoPath: config.targetRepoPath,
      });
      return {
        checkpoint: existing,
        reportPath,
        logPath: new JsonlLogger(config.runsDir, existing.runId, secrets).filePath,
        resumed: false,
      };
    } else {
      resumed = true;
      state = checkpointStore.save({
        ...existing,
        status: "RUNNING",
        restarts: existing.restarts + 1,
        resumedFromStep: existing.currentStep,
        error: null,
      });
    }
  } else {
    const runId = options.runId ?? generateRunId();
    const existing = checkpointStore.load(runId);
    if (existing && existing.status === "RUNNING") {
      resumed = true;
      state = checkpointStore.save({
        ...existing,
        restarts: existing.restarts + 1,
        resumedFromStep: existing.currentStep,
        error: null,
      });
    } else {
      state = createInitialCheckpoint(runId);
      checkpointStore.save(state);
    }
  }

  const logger = new JsonlLogger(config.runsDir, state.runId, secrets);

  const sonar: SonarClientLike =
    options.deps?.sonar ??
    new SonarMcpAdapter({
      url: config.sonarQubeMcpUrl,
      token: config.sonarQubeToken,
      organization: config.sonarQubeOrg,
      projectKey: config.sonarQubeProjectKey,
    });

  const tirion: TirionClientLike =
    options.deps?.tirion ??
    new TirionWorker({
      tirionBin: config.tirionBin,
      targetRepoPath: config.targetRepoPath,
      allowlist: config.targetRepoAllowlist,
      timeoutSeconds: config.tirionTimeoutSeconds,
      maxAttempts: config.maxTirionAttempts,
    });

  const gitOps: GitOperationsLike = options.deps?.git ?? {
    ensureSafeBranchStart,
    createOrSwitchFixBranch,
    detectRepoCheckScripts,
    runLocalVerificationChecks,
    commitChangesOnFixBranch,
    pushFixBranch,
  };

  let prClient = options.deps?.prClient;
  if (!prClient) {
    const slug = await resolveGitHubRepo(
      config.targetRepoPath,
      config.githubOwner,
      config.githubRepo,
    );
    prClient = new GitHubPrClient({
      token: config.githubToken,
      owner: slug?.owner,
      repo: slug?.repo,
    });
  }

  if (resumed) {
    logger.log("orchestrator", "run_resumed", {
      resumedFromStep: state.resumedFromStep,
      completedSteps: state.completedSteps,
      restarts: state.restarts,
    });
  } else {
    logger.log("orchestrator", "run_started", {
      workflowId: state.workflowId,
      targetRepoPath: config.targetRepoPath,
      sonarProjectKey: config.sonarQubeProjectKey,
    });
  }

  const saveStep = async (
    completedStep: WorkflowStepName,
    nextStep: WorkflowStepName,
    patch: Partial<CheckpointState> = {},
  ): Promise<void> => {
    state = checkpointStore.markStepCompleted(state, completedStep, nextStep, patch);
    logger.log("orchestrator", "checkpoint_saved", {
      completedStep,
      nextStep,
      completedSteps: state.completedSteps,
    });
    await options.deps?.onAfterStep?.(completedStep, state);
  };

  const { provider, modelId } = createModelProvider(config);
  const { scout, planner, verifier } = createCodeJanitorAgents({
    modelId,
    sonar,
    branch: config.sonarQubeBranch,
  });

  // Define Omega step tools wired to durable checkpoint state
  const stepStartTool = tool({
    name: "cj_start",
    description: "Verify clean Git state before scanning or editing.",
    inputSchema: { runId: "string" },
    execute: async (): Promise<JsonObject> => {
      if (state.completedSteps.includes("start")) {
        return { skipped: true, baseCommit: state.baseCommit };
      }
      await options.deps?.onBeforeStep?.("start", state);
      const gitState = await gitOps.ensureSafeBranchStart(config.targetRepoPath, {
        resumingBranch: state.branch,
      });
      await saveStep("start", "scan", {
        baseCommit: state.baseCommit ?? gitState.headCommit,
      });
      return { skipped: false, branch: gitState.branch, headCommit: gitState.headCommit };
    },
  });

  const stepScanTool = tool({
    name: "cj_scan",
    description: "Scout fetches OPEN SonarQube issues via read-only MCP.",
    inputSchema: { runId: "string" },
    execute: async () => {
      if (state.completedSteps.includes("scan")) {
        return { skipped: true, count: state.issues?.length ?? 0 };
      }
      await options.deps?.onBeforeStep?.("scan", state);
      const issues: SonarIssue[] = await sonar.fetchOpenIssues({
        branch: config.sonarQubeBranch,
      });
      logger.log("scout", "issues_fetched", { count: issues.length });
      await saveStep("scan", "plan", { issues });
      return { skipped: false, count: issues.length };
    },
  });

  const stepPlanTool = tool({
    name: "cj_plan",
    description: "Planner classifies issues and chooses at most one LOW-risk issue.",
    inputSchema: { runId: "string" },
    execute: async () => {
      if (state.completedSteps.includes("plan")) {
        return {
          skipped: true,
          selectedIssueKey: state.selectedDecision?.issueKey ?? null,
        };
      }
      await options.deps?.onBeforeStep?.("plan", state);
      const requiredChecks = gitOps.detectRepoCheckScripts(config.targetRepoPath);
      const { decisions, selected } = planIssuesDeterministically({
        issues: state.issues ?? [],
        hasExistingTests: requiredChecks.length > 0,
        requiredChecks,
        maxIssuesPerRun: config.maxIssuesPerRun,
      });

      if (selected) {
        logger.log("planner", "issue_selected", {
          issueKey: selected.issueKey,
          risk: selected.risk,
          decision: selected.decision,
          priorityScore: selected.priorityScore,
          reason: selected.reason,
        });
        await saveStep("plan", "branch_created", {
          decisions,
          selectedDecision: selected,
          issueKey: selected.issueKey,
        });
      } else {
        logger.log("planner", "no_eligible_issue", {
          inspected: decisions.length,
          skipped: decisions.filter((d) => d.decision === "SKIP").length,
          humanReview: decisions.filter((d) => d.decision === "HUMAN_REVIEW").length,
        });
        await saveStep("plan", "report", {
          decisions,
          selectedDecision: null,
          issueKey: null,
          status: "SKIPPED",
        });
      }
      return { skipped: false, selectedIssueKey: selected?.issueKey ?? null };
    },
  });

  const stepBranchTool = tool({
    name: "cj_branch",
    description: "Create or reuse deterministic fix branch for selected issue.",
    inputSchema: { runId: "string" },
    execute: async (): Promise<JsonObject> => {
      if (!state.selectedDecision || state.completedSteps.includes("branch_created")) {
        return { skipped: true, branch: state.branch };
      }
      await options.deps?.onBeforeStep?.("branch_created", state);
      const { branch, baseCommit } = await gitOps.createOrSwitchFixBranch(
        config.targetRepoPath,
        state.selectedDecision.issueKey,
        config.targetBaseBranch,
      );
      logger.log("github", "branch_prepared", {
        branch,
        baseCommit,
        issueKey: state.selectedDecision.issueKey,
      });
      await saveStep("branch_created", "tirion_fix", {
        branch,
        baseCommit,
      });
      return { skipped: false, branch, baseCommit };
    },
  });

  const stepTirionTool = tool({
    name: "cj_tirion",
    description: "Invoke Tirion coding worker headlessly on isolated branch.",
    inputSchema: { runId: "string" },
    execute: async (): Promise<JsonObject> => {
      if (!state.selectedDecision || state.completedSteps.includes("tirion_fix")) {
        return { skipped: true, tirionSessionId: state.tirionSessionId };
      }
      await options.deps?.onBeforeStep?.("tirion_fix", state);
      const selectedIssue = (state.issues ?? []).find(
        (i) => i.key === state.selectedDecision?.issueKey,
      );
      if (!selectedIssue) {
        throw new Error(`Selected issue '${state.selectedDecision.issueKey}' missing from state.`);
      }

      logger.log("tirion", "worker_started", {
        issueKey: selectedIssue.key,
        branch: state.branch,
        startingAttempt: Math.max(1, state.attempt + 1),
      });

      const { result, attemptsUsed } = await tirion.runFixWithRetry({
        issue: selectedIssue,
        decision: state.selectedDecision,
        startingAttempt: Math.max(1, state.attempt + 1),
        onAttempt: (attemptNumber, attemptResult) => {
          state = checkpointStore.save({
            ...state,
            attempt: attemptNumber,
            tirionSessionId: attemptResult.sessionId ?? state.tirionSessionId,
          });
          logger.log("tirion", "worker_attempt_finished", {
            attempt: attemptNumber,
            outcome: attemptResult.outcome,
            exitCode: attemptResult.exitCode,
            timedOut: attemptResult.timedOut,
            sessionId: attemptResult.sessionId,
          });
        },
      });

      logger.log("tirion", "worker_finished", {
        ok: result.ok,
        outcome: result.outcome,
        exitCode: result.exitCode,
        sessionId: result.sessionId,
        attemptsUsed,
      });

      await saveStep("tirion_fix", "verify_local", {
        attempt: attemptsUsed,
        tirionSessionId: result.sessionId,
        tirionResult: result,
      });
      return { skipped: false, ok: result.ok, sessionId: result.sessionId };
    },
  });

  const stepVerifyLocalTool = tool({
    name: "cj_verify_local",
    description: "Run local tests, git diff --check, and changed-file allowlist check.",
    inputSchema: { runId: "string" },
    execute: async () => {
      if (!state.selectedDecision || state.completedSteps.includes("verify_local")) {
        return { skipped: true, passed: state.localChecks?.passed ?? false };
      }
      await options.deps?.onBeforeStep?.("verify_local", state);
      const localChecks: LocalCheckSummary = await gitOps.runLocalVerificationChecks({
        repoPath: config.targetRepoPath,
        expectedFiles: state.selectedDecision.expectedFiles,
        requiredChecks: state.selectedDecision.requiredChecks,
        baseCommit: state.baseCommit,
      });

      logger.log("verifier", "local_checks_finished", {
        passed: localChecks.passed,
        diffClean: localChecks.diffClean,
        changedFiles: localChecks.changedFiles,
        reasons: localChecks.reasons,
      });

      const nextStep: WorkflowStepName =
        state.tirionResult?.ok && localChecks.passed ? "push_and_pr" : "decide_and_publish";

      await saveStep("verify_local", nextStep, { localChecks });
      return { skipped: false, passed: localChecks.passed };
    },
  });

  const stepPushAndPrTool = tool({
    name: "cj_push_and_pr",
    description: "Commit, push branch, and ensure idempotent draft PR exists.",
    inputSchema: { runId: "string" },
    execute: async (): Promise<JsonObject> => {
      if (
        !state.selectedDecision ||
        !state.branch ||
        !state.tirionResult?.ok ||
        !state.localChecks?.passed ||
        state.completedSteps.includes("push_and_pr")
      ) {
        return { skipped: true, prUrl: state.prInfo?.url ?? null };
      }

      await options.deps?.onBeforeStep?.("push_and_pr", state);
      const commitRes = await gitOps.commitChangesOnFixBranch({
        repoPath: config.targetRepoPath,
        issueKey: state.selectedDecision.issueKey,
        branch: state.branch,
      });
      await gitOps.pushFixBranch(config.targetRepoPath, state.branch);

      const prTitle = `fix(sonar): resolve ${state.selectedDecision.issueKey}`;
      const prBody = [
        `Automated maintenance PR prepared by **CodeJanitor**.`,
        "",
        `- SonarQube issue: \`${state.selectedDecision.issueKey}\``,
        `- Risk level: \`${state.selectedDecision.risk}\``,
        `- Rationale: ${state.selectedDecision.reason}`,
        `- Changed files: ${state.localChecks.changedFiles.join(", ")}`,
        `- Tirion session: \`${state.tirionSessionId ?? "n/a"}\``,
        "",
        "_Awaiting SonarQube PR quality-gate verification and human review. CodeJanitor never auto-merges._",
      ].join("\n");

      const prInfo: PullRequestInfo = await prClient!.ensureDraftPr({
        repoPath: config.targetRepoPath,
        headBranch: state.branch,
        baseBranch: config.targetBaseBranch,
        title: prTitle,
        body: prBody,
      });

      logger.log("github", prInfo.createdNow ? "draft_pr_created" : "existing_pr_reused", {
        prNumber: prInfo.number,
        prUrl: prInfo.url,
        branch: state.branch,
        commitSha: commitRes.commitSha,
      });

      await saveStep("push_and_pr", "verify_sonar", { prInfo });
      return { skipped: false, prNumber: prInfo.number, prUrl: prInfo.url };
    },
  });

  const stepVerifySonarTool = tool({
    name: "cj_verify_sonar",
    description: "Read post-fix SonarQube quality-gate status for branch/PR.",
    inputSchema: { runId: "string" },
    execute: async () => {
      if (
        !state.selectedDecision ||
        !state.prInfo ||
        state.completedSteps.includes("verify_sonar")
      ) {
        return { skipped: true, status: state.sonarGate?.status ?? "UNKNOWN" };
      }

      await options.deps?.onBeforeStep?.("verify_sonar", state);
      const sonarGate: SonarGateResult = await sonar.getQualityGateStatus({
        branch: state.branch ?? undefined,
        pullRequest: state.prInfo.number > 0 ? String(state.prInfo.number) : undefined,
      });

      logger.log("verifier", "sonar_gate_checked", {
        status: sonarGate.status,
        conditions: sonarGate.conditions.length,
        prNumber: state.prInfo.number,
      });

      await saveStep("verify_sonar", "decide_and_publish", { sonarGate });
      return { skipped: false, status: sonarGate.status };
    },
  });

  const stepDecideTool = tool({
    name: "cj_decide_and_publish",
    description: "Verifier issues final PASS/REJECT/NEEDS_HUMAN decision and marks PR ready only on PASS.",
    inputSchema: { runId: "string" },
    execute: async () => {
      if (!state.selectedDecision || state.completedSteps.includes("decide_and_publish")) {
        return { skipped: true, decision: state.verification?.decision ?? null };
      }

      await options.deps?.onBeforeStep?.("decide_and_publish", state);
      const verification: VerificationResult = verifyFixDeterministically({
        issueKey: state.selectedDecision.issueKey,
        expectedFiles: state.selectedDecision.expectedFiles,
        tirionResult: state.tirionResult ?? null,
        localChecks: state.localChecks ?? null,
        sonarGate: state.sonarGate ?? null,
        branchMatchesPr: Boolean(
          state.prInfo && state.branch && state.prInfo.headBranch === state.branch,
        ),
      });

      let updatedPr = state.prInfo ?? null;
      if (verification.decision === "PASS" && updatedPr && updatedPr.isDraft) {
        updatedPr = await prClient!.markReadyForReview({
          repoPath: config.targetRepoPath,
          pr: updatedPr,
        });
        logger.log("github", "pr_marked_ready", {
          prNumber: updatedPr.number,
          prUrl: updatedPr.url,
        });
      }

      logger.log("verifier", "verification_decided", {
        issueKey: verification.issueKey,
        decision: verification.decision,
        testsPassed: verification.testsPassed,
        diffClean: verification.diffClean,
        sonarGate: verification.sonarGate,
      });

      const finalStatus =
        verification.decision === "PASS"
          ? "COMPLETED"
          : verification.decision === "NEEDS_HUMAN"
            ? "BLOCKED"
            : "FAILED";

      await saveStep("decide_and_publish", "report", {
        verification,
        prInfo: updatedPr,
        status: finalStatus,
      });
      return { skipped: false, decision: verification.decision };
    },
  });

  const stepReportTool = tool({
    name: "cj_report",
    description: "Write morning Markdown report from checkpoint and JSONL log.",
    inputSchema: { runId: "string" },
    execute: async () => {
      await options.deps?.onBeforeStep?.("report", state);
      if (state.status === "RUNNING") {
        state = checkpointStore.save({
          ...state,
          status: state.selectedDecision ? "COMPLETED" : "SKIPPED",
        });
      }
      const events = logger.readAll();
      const reportPath = writeMorningReport({
        reportsDir: config.reportsDir,
        checkpoint: state,
        events,
        sonarProjectKey: config.sonarQubeProjectKey,
        repoPath: config.targetRepoPath,
      });
      if (!state.completedSteps.includes("report")) {
        state = checkpointStore.markStepCompleted(state, "report", "report");
      }
      logger.log("report", "morning_report_written", {
        reportPath,
        status: state.status,
      });
      await options.deps?.onAfterStep?.("report", state);
      return { reportPath, status: state.status };
    },
  });

  const workflow = defineWorkflow({
    id: WORKFLOW_ID,
    name: "CodeJanitor Night Shift",
    description: "Durable SonarQube -> Planner -> Tirion -> Verifier -> PR maintenance workflow",
    steps: [
      inputStep("input"),
      toolStep("start", stepStartTool, { arguments: { runId: state.runId } }),
      toolStep("scan", stepScanTool, { arguments: { runId: state.runId } }),
      toolStep("plan", stepPlanTool, { arguments: { runId: state.runId } }),
      toolStep("branch_created", stepBranchTool, { arguments: { runId: state.runId } }),
      toolStep("tirion_fix", stepTirionTool, { arguments: { runId: state.runId } }),
      toolStep("verify_local", stepVerifyLocalTool, { arguments: { runId: state.runId } }),
      toolStep("push_and_pr", stepPushAndPrTool, { arguments: { runId: state.runId } }),
      toolStep("verify_sonar", stepVerifySonarTool, { arguments: { runId: state.runId } }),
      toolStep("decide_and_publish", stepDecideTool, { arguments: { runId: state.runId } }),
      toolStep("report", stepReportTool, { arguments: { runId: state.runId } }),
      outputStep("output"),
    ],
  });

  ensureLocalOmegaStoreKey(config.stateDir);

  const omegaStore = new FileWorkflowRunStore(checkpointStore.omegaStorePath);
  const checkpointer = createWorkflowCheckpointer({
    store: omegaStore,
    durability: "sync",
  });

  const app = createOmega({
    providers: [provider],
    agents: [scout, planner, verifier],
  });

  try {
    // Use a threadId scoped to this runId + attempt generation when Omega's own store
    // doesn't conflict with an abrupt SIGKILL leave-behind; our step tools also check
    // CheckpointStore idempotently so completed steps never re-execute.
    const omegaThreadId = `${state.runId}-r${state.restarts}`;
    const workflowOutput = await app.runWorkflow(
      workflow,
      {
        runId: state.runId,
        resumed,
        startedAt: formatIsoTimestampWithOffset(),
      },
      {
        threadId: omegaThreadId,
        checkpointer,
      },
    );

    if (workflowOutput.status === "failed") {
      const failedStepError = workflowOutput.steps.find((s) => s.error)?.error;
      throw new Error(failedStepError || workflowOutput.statusReason || "Omega workflow failed.");
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    state = checkpointStore.save({
      ...state,
      status: "FAILED",
      error: message,
    });
    logger.log("orchestrator", "run_failed", { error: message, step: state.currentStep });
    const reportPath = writeMorningReport({
      reportsDir: config.reportsDir,
      checkpoint: state,
      events: logger.readAll(),
      sonarProjectKey: config.sonarQubeProjectKey,
      repoPath: config.targetRepoPath,
    });
    await sonar.close().catch(() => undefined);
    return {
      checkpoint: state,
      reportPath,
      logPath: logger.filePath,
      resumed,
    };
  }

  await sonar.close().catch(() => undefined);

  const reportPath = writeMorningReport({
    reportsDir: config.reportsDir,
    checkpoint: state,
    events: logger.readAll(),
    sonarProjectKey: config.sonarQubeProjectKey,
    repoPath: config.targetRepoPath,
  });

  return {
    checkpoint: state,
    reportPath,
    logPath: logger.filePath,
    resumed,
  };
}
