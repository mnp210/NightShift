import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

export type DaemonIssueOutcome =
  | "locally_verified"
  | "fixed"
  | "failed"
  | "blocked"
  | "needs_human";

export interface DaemonIssueAttempt {
  issueId: string;
  rule?: string;
  filePath?: string;
  attempts: number;
  lastRunId: string;
  lastOutcome: DaemonIssueOutcome;
  lastReason?: string;
  /** Strictly false until a branch-scoped SonarQube analysis verifies the fix. */
  sonarVerified: false;
  changedFiles: string[];
  updatedAt: string;
}

export interface DaemonState {
  schemaVersion: 1;
  daemonId: string;
  repositoryFullName: string;
  branchName: string;
  baseCommit: string | null;
  startedAt: string;
  updatedAt: string;
  cyclesCompleted: number;
  maxAttemptsPerIssue: number;
  accumulatedChangedFiles: string[];
  issueAttempts: Record<string, DaemonIssueAttempt>;
  lastRunId: string | null;
}

export function sanitizeDaemonBranchSegment(daemonId: string): string {
  return daemonId.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "overnight";
}

export function daemonStatePath(dataDir: string, daemonId: string): string {
  return path.join(dataDir, `${daemonId}.daemon-state.json`);
}

export function createInitialDaemonState(options: {
  daemonId: string;
  repositoryFullName: string;
  now?: string;
  maxAttemptsPerIssue?: number;
}): DaemonState {
  const now = options.now ?? new Date().toISOString();
  const branchName = `reponight/daemon/${sanitizeDaemonBranchSegment(options.daemonId)}`;
  return {
    schemaVersion: 1,
    daemonId: options.daemonId,
    repositoryFullName: options.repositoryFullName,
    branchName,
    baseCommit: null,
    startedAt: now,
    updatedAt: now,
    cyclesCompleted: 0,
    maxAttemptsPerIssue: Math.min(Math.max(options.maxAttemptsPerIssue ?? 2, 1), 3),
    accumulatedChangedFiles: [],
    issueAttempts: {},
    lastRunId: null
  };
}

/**
 * Loads persisted daemon state if present and verifies repository + daemon ID
 * ownership so a different repository or daemon can never hijack the branch.
 */
export function loadDaemonState(
  dataDir: string,
  daemonId: string,
  expectedRepositoryFullName: string
): DaemonState | null {
  const target = daemonStatePath(dataDir, daemonId);
  if (!existsSync(target)) {
    return null;
  }
  const parsed = JSON.parse(readFileSync(target, "utf8")) as DaemonState;
  if (parsed.daemonId !== daemonId) {
    throw new Error(
      `Daemon state ownership mismatch: file belongs to '${parsed.daemonId}', expected '${daemonId}'.`
    );
  }
  if (parsed.repositoryFullName.toLowerCase() !== expectedRepositoryFullName.toLowerCase()) {
    throw new Error(
      `Daemon state repository mismatch: '${parsed.repositoryFullName}' != '${expectedRepositoryFullName}'.`
    );
  }
  if (!parsed.branchName.startsWith("reponight/") || parsed.branchName === "main" || parsed.branchName === "master") {
    throw new Error(`Refusing unsafe persisted daemon branch '${parsed.branchName}'.`);
  }
  return {
    ...parsed,
    accumulatedChangedFiles: parsed.accumulatedChangedFiles ?? [],
    issueAttempts: parsed.issueAttempts ?? {}
  };
}

/** Atomically saves daemon state (write temp file, then rename). */
export function saveDaemonState(dataDir: string, state: DaemonState): string {
  mkdirSync(dataDir, { recursive: true });
  const target = daemonStatePath(dataDir, state.daemonId);
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  const payload: DaemonState = { ...state, updatedAt: new Date().toISOString() };
  writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  renameSync(tmp, target);
  return target;
}

/**
 * Returns issue IDs that must not be retried by this daemon:
 * - Any issue already patched and locally verified (`locally_verified`) or fixed (`fixed`).
 * - Any issue whose failed/blocked attempts reached `maxAttemptsPerIssue`.
 */
export function getDaemonSkipIssueIds(state: DaemonState): string[] {
  const skip: string[] = [];
  for (const attempt of Object.values(state.issueAttempts)) {
    if (
      attempt.lastOutcome === "locally_verified" ||
      attempt.lastOutcome === "fixed" ||
      attempt.attempts >= state.maxAttemptsPerIssue
    ) {
      skip.push(attempt.issueId);
    }
  }
  return skip.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export interface DaemonCycleOutcomeInput {
  runId: string;
  baseCommit?: string | null;
  activeTaskId?: string | null;
  activeTaskRule?: string;
  activeTaskFilePath?: string;
  codingAttempted: boolean;
  codingOk: boolean;
  testsPassed: boolean;
  qualityBranchScoped: boolean;
  qualityPassed: boolean;
  prCreated: boolean;
  changedFiles: readonly string[];
  reason?: string;
  now?: string;
}

/**
 * Updates daemon state strictly from verified cycle outcomes.
 * Never sets `sonarVerified` to true without a branch-scoped SonarQube pass.
 */
export function recordDaemonCycleResult(
  state: DaemonState,
  input: DaemonCycleOutcomeInput
): DaemonState {
  const now = input.now ?? new Date().toISOString();
  const baseCommit = state.baseCommit ?? input.baseCommit ?? null;
  const issueAttempts = { ...state.issueAttempts };
  const accumulated = new Set(state.accumulatedChangedFiles);

  if (input.activeTaskId && input.codingAttempted) {
    const prev = issueAttempts[input.activeTaskId];
    let lastOutcome: DaemonIssueOutcome = "failed";
    if (input.codingOk && input.testsPassed) {
      if (input.qualityBranchScoped && input.qualityPassed && input.prCreated) {
        lastOutcome = "fixed";
      } else {
        lastOutcome = "locally_verified";
      }
      for (const file of input.changedFiles) {
        if (file.trim()) accumulated.add(file.trim());
      }
    } else if (input.codingOk && !input.testsPassed) {
      lastOutcome = "failed";
    } else if (input.reason?.toLowerCase().includes("blocked")) {
      lastOutcome = "blocked";
    }

    issueAttempts[input.activeTaskId] = {
      issueId: input.activeTaskId,
      ...(input.activeTaskRule ?? prev?.rule ? { rule: input.activeTaskRule ?? prev?.rule } : {}),
      ...(input.activeTaskFilePath ?? prev?.filePath
        ? { filePath: input.activeTaskFilePath ?? prev?.filePath }
        : {}),
      attempts: (prev?.attempts ?? 0) + 1,
      lastRunId: input.runId,
      lastOutcome,
      ...(input.reason ? { lastReason: input.reason } : {}),
      sonarVerified: false,
      changedFiles:
        input.codingOk && input.testsPassed
          ? [...input.changedFiles]
          : (prev?.changedFiles ?? []),
      updatedAt: now
    };
  }

  return {
    ...state,
    baseCommit,
    updatedAt: now,
    cyclesCompleted: state.cyclesCompleted + 1,
    accumulatedChangedFiles: Array.from(accumulated).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    issueAttempts,
    lastRunId: input.runId
  };
}

/**
 * Cross-platform interruptible delay for overnight loops.
 * Resolves `true` if the full interval elapsed, or `false` immediately when `signal` aborts.
 */
export function interruptibleSleep(waitMs: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted || waitMs <= 0) {
    return Promise.resolve(!signal.aborted);
  }
  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, waitMs);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
