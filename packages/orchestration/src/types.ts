import type {
  AgentActivityEvent,
  CheckpointSummary,
  MaintenanceTaskKind,
  NightShiftConfig,
  NightShiftStatus,
  OperationNote,
  QualityGateStatus,
  TirionAttemptSummary
} from "@reponight/shared";
import type {
  CodingAgentOutput,
  IssueDecision,
  PolicyIssue,
  QualityAgentOutput,
  TestingAgentOutput
} from "@reponight/agents";

export interface PullRequestLite {
  number: number;
  url: string;
  isDraft: boolean;
  headBranch: string;
  baseBranch: string;
  createdNow: boolean;
}
export type { CheckpointSummary } from "@reponight/shared";

/**
 * A workflow step name. These are stable across resumes and used for
 * idempotent checkpoint-based execution.
 */
export type WorkflowStepName =
  | "start"
  | "scout"
  | "analyze"
  | "coding"
  | "testing"
  | "quality"
  | "publish"
  | "report"
  | "output";

/**
 * Extended status values used by the durable workflow engine.
 * Maps 1:1 to NightShiftStatus for the public API surface.
 */
export type WorkflowRunStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "stopped"
  | "timed_out"
  | "recovering";

/**
 * Internal workflow run state persisted alongside the public NightShiftRun.
 * Carries workflow-specific fields (completedSteps, currentStep, restarts)
 * that enable idempotent resume without re-executing completed steps.
 */
export interface WorkflowRunState {
  /** Persistent workflow run id (used as the Omega threadId and checkpoint key). */
  runId: string;
  id: string;
  repositoryId: string;
  repositoryFullName: string;
  branchName: string;
  status: WorkflowRunStatus;
  config: NightShiftConfig;
  startedAt: string;
  finishedAt?: string;
  deadlineAt?: string;
  issuesDiscovered: number;
  fixesProposed: number;
  testsPassed: number;
  testsFailed: number;
  pendingPullRequests: number;
  qualityGateStatus: QualityGateStatus;
  checkpoint?: CheckpointSummary;
  activities: AgentActivityEvent[];
  reportId?: string;
  errorMessage?: string;
  /** Workflow steps already completed; used for idempotent resume. */
  completedSteps: string[];
  /** The next step to execute on resume. */
  currentStep: string;
  /** Number of times this run has been resumed after interruption. */
  restarts: number;
  /** The step execution was interrupted from, if any. */
  resumedFromStep?: string | null;
  /** Max retry attempts for failed steps. */
  maxRetries: number;
  /** Number of retry attempts already consumed on the current step. */
  retryCount: number;
  /** Set when cancellation has been requested; steps check this and stop. */
  cancellationRequested: boolean;
  /** Step-level failure classification for the most recent failure. */
  lastFailure?: FailureClassification | null;
  updatedAt: string;
  /** Discovered issues from read-only scouting (GitHub + SonarQube). */
  discoveredIssues: Array<{
    id: string;
    source: "github" | "sonarqube";
    title: string;
    risk: "low" | "medium" | "high";
    reason: string;
  }>;
  /** Raw scouted issues used by the analyst (survives resume via full state snapshot). */
  rawIssues?: PolicyIssue[];
  /** Analyst decisions, one per discovered issue. */
  decisions: IssueDecision[];
  /** Active task selected for a bounded unattended edit. */
  activeTaskId?: string | null;
  /** Local workspace path for the isolated branch. */
  workspacePath?: string | null;
  /** Optional daemon identifier owning a persistent maintenance branch across cycles. */
  daemonId?: string;
  /** Issue IDs already attempted/deferred at daemon level so cycles never repeat them. */
  skipIssueIds?: string[];
  /** Files modified and locally verified by earlier cycles on the same daemon branch. */
  priorChangedFiles?: string[];
  /** Base commit the isolated branch was created from. */
  baseCommit?: string | null;
  /** Coding agent result (Tirion CLI). */
  codingResult?: CodingAgentOutput | null;
  /** Testing agent result. */
  testResult?: TestingAgentOutput | null;
  /** Quality agent result (SonarQube quality gate). */
  qualityResult?: QualityAgentOutput | null;
  /** Draft pull request created by the publisher, if any. */
  prInfo?: PullRequestLite | null;
  /** All Tirion attempts recorded during this run. */
  tirionAttempts?: TirionAttemptSummary[];
  /** Failed operations recorded for the morning report. */
  failedOperations?: OperationNote[];
  /** Operations recovered after an interruption. */
  recoveredOperations?: OperationNote[];
  /** Items that require human attention. */
  humanInterventions?: OperationNote[];
  /** Tasks selected for automation after risk classification and planning. */
  selectedTasks: Array<{
    id: string;
    title: string;
    source: "github" | "sonarqube";
    automated: boolean;
    reason: string;
    risk?: "low" | "medium" | "high";
    decision?: "AUTO_FIX" | "HUMAN_REVIEW" | "SKIP";
    expectedFiles?: string[];
    requiredChecks?: string[];
  }>;
}

/**
 * A public-facing projection of a workflow run, compatible with NightShiftRun.
 */
export interface WorkflowRun {
  id: string;
  repositoryId: string;
  repositoryFullName: string;
  branchName: string;
  status: NightShiftStatus;
  config: NightShiftConfig;
  startedAt: string;
  finishedAt?: string;
  deadlineAt?: string;
  issuesDiscovered: number;
  fixesProposed: number;
  testsPassed: number;
  testsFailed: number;
  pendingPullRequests: number;
  qualityGateStatus: QualityGateStatus;
  checkpoint?: CheckpointSummary;
  activities: AgentActivityEvent[];
  reportId?: string;
  errorMessage?: string;
}

/**
 * Classification of a workflow step failure, used to decide retry vs. terminal failure.
 */
export interface FailureClassification {
  category: "transient" | "permanent" | "external" | "timeout" | "cancelled";
  retryable: boolean;
  reason: string;
}

/**
 * A durable schedule definition. Persisted to runs/schedules.json.
 */
export interface Schedule {
  id: string;
  repositoryId: string;
  repositoryFullName: string;
  cronExpression: string;
  timezone: string;
  taskTypes: MaintenanceTaskKind[];
  maxFixes: number;
  maxDurationMinutes: number;
  enabled: boolean;
  lastRunAt?: string | null;
  nextRunAt?: string | null;
  createdAt: string;
  updatedAt: string;
  /** Policy for recovering schedules missed while the process was down. */
  misfirePolicy: "run-missed" | "skip-missed";
}

/**
 * Input to create a workflow run.
 */
export interface CreateWorkflowRunInput {
  repositoryId: string;
  repositoryFullName: string;
  taskTypes?: MaintenanceTaskKind[];
  maxFixes?: number;
  maxDurationMinutes?: number;
  daemonId?: string;
  branchName?: string;
  skipIssueIds?: string[];
  priorChangedFiles?: string[];
}

/**
 * Result of starting/resuming a workflow run.
 */
export interface WorkflowRunResult {
  runId: string;
  status: WorkflowRunStatus;
  resumed: boolean;
  checkpoint?: CheckpointSummary;
}

/**
 * Snapshot of a persisted Omega checkpoint for API consumption.
 */
export interface PersistedCheckpoint {
  workflowRunId: string;
  superstep: number;
  phase: string;
  completedNodeIds: string[];
  nextNodeIds: string[];
  savedAt: string;
  state?: unknown;
}

/**
 * Options for creating a schedule.
 */
export interface CreateScheduleInput {
  repositoryId: string;
  repositoryFullName: string;
  cronExpression: string;
  timezone: string;
  taskTypes?: MaintenanceTaskKind[];
  maxFixes?: number;
  maxDurationMinutes?: number;
  misfirePolicy?: "run-missed" | "skip-missed";
}

/**
 * Options for updating a schedule.
 */
export interface UpdateScheduleInput {
  cronExpression?: string;
  timezone?: string;
  taskTypes?: MaintenanceTaskKind[];
  maxFixes?: number;
  maxDurationMinutes?: number;
  enabled?: boolean;
  misfirePolicy?: "run-missed" | "skip-missed";
}

/**
 * A scheduled run that was generated (deduplicated by scheduleId::taskId::epochId).
 */
export interface ScheduledRunRecord {
  scheduleId: string;
  taskId: string;
  epochId: string;
  runId: string;
  scheduledAt: string;
}

/**
 * The result of evaluating whether a schedule is due to run.
 */
export interface ScheduleDueResult {
  due: boolean;
  nextRunAt: string | null;
  reason: string;
}

/**
 * Classification helper: categorize an error into a failure classification.
 */
export function classifyFailure(error: unknown): FailureClassification {
  if (error instanceof Error) {
    const message = error.message.toLowerCase();
    if (message.includes("abort") || message.includes("cancel")) {
      return {
        category: "cancelled",
        retryable: false,
        reason: error.message
      };
    }
    if (
      message.includes("timeout") ||
      message.includes("timed out") ||
      message.includes("etimedout")
    ) {
      return { category: "timeout", retryable: true, reason: error.message };
    }
    if (
      message.includes("econnrefused") ||
      message.includes("econnreset") ||
      message.includes("enotfound") ||
      message.includes("502") ||
      message.includes("503") ||
      message.includes("504")
    ) {
      return {
        category: "transient",
        retryable: true,
        reason: error.message
      };
    }
    return { category: "permanent", retryable: false, reason: error.message };
  }
  return {
    category: "permanent",
    retryable: false,
    reason: String(error)
  };
}

/**
 * Validate a cron expression (5-field standard cron).
 * Supports asterisk, step values, ranges, lists, and single values.
 */
export function isValidCronExpression(expression: string): boolean {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) {
    return false;
  }
  const ranges: Array<{ min: number; max: number }> = [
    { min: 0, max: 59 },
    { min: 0, max: 23 },
    { min: 1, max: 31 },
    { min: 1, max: 12 },
    { min: 0, max: 6 }
  ];

  return fields.every((field, index) => {
    const range = ranges[index];
    if (!range) {
      return false;
    }
    const { min, max } = range;
    const parts = field.split(",");
    return parts.every((part) => {
      if (part === "*") {
        return true;
      }
      if (part.startsWith("*/")) {
        const step = Number(part.slice(2));
        return Number.isInteger(step) && step >= 1;
      }
      if (part.includes("-")) {
        const [startRaw, endRaw] = part.split("-");
        const start = Number(startRaw);
        const end = Number(endRaw);
        if (!Number.isInteger(start) || !Number.isInteger(end)) {
          return false;
        }
        return (
          start >= min &&
          end <= max &&
          start <= end
        );
      }
      const value = Number(part);
      return Number.isInteger(value) && value >= min && value <= max;
    });
  });
}

/**
 * Compute the next occurrence of a cron expression in a given timezone,
 * starting from `from` (exclusive). Returns null if not computable.
 * Uses Intl.DateTimeFormat for timezone-aware wall-clock arithmetic.
 */
export function nextCronOccurrence(
  expression: string,
  timezone: string,
  from: Date
): Date | null {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) {
    return null;
  }
  const [minuteField = "*", hourField = "*", domField = "*", monthField = "*", dowField = "*"] = fields;

  // Start at the next whole minute strictly after `from` and search forward ~366 days.
  const startMs = Math.floor(from.getTime() / 60_000) * 60_000 + 60_000;
  const maxIterations = 366 * 24 * 60;

  for (let offset = 0; offset <= maxIterations; offset++) {
    const candidate = new Date(startMs + offset * 60_000);
    const parts = getZonedParts(candidate, timezone);
    if (!parts) {
      return null;
    }
    if (
      cronFieldMatches(minuteField, parts.minute, 0, 59) &&
      cronFieldMatches(hourField, parts.hour, 0, 23) &&
      cronFieldMatches(domField, parts.dayOfMonth, 1, 31) &&
      cronFieldMatches(monthField, parts.month, 1, 12) &&
      cronFieldMatches(dowField, parts.weekday, 0, 6)
    ) {
      return candidate;
    }
  }
  return null;
}

function getZonedParts(
  date: Date,
  timezone: string
): { minute: number; hour: number; dayOfMonth: number; month: number; weekday: number } | null {
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour12: false,
      minute: "2-digit",
      hour: "2-digit",
      day: "2-digit",
      month: "2-digit",
      weekday: "short"
    });
    const parts = formatter.formatToParts(date);
    const lookup = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    const weekdayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const hourRaw = Number(lookup("hour"));
    return {
      minute: Number(lookup("minute")),
      hour: hourRaw === 24 ? 0 : hourRaw,
      dayOfMonth: Number(lookup("day")),
      month: Number(lookup("month")),
      weekday: Math.max(0, weekdayNames.indexOf(lookup("weekday")))
    };
  } catch {
    return null;
  }
}

function cronFieldMatches(field: string, value: number, min: number, max: number): boolean {
  if (field === "*") {
    return true;
  }
  if (field.startsWith("*/")) {
    const step = Number(field.slice(2));
    return Number.isInteger(step) && step > 0 && (value - min) % step === 0;
  }
  if (field.includes(",")) {
    return field.split(",").some((part) => cronFieldMatches(part, value, min, max));
  }
  if (field.includes("-")) {
    const [startRaw, endRaw] = field.split("-");
    const start = Number(startRaw);
    const end = Number(endRaw);
    if (!Number.isInteger(start) || !Number.isInteger(end)) {
      return false;
    }
    return value >= start && value <= end;
  }
  const n = Number(field);
  return Number.isInteger(n) && n >= min && n <= max && n === value;
}

/**
 * Format a date as ISO string in the given timezone for epoch bucketing.
 */
export function toIsoInTimezone(date: Date, timezone: string): string {
  return new Date(date.toLocaleString("en-US", { timeZone: timezone })).toISOString();
}

/**
 * Build an epoch bucket id for a schedule run (scheduleId::taskId::epochId).
 * epochId is the date in the schedule's timezone (YYYY-MM-DD).
 */
export function buildEpochId(
  scheduleId: string,
  taskId: string,
  date: Date,
  timezone: string
): string {
  const iso = toIsoInTimezone(date, timezone);
  const epochId = iso.slice(0, 10); // YYYY-MM-DD
  return `${scheduleId}::${taskId}::${epochId}`;
}
