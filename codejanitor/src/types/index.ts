export type SonarIssue = {
  key: string; // stable Sonar issue ID
  projectKey: string;
  rule: string;
  message: string;
  filePath?: string;
  line?: number;
  severity?: string;
  impact?: string[];
  status: string;
  type?: string;
  tags?: string[];
};

export type RiskLevel = "LOW" | "MEDIUM" | "HIGH";
export type PlannerAction = "AUTO_FIX" | "HUMAN_REVIEW" | "SKIP";

export type FixDecision = {
  issueKey: string;
  decision: PlannerAction;
  risk: RiskLevel;
  reason: string;
  expectedFiles: string[];
  requiredChecks: string[];
  priorityScore?: number;
};

export type VerificationDecision = "PASS" | "REJECT" | "NEEDS_HUMAN";
export type SonarGateStatus = "PASSED" | "FAILED" | "UNKNOWN";

export type VerificationResult = {
  issueKey: string;
  decision: VerificationDecision;
  testsPassed: boolean;
  diffClean: boolean;
  sonarGate: SonarGateStatus;
  evidence: string[];
};

export type WorkflowStepName =
  | "start"
  | "scan"
  | "plan"
  | "branch_created"
  | "tirion_fix"
  | "verify_local"
  | "push_and_pr"
  | "verify_sonar"
  | "decide_and_publish"
  | "report";

export type RunStatus = "RUNNING" | "COMPLETED" | "FAILED" | "BLOCKED" | "SKIPPED";

export type CheckpointState = {
  runId: string;
  workflowId: string;
  completedSteps: WorkflowStepName[];
  currentStep: WorkflowStepName;
  issueKey: string | null;
  branch: string | null;
  baseCommit: string | null;
  tirionSessionId: string | null;
  attempt: number;
  restarts: number;
  resumedFromStep: WorkflowStepName | null;
  status: RunStatus;
  startedAt: string;
  updatedAt: string;
  issues?: SonarIssue[];
  decisions?: FixDecision[];
  selectedDecision?: FixDecision | null;
  tirionResult?: TirionRunResult | null;
  localChecks?: LocalCheckSummary | null;
  prInfo?: PullRequestInfo | null;
  sonarGate?: SonarGateResult | null;
  verification?: VerificationResult | null;
  error?: string | null;
};

export type TirionRunResult = {
  ok: boolean;
  outcome: string;
  sessionId: string | null;
  finalText: string;
  exitCode: number | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  usage?: Record<string, unknown>;
};

export type LocalCheckCommandResult = {
  command: string;
  args: string[];
  exitCode: number | null;
  passed: boolean;
  outputSummary: string;
};

export type LocalCheckSummary = {
  passed: boolean;
  diffClean: boolean;
  changedFiles: string[];
  forbiddenFiles: string[];
  unexpectedFiles: string[];
  commands: LocalCheckCommandResult[];
  reasons: string[];
};

export type PullRequestInfo = {
  number: number;
  url: string;
  isDraft: boolean;
  headBranch: string;
  baseBranch: string;
  createdNow: boolean;
};

export type SonarGateResult = {
  status: SonarGateStatus;
  conditions: Array<{
    metric: string;
    status: string;
    actualValue?: string;
    errorThreshold?: string;
  }>;
  rawSummary: string;
};

export type LogEvent = {
  time: string;
  runId: string;
  agent: "orchestrator" | "scout" | "planner" | "tirion" | "verifier" | "github" | "report";
  event: string;
  [key: string]: unknown;
};
