import type {
  GitHubIssueSummary,
  MorningReport,
  OperationNote,
  PullRequestSummary,
  QualityGateStatus,
  SonarQubeFinding,
  SonarQubeQualityGateCondition,
  SonarQubeQualityGateResult,
  TaskInvestigationSummary,
  TestExecutionSummary,
  TirionAttemptSummary
} from "@reponight/shared";
import {
  runLocalVerificationChecks,
  type LocalCheckSummary,
  type PullRequestInfo,
  type TirionFixDecision,
  type TirionIssue,
  type TirionRunResult
} from "@reponight/integrations";
import {
  evaluateIssuePolicy,
  isCompanionTestFile,
  isForbiddenFile,
  normalizeRepoPath,
  validateAuthorizedRepoPath,
  type IssueDecision,
  type PolicyIssue
} from "./policy.js";

// ---------------------------------------------------------------------------
// Scout Agent — read-only discovery of GitHub issues and SonarQube findings
// ---------------------------------------------------------------------------

export interface ScoutAgentOutput {
  issues: PolicyIssue[];
  githubCount: number;
  sonarCount: number;
  errors: string[];
}

export async function runScoutAgent(input: {
  listIssues: () => Promise<GitHubIssueSummary[]>;
  listSonarFindings?: () => Promise<SonarQubeFinding[]>;
}): Promise<ScoutAgentOutput> {
  const errors: string[] = [];
  const issues: PolicyIssue[] = [];
  let githubCount = 0;
  let sonarCount = 0;

  try {
    const githubIssues = await input.listIssues();
    githubCount = githubIssues.length;
    for (const issue of githubIssues) {
      issues.push({
        id: `github-${issue.number}`,
        source: "github",
        title: issue.title,
        message: `Open GitHub issue #${issue.number}`,
        labels: issue.labels
      });
    }
  } catch (error) {
    errors.push(`GitHub discovery failed: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (input.listSonarFindings) {
    try {
      const findings = await input.listSonarFindings();
      sonarCount = findings.length;
      for (const finding of findings) {
        const component = finding.component ?? "";
        const filePath = component.includes(":")
          ? component.split(":").slice(1).join(":")
          : component || undefined;
        issues.push({
          id: `sonar-${finding.key}`,
          source: "sonarqube",
          title: finding.message || `${finding.rule} finding`,
          message: finding.message,
          rule: finding.rule,
          severity: finding.severity,
          type: finding.type,
          ...(filePath ? { filePath: normalizeRepoPath(filePath) } : {}),
          ...(finding.line !== undefined ? { line: finding.line } : {})
        });
      }
    } catch (error) {
      errors.push(`SonarQube discovery failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return { issues, githubCount, sonarCount, errors };
}

// ---------------------------------------------------------------------------
// Analyst Agent — deterministic risk classification and bounded task selection
// ---------------------------------------------------------------------------

export interface AnalystAgentOutput {
  decisions: IssueDecision[];
  selectedTasks: IssueDecision[];
  activeTask: IssueDecision | null;
  selectedCount: number;
  deferredCount: number;
  policyRejectedCount: number;
  /** @deprecated Use selectedCount; kept for compatibility with callers expecting analyst counts. */
  acceptedCount: number;
  /** @deprecated Use policyRejectedCount + deferredCount; kept for compatibility. */
  rejectedCount: number;
}

export function runAnalystAgent(input: {
  issues: readonly PolicyIssue[];
  maxFixes: number;
  hasExistingTests: boolean;
  requiredChecks: string[];
  repoPath?: string;
  /** Issue IDs already handled or retry-exhausted in earlier cycles of the same daemon. */
  skipIssueIds?: readonly string[];
}): AnalystAgentOutput {
  const skipSet = new Set(input.skipIssueIds ?? []);
  const ruleCounts = new Map<string, number>();
  for (const issue of input.issues) {
    if (issue.rule) {
      ruleCounts.set(issue.rule, (ruleCounts.get(issue.rule) ?? 0) + 1);
    }
  }

  const decisions = input.issues.map((issue) =>
    evaluateIssuePolicy(issue, {
      hasExistingTests: input.hasExistingTests,
      requiredChecks: [...input.requiredChecks],
      repeatedRuleCount: issue.rule ? (ruleCounts.get(issue.rule) ?? 1) : 1,
      ...(input.repoPath ? { repoPath: input.repoPath } : {})
    })
  );

  const eligible = decisions
    .filter(
      (decision) =>
        decision.decision === "AUTO_FIX" &&
        decision.risk === "low" &&
        !skipSet.has(decision.taskId)
    )
    .sort((a, b) => b.priorityScore - a.priorityScore);

  const maxFixes = Math.max(1, input.maxFixes);
  const chosen = eligible.slice(0, maxFixes);
  const activeTask = chosen[0] ?? null;

  const selectedTasks = decisions.map((decision) => {
    if (decision.decision !== "AUTO_FIX") {
      return { ...decision, automated: false };
    }
    if (skipSet.has(decision.taskId)) {
      return {
        ...decision,
        automated: false,
        decision: "HUMAN_REVIEW" as const,
        risk: "medium" as const,
        reason: "Deferred: already attempted in an earlier daemon cycle (not repeated; awaiting branch-scoped SonarQube verification or human review)."
      };
    }
    if (chosen.includes(decision)) {
      return { ...decision, automated: true };
    }
    return {
      ...decision,
      automated: false,
      decision: "HUMAN_REVIEW" as const,
      risk: "medium" as const,
      reason: `Deferred: maxFixes limit (${maxFixes}) reached for this run.`
    };
  });

  const selectedCount = selectedTasks.filter((task) => task.automated).length;
  const deferredCount = selectedTasks.filter(
    (task) => !task.automated && task.reason.startsWith("Deferred:")
  ).length;
  const policyRejectedCount = selectedTasks.length - selectedCount - deferredCount;

  return {
    decisions,
    selectedTasks,
    activeTask,
    selectedCount,
    deferredCount,
    policyRejectedCount,
    acceptedCount: selectedCount,
    rejectedCount: deferredCount + policyRejectedCount
  };
}

// ---------------------------------------------------------------------------
// Coding Agent — invokes Tirion CLI on the isolated branch
// ---------------------------------------------------------------------------

export interface CodingWorkerLike {
  readonly maxAttempts: number;
  runFixWithRetry(options: {
    issue: TirionIssue;
    decision: TirionFixDecision;
    startingAttempt?: number;
    onAttempt?: (attempt: number, result: TirionRunResult) => void;
    signal?: AbortSignal;
  }): Promise<{ result: TirionRunResult; attemptsUsed: number }>;
}

export interface CodingAgentOutput {
  attempted: boolean;
  result: TirionRunResult | null;
  attempts: TirionAttemptSummary[];
  attemptsUsed: number;
  error?: string;
}

export async function runCodingAgent(input: {
  issue: PolicyIssue;
  decision: IssueDecision;
  worker: CodingWorkerLike;
  signal?: AbortSignal;
  onAttempt?: (attempt: number, result: TirionRunResult) => void;
}): Promise<CodingAgentOutput> {
  const attempts: TirionAttemptSummary[] = [];
  const tirionIssue: TirionIssue = {
    key: input.issue.id,
    rule: input.issue.rule ?? "maintenance",
    message: input.issue.message,
    ...(input.issue.filePath ? { filePath: input.issue.filePath } : {}),
    ...(input.issue.line !== undefined ? { line: input.issue.line } : {}),
    ...(input.issue.severity ? { severity: input.issue.severity } : {}),
    ...(input.issue.type ? { type: input.issue.type } : {})
  };
  const tirionDecision: TirionFixDecision = {
    issueKey: input.decision.taskId,
    decision: input.decision.decision,
    risk: input.decision.risk === "low" ? "LOW" : input.decision.risk === "high" ? "HIGH" : "MEDIUM",
    reason: input.decision.reason,
    expectedFiles: input.decision.expectedFiles,
    requiredChecks: input.decision.requiredChecks
  };

  try {
    const { result, attemptsUsed } = await input.worker.runFixWithRetry({
      issue: tirionIssue,
      decision: tirionDecision,
      ...(input.signal ? { signal: input.signal } : {}),
      onAttempt: (attempt, attemptResult) => {
        attempts.push({
          attempt,
          ok: attemptResult.ok,
          outcome: attemptResult.outcome,
          sessionId: attemptResult.sessionId,
          exitCode: attemptResult.exitCode,
          timedOut: attemptResult.timedOut
        });
        input.onAttempt?.(attempt, attemptResult);
      }
    });
    return {
      attempted: true,
      result,
      attempts,
      attemptsUsed,
      ...(result.ok ? {} : { error: result.stderr || result.outcome })
    };
  } catch (error) {
    return {
      attempted: true,
      result: null,
      attempts,
      attemptsUsed: attempts.length,
      error: error instanceof Error ? error.message : String(error)
    };
  }
}

// ---------------------------------------------------------------------------
// Testing Agent — executes repository checks and enforces changed-file allowlist
// ---------------------------------------------------------------------------

export interface TestingAgentOutput {
  passed: boolean;
  summary: LocalCheckSummary | null;
  testsExecuted: TestExecutionSummary[];
  error?: string;
}

export async function runTestingAgent(input: {
  repoPath: string;
  expectedFiles: readonly string[];
  priorChangedFiles?: readonly string[];
  requiredChecks: readonly string[];
  baseCommit: string | null;
}): Promise<TestingAgentOutput> {
  try {
    const normalizedExpectedFiles: string[] = [];
    for (const expected of input.expectedFiles) {
      const authorized = validateAuthorizedRepoPath({
        repoRoot: input.repoPath,
        filePath: expected
      });
      if (!authorized.valid) {
        return {
          passed: false,
          summary: null,
          testsExecuted: [],
          error: `Repository path authorization failed for expected file '${expected}': ${authorized.reason ?? "invalid path"}.`
        };
      }
      normalizedExpectedFiles.push(authorized.normalized);
    }

    const summary = await runLocalVerificationChecks({
      repoPath: input.repoPath,
      expectedFiles: normalizedExpectedFiles,
      ...(input.priorChangedFiles ? { priorChangedFiles: input.priorChangedFiles } : {}),
      requiredChecks: input.requiredChecks,
      baseCommit: input.baseCommit,
      forbiddenFileCheck: isForbiddenFile,
      isCompanionFile: isCompanionTestFile,
      validateChangedFile: (filePath) => {
        const authorized = validateAuthorizedRepoPath({
          repoRoot: input.repoPath,
          filePath
        });
        return authorized.valid
          ? { valid: true }
          : { valid: false, reason: authorized.reason ?? "invalid path" };
      }
    });
    const testsExecuted: TestExecutionSummary[] = summary.commands.map((command) => ({
      command: `${command.command} ${command.args.join(" ")}`,
      passed: command.passed ? 1 : 0,
      failed: command.passed ? 0 : 1,
      exitCode: command.exitCode ?? -1,
      durationMs: command.durationMs
    }));
    return { passed: summary.passed, summary, testsExecuted };
  } catch (error) {
    return {
      passed: false,
      summary: null,
      testsExecuted: [],
      error: error instanceof Error ? error.message : String(error)
    };
  }
}

// ---------------------------------------------------------------------------
// Quality Agent — evaluates SonarQube Cloud quality gate (fail-closed)
// ---------------------------------------------------------------------------

export interface QualityAgentOutput {
  status: QualityGateStatus;
  passed: boolean;
  summary: string;
  conditions: SonarQubeQualityGateCondition[];
  evaluatedBranch?: string;
  branchScoped?: boolean;
  error?: string;
}

export async function runQualityAgent(input: {
  projectKey?: string;
  getQualityGate?: (projectKey: string) => Promise<SonarQubeQualityGateResult>;
  evaluatedBranch?: string;
  branchScoped?: boolean;
}): Promise<QualityAgentOutput> {
  const branchScoped = input.branchScoped ?? true;
  const scopeText = branchScoped
    ? `Branch-scoped gate${input.evaluatedBranch ? ` for ${input.evaluatedBranch}` : ""}.`
    : `Main-branch quality gate${input.evaluatedBranch ? ` (${input.evaluatedBranch})` : ""} on SonarQube Cloud Free; the working branch is checked by local tests and changed-file checks only.`;
  const scopeFields = {
    ...(input.evaluatedBranch ? { evaluatedBranch: input.evaluatedBranch } : {}),
    branchScoped
  };

  if (!input.projectKey || !input.getQualityGate) {
    return {
      status: "NOT_CONFIGURED",
      passed: false,
      summary: `SonarQube project or token is not configured; quality gate could not be verified. ${scopeText}`,
      conditions: [],
      ...scopeFields
    };
  }
  try {
    const result = await input.getQualityGate(input.projectKey);
    // A main-branch baseline gate on SonarQube Cloud Free must NEVER be reported
    // as proof that an unanalyzed feature branch passed SonarQube verification.
    const branchVerified = branchScoped && result.status === "OK";
    const summary = branchScoped
      ? (result.rawSummary ? `${result.rawSummary} (${scopeText})` : scopeText)
      : `Baseline ${result.status} only — branch-scoped verification unavailable. ${scopeText}`;
    return {
      status: result.status,
      passed: branchVerified,
      summary,
      conditions: result.conditions,
      ...scopeFields
    };
  } catch (error) {
    return {
      status: "NONE",
      passed: false,
      summary: `Quality gate evaluation failed: ${error instanceof Error ? error.message : String(error)} (${scopeText})`,
      conditions: [],
      error: error instanceof Error ? error.message : String(error),
      ...scopeFields
    };
  }
}

// ---------------------------------------------------------------------------
// Reporter Agent — compiles the honest morning report
// ---------------------------------------------------------------------------

export interface ReporterInput {
  runId: string;
  repositoryFullName: string;
  startedAt: string;
  finishedAt: string;
  branchName: string;
  decisions: IssueDecision[];
  selectedTasks?: Array<{
    id: string;
    automated: boolean;
    reason: string;
    risk?: "low" | "medium" | "high";
    decision?: "AUTO_FIX" | "HUMAN_REVIEW" | "SKIP";
  }>;
  activeTask: IssueDecision | null;
  coding: CodingAgentOutput | null;
  testing: TestingAgentOutput | null;
  quality: QualityAgentOutput | null;
  prInfo: PullRequestInfo | null;
  tirionAttempts: TirionAttemptSummary[];
  failedOperations: OperationNote[];
  recoveredOperations: OperationNote[];
  humanInterventions: OperationNote[];
  restarts: number;
  logsPath?: string;
}

export function buildMorningReport(input: ReporterInput): MorningReport {
  const startedMs = Date.parse(input.startedAt);
  const finishedMs = Date.parse(input.finishedAt);
  const durationMs =
    Number.isFinite(startedMs) && Number.isFinite(finishedMs) && finishedMs >= startedMs
      ? finishedMs - startedMs
      : 0;

  const changedFiles = input.testing?.summary?.changedFiles ?? [];
  const codingOk = Boolean(input.coding?.result?.ok);
  const testsPassed = Boolean(input.testing?.passed);
  const qualityPassed = Boolean(input.quality?.passed);
  const fixed = Boolean(input.prInfo) && codingOk && testsPassed && qualityPassed;

  const selectedById = new Map(
    (input.selectedTasks ?? []).map((task) => [task.id, task])
  );
  let issuesSelectedCount = 0;
  let issuesDeferredCount = 0;
  let issuesSkippedByPolicyCount = 0;
  let issuesRejectedAttemptCount = 0;

  const tasksInvestigated: TaskInvestigationSummary[] = input.decisions.map((decision) => {
    const selection = selectedById.get(decision.taskId);
    const isDeferredByAnalyst = Boolean(
      selection && !selection.automated && selection.reason.startsWith("Deferred:")
    );
    const isSelected = selection ? selection.automated : decision.automated;

    let outcome: TaskInvestigationSummary["outcome"];
    let reason = selection?.reason ?? decision.reason;
    if (!decision.automated) {
      issuesSkippedByPolicyCount++;
      outcome = decision.risk === "high" ? "skipped" : "needs_human";
    } else if (isDeferredByAnalyst || !isSelected) {
      issuesDeferredCount++;
      outcome = "skipped";
      reason = selection?.reason ?? "Deferred by maxFixes limit for this run.";
    } else if (decision.taskId !== input.activeTask?.taskId) {
      issuesDeferredCount++;
      outcome = "skipped";
      reason = "Deferred: only one active fix task runs per cycle.";
    } else {
      issuesSelectedCount++;
      if (!codingOk) {
        issuesRejectedAttemptCount++;
        outcome = "failed";
        reason = input.coding?.error ?? "Coding agent did not complete cleanly.";
      } else if (!testsPassed) {
        issuesRejectedAttemptCount++;
        outcome = "failed";
        reason =
          input.testing?.error ??
          input.testing?.summary?.reasons.join("; ") ??
          "Testing agent rejected the change.";
      } else if (!qualityPassed) {
        issuesRejectedAttemptCount++;
        outcome = "needs_human";
        reason =
          input.quality?.branchScoped === false
            ? `Local checks passed, but branch-scoped SonarQube verification is unavailable on SonarQube Cloud Free. ${input.quality.summary}`
            : (input.quality?.summary ?? "SonarQube quality gate did not pass.");
      } else if (!input.prInfo) {
        issuesRejectedAttemptCount++;
        outcome = "needs_human";
        reason = "Publication was blocked; no pull request was created.";
      } else {
        outcome = "fixed";
        reason =
          "Tirion change passed diff validation, local tests, and branch-scoped SonarQube quality gate; draft PR opened for human review.";
      }
    }
    return {
      id: decision.taskId,
      source: decision.source,
      title: decision.title,
      risk: decision.risk,
      outcome,
      reason,
      filesModified: decision.taskId === input.activeTask?.taskId ? changedFiles : []
    };
  });

  const humanIntervention: OperationNote[] = [...input.humanInterventions];
  for (const decision of input.decisions) {
    if (!decision.automated && decision.risk !== "low") {
      humanIntervention.push({
        stage: "analyst",
        reason: `[${decision.risk}] ${decision.title}: ${decision.reason}`
      });
    }
  }
  if (input.activeTask && codingOk && testsPassed && !qualityPassed) {
    humanIntervention.push({
      stage: "quality",
      reason: `Quality gate ${input.quality?.status ?? "UNKNOWN"}: ${input.quality?.summary ?? "not passed"}. Change was not published.`
    });
  }
  if (input.coding?.error && !input.failedOperations.some((note) => note.stage === "coding")) {
    input.failedOperations.push({ stage: "coding", reason: input.coding.error });
  }

  const pullRequestsCreated: PullRequestSummary[] = input.prInfo
    ? [
        {
          number: input.prInfo.number,
          title: `fix: ${input.activeTask?.title ?? "maintenance"}`,
          branch: input.prInfo.headBranch,
          baseBranch: input.prInfo.baseBranch,
          url: input.prInfo.url,
          state: input.prInfo.isDraft ? "draft" : "open",
          merged: false
        }
      ]
    : [];

  const recommendations: string[] = [];
  if (!input.quality || input.quality.status === "NOT_CONFIGURED") {
    recommendations.push("Configure SONARQUBE_TOKEN and a SonarQube project key so quality gates can pass.");
  }
  if (input.failedOperations.length > 0) {
    recommendations.push("Review failed operations in this report and in the run log before the next cycle.");
  }
  const withoutFix = tasksInvestigated.filter((task) => task.outcome !== "fixed").length;
  if (withoutFix > 0 && tasksInvestigated.length > 0) {
    recommendations.push("Review tasks marked needs_human or skipped with a human maintainer.");
  }
  if (recommendations.length === 0) {
    recommendations.push("No action required; review the draft pull request and merge manually if acceptable.");
  }

  return {
    id: input.runId,
    runId: input.runId,
    repositoryFullName: input.repositoryFullName,
    generatedAt: input.finishedAt,
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    durationMs,
    repositoriesInspected: [input.repositoryFullName],
    issuesDiscoveredCount: input.decisions.length,
    issuesSelectedCount,
    issuesDeferredCount,
    issuesSkippedByPolicyCount,
    // Accepted ONLY counts verified fixes that passed coding, tests, quality gate, and PR preparation.
    issuesAccepted: fixed ? 1 : 0,
    // Rejected counts attempted fixes that failed verification/gating (separate from deferred and policy skips).
    issuesRejected: issuesRejectedAttemptCount,
    changesAttempted: input.coding?.attempted ? 1 : 0,
    tasksInvestigated,
    issuesFixedCount: fixed ? 1 : 0,
    filesModified: changedFiles,
    testsExecuted: input.testing?.testsExecuted ?? [],
    sonarQubeGateStatus: input.quality?.status ?? "NOT_CONFIGURED",
    ...(input.quality?.evaluatedBranch ? { sonarQubeGateBranch: input.quality.evaluatedBranch } : {}),
    ...(input.quality?.branchScoped !== undefined
      ? { sonarQubeGateBranchScoped: input.quality.branchScoped }
      : {}),
    pullRequestsCreated,
    failedTasks: input.failedOperations.map((note) => ({
      taskId: input.activeTask?.taskId ?? "run",
      title: `Failed at ${note.stage}`,
      reason: note.reason
    })),
    humanInterventionRequired: humanIntervention.map((note, index) => ({
      taskId: `${note.stage}-${index + 1}`,
      title: `Human attention: ${note.stage}`,
      reason: note.reason
    })),
    tirionAttempts: input.tirionAttempts,
    failedOperations: [...input.failedOperations],
    recoveredOperations: [...input.recoveredOperations],
    recommendations,
    restarts: input.restarts,
    ...(input.logsPath ? { logsPath: input.logsPath } : {})
  };
}

export function renderMorningReportMarkdown(report: MorningReport): string {
  const lines: string[] = [
    `# RepoNight Morning Report — ${report.runId}`,
    "",
    `- Repository: ${report.repositoryFullName}`,
    `- Run ID: ${report.runId}`,
    `- Started: ${report.startedAt ?? "unknown"}`,
    `- Finished: ${report.finishedAt ?? report.generatedAt}`,
    `- Duration (ms): ${report.durationMs ?? 0}`,
    `- Restarts / recoveries: ${report.restarts ?? 0}`,
    `- Logs: ${report.logsPath ?? "runs/<runId>.jsonl"}`,
    "",
    "## Summary",
    `- Repositories inspected: ${(report.repositoriesInspected ?? [report.repositoryFullName]).join(", ")}`,
    `- Issues discovered: ${report.issuesDiscoveredCount ?? report.tasksInvestigated.length}`,
    `- Issues selected (low-risk): ${report.issuesSelectedCount ?? 0}`,
    `- Issues deferred (maxFixes / cap): ${report.issuesDeferredCount ?? 0}`,
    `- Issues skipped by policy (high/medium risk): ${report.issuesSkippedByPolicyCount ?? 0}`,
    `- Changes attempted: ${report.changesAttempted ?? 0}`,
    `- Issues accepted (verified fixes): ${report.issuesAccepted ?? 0}`,
    `- Issues rejected (failed/blocked attempts): ${report.issuesRejected ?? 0}`,
    `- Issues fixed and verified: ${report.issuesFixedCount}`,
    `- Files modified: ${report.filesModified.join(", ") || "none"}`,
    `- SonarQube quality gate: ${report.sonarQubeGateStatus}${report.sonarQubeGateBranch ? ` (${report.sonarQubeGateBranchScoped === false ? `main-branch gate on ${report.sonarQubeGateBranch}; SonarQube Cloud Free does not analyze feature branches, and local tests/diff checks cover the working branch` : `branch ${report.sonarQubeGateBranch}`})` : ""}`,
    "",
    "## Tasks investigated",
    ...(report.tasksInvestigated.length === 0
      ? ["- None."]
      : report.tasksInvestigated.map(
          (task) => `- [${task.risk}] ${task.title} (${task.id}): ${task.outcome} — ${task.reason ?? ""}`
        )),
    "",
    "## Tests executed",
    ...(report.testsExecuted.length === 0
      ? ["- No test commands were executed."]
      : report.testsExecuted.map(
          (test) =>
            `- ${test.command}: ${test.passed > 0 ? "PASS" : "FAIL"} (exit ${test.exitCode}, ${test.durationMs} ms)`
        )),
    "",
    "## Tirion attempts",
    ...(report.tirionAttempts && report.tirionAttempts.length > 0
      ? report.tirionAttempts.map(
          (attempt) =>
            `- Attempt ${attempt.attempt}: outcome=${attempt.outcome}, ok=${attempt.ok}, session=${attempt.sessionId ?? "n/a"}, exit=${attempt.exitCode ?? "null"}`
        )
      : ["- No Tirion attempts were made."]),
    "",
    "## Pull requests",
    ...(report.pullRequestsCreated.length === 0
      ? ["- No pull requests were created."]
      : report.pullRequestsCreated.map(
          (pr) => `- #${pr.number} ${pr.title} (${pr.state}) — ${pr.url}`
        )),
    "",
    "## Failed operations",
    ...(report.failedOperations && report.failedOperations.length > 0
      ? report.failedOperations.map((note) => `- [${note.stage}] ${note.reason}`)
      : ["- None."]),
    "",
    "## Recovered operations",
    ...(report.recoveredOperations && report.recoveredOperations.length > 0
      ? report.recoveredOperations.map((note) => `- [${note.stage}] ${note.reason}`)
      : ["- None."]),
    "",
    "## Human intervention required",
    ...(report.humanInterventionRequired.length === 0
      ? ["- None."]
      : report.humanInterventionRequired.map((item) => `- ${item.title}: ${item.reason}`)),
    "",
    "## Final recommendations",
    ...(report.recommendations && report.recommendations.length > 0
      ? report.recommendations.map((rec) => `- ${rec}`)
      : ["- None."]),
    "",
    "_RepoNight never auto-merges. All changes stay on isolated branches for human review._"
  ];
  return `${lines.join("\n")}\n`;
}
