import { mkdirSync, renameSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  FileWorkflowRunStore,
  type WorkflowRunStore,
  type WorkflowRunRecord,
  type AgentWorkflowCheckpoint,
  workflowRunCheckpoint
} from "@future-agi/omega-core";
import type { PersistedCheckpoint } from "./types.js";

/**
 * A durable checkpoint store for RepoNight workflow runs.
 *
 * Persists checkpoints in two complementary ways:
 * 1. Omega's FileWorkflowRunStore (append-only run record + checkpoint log)
 *    — powers Omega-native `resumeWorkflow` after process interruption.
 * 2. Atomic per-run checkpoint JSON files (write-temp-then-rename)
 *    — powers RepoNight domain-model checkpoint visibility and fast resume.
 *
 * Neither is a competing persistence system: the Omega store is the
 * durable workflow log, and the per-run file is a RepoNight projection.
 */
export class WorkflowCheckpointStore {
  private readonly checkpointDir: string;
  private readonly omegaStore: FileWorkflowRunStore;

  constructor(checkpointDir: string) {
    this.checkpointDir = checkpointDir;
    mkdirSync(this.checkpointDir, { recursive: true });
    this.omegaStore = new FileWorkflowRunStore(
      path.join(this.checkpointDir, "omega-workflow-runs.json")
    );
  }

  /**
   * Path to the atomic RepoNight checkpoint file for a run.
   */
  checkpointPath(runId: string): string {
    return path.join(this.checkpointDir, `${runId}.checkpoint.json`);
  }

  /**
   * Persist an atomic checkpoint snapshot for a run (write-temp-then-rename,
   * so an interrupted write leaves the previous file intact).
   */
  saveCheckpoint(runId: string, checkpoint: PersistedCheckpoint): void {
    const targetPath = this.checkpointPath(runId);
    const payload = {
      ...checkpoint,
      savedAt: checkpoint.savedAt ?? new Date().toISOString()
    };
    const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
    mkdirSync(path.dirname(targetPath), { recursive: true });
    writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    renameSync(tmpPath, targetPath);
  }

  /**
   * Load the latest atomic checkpoint for a run, if any.
   */
  loadCheckpoint(runId: string): PersistedCheckpoint | null {
    const targetPath = this.checkpointPath(runId);
    if (!existsSync(targetPath)) {
      return null;
    }
    try {
      const raw = readFileSync(targetPath, "utf8");
      return JSON.parse(raw) as PersistedCheckpoint;
    } catch {
      return null;
    }
  }

  /**
   * Path to the full durable workflow state snapshot for a run.
   */
  stateSnapshotPath(runId: string): string {
    return path.join(this.checkpointDir, `${runId}.state.json`);
  }

  /**
   * Persist the full workflow state atomically (write-temp-then-rename).
   * This snapshot includes completedSteps and agent outputs so a restarted
   * process can resume without repeating completed work.
   */
  saveStateSnapshot(runId: string, state: unknown): void {
    const targetPath = this.stateSnapshotPath(runId);
    const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
    mkdirSync(path.dirname(targetPath), { recursive: true });
    writeFileSync(tmpPath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
    renameSync(tmpPath, targetPath);
  }

  /**
   * Load the full durable workflow state snapshot for a run, if any.
   */
  loadStateSnapshot<T>(runId: string): T | null {
    const targetPath = this.stateSnapshotPath(runId);
    if (!existsSync(targetPath)) {
      return null;
    }
    try {
      const raw = readFileSync(targetPath, "utf8");
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  /**
   * Omega-native run store access (used by createWorkflowCheckpointer).
   */
  getOmegaStore(): WorkflowRunStore {
    return this.omegaStore;
  }

  /**
   * Save an Omega workflow run record (returns the stored record).
   */
  async saveOmegaRun(input: {
    id: string;
    status: string;
    input?: unknown;
    output?: unknown;
    error?: string;
    startedAt?: Date;
    finishedAt?: Date;
  }): Promise<WorkflowRunRecord> {
    return this.omegaStore.save({
      workflow: undefined as unknown as import("@future-agi/omega-core").AgentWorkflow,
      input: { id: input.id } as unknown as import("@future-agi/omega-core").AgentWorkflowRunInput,
      run: {
        id: input.id,
        status: input.status as import("@future-agi/omega-core").AgentWorkflowRunStatus,
        ...(input.startedAt ? { startedAt: input.startedAt } : {}),
        ...(input.finishedAt ? { finishedAt: input.finishedAt } : {})
      } as unknown as import("@future-agi/omega-core").AgentWorkflowRunOutput,
      ...(input.input !== undefined ? { input: input.input } : {}),
      ...(input.output !== undefined ? { output: input.output } : {}),
      ...(input.error !== undefined ? { error: input.error } : {})
    } as unknown as import("@future-agi/omega-core").WorkflowRunCreate);
  }

  /**
   * Load an Omega workflow run record by id.
   */
  async getOmegaRun(runId: string): Promise<WorkflowRunRecord | undefined> {
    return this.omegaStore.get(runId);
  }

  /**
   * List Omega run records, newest first.
   */
  async listOmegaRuns(): Promise<WorkflowRunRecord[]> {
    return this.omegaStore.list();
  }

  /**
   * Resolve the resumable checkpoint from an Omega run record.
   * `"latest"` selects the current breakpoint pause, otherwise the newest
   * checkpoint with work left.
   */
  async resolveCheckpoint(
    runId: string,
    checkpointId: string = "latest"
  ): Promise<AgentWorkflowCheckpoint | null> {
    const record = await this.omegaStore.get(runId);
    if (!record) {
      return null;
    }
    try {
      return workflowRunCheckpoint(record, checkpointId);
    } catch {
      return null;
    }
  }

  close(): void {
    // FileWorkflowRunStore has no explicit close; no-op for symmetry.
  }
}
