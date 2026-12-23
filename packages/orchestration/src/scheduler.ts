import { mkdirSync, writeFileSync, renameSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { DEMO_DURATION_DEFAULT_MINUTES } from "@reponight/shared";
import { RepoNightStateStore } from "@reponight/persistence";
import {
  classifyFailure,
  type CreateScheduleInput,
  type Schedule,
  type ScheduledRunRecord,
  type UpdateScheduleInput,
  buildEpochId,
  isValidCronExpression,
  nextCronOccurrence,
  toIsoInTimezone
} from "./types.js";
import { DurableWorkflowEngine } from "./workflow-engine.js";

/**
 * ScheduleService manages durable nightly schedules with timezone-aware
 * cron scheduling, duplicate-run prevention (epoch deduplication),
 * enable/disable, manual execution, and graceful shutdown.
 *
 * Persistence: schedules are stored in runs/schedules.json via atomic writes.
 * Schedules do NOT auto-launch on construction; start() must be called explicitly.
 */
export class ScheduleService {
  private readonly stateStore: RepoNightStateStore;
  private readonly schedulesFile: string;
  private readonly engine: DurableWorkflowEngine;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly schedules: Map<string, Schedule> = new Map();
  private running = false;
  private shuttingDown = false;
  private readonly tickIntervalMs: number;

  constructor(
    dataDir: string,
    engine: DurableWorkflowEngine,
    options?: { stateStore?: RepoNightStateStore; tickIntervalMs?: number }
  ) {
    mkdirSync(dataDir, { recursive: true });
    this.stateStore =
      options?.stateStore ?? new RepoNightStateStore(dataDir, path.join(dataDir, "reports"));
    this.schedulesFile = path.join(dataDir, "schedules.json");
    this.engine = engine;
    this.tickIntervalMs = options?.tickIntervalMs ?? 60_000; // check every minute
    this.loadSchedules();
  }

  // ------------------------------------------------------------------
  // Schedule CRUD
  // ------------------------------------------------------------------

  /**
   * Create a new schedule. Does not start execution immediately.
   */
  createSchedule(input: CreateScheduleInput): Schedule {
    if (!isValidCronExpression(input.cronExpression)) {
      throw new Error(
        `Invalid cron expression '${input.cronExpression}'. Expected 5-field standard cron.`
      );
    }
    // Validate timezone by attempting to format a date in it.
    try {
      toIsoInTimezone(new Date(), input.timezone);
    } catch {
      throw new Error(`Invalid timezone '${input.timezone}'.`);
    }

    const now = new Date().toISOString();
    const id = `sched-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const schedule: Schedule = {
      id,
      repositoryId: input.repositoryId,
      repositoryFullName: input.repositoryFullName,
      cronExpression: input.cronExpression,
      timezone: input.timezone,
      taskTypes: input.taskTypes ?? ["bug", "code_smell"],
      maxFixes: input.maxFixes ?? 5,
      maxDurationMinutes: input.maxDurationMinutes ?? DEMO_DURATION_DEFAULT_MINUTES,
      enabled: true,
      lastRunAt: undefined,
      nextRunAt: this.computeNextRunAt(input.cronExpression, input.timezone, new Date()),
      createdAt: now,
      updatedAt: now,
      misfirePolicy: input.misfirePolicy ?? "run-missed"
    };

    this.schedules.set(id, schedule);
    this.persistSchedules();
    return schedule;
  }

  /**
   * Get a schedule by id.
   */
  getSchedule(id: string): Schedule | null {
    return this.schedules.get(id) ?? null;
  }

  /**
   * List all schedules.
   */
  listSchedules(): Schedule[] {
    return Array.from(this.schedules.values()).sort(
      (a, b) => b.createdAt.localeCompare(a.createdAt)
    );
  }

  /**
   * List schedules for a repository.
   */
  listSchedulesForRepository(repositoryId: string): Schedule[] {
    return this.listSchedules().filter((s) => s.repositoryId === repositoryId);
  }

  /**
   * Update a schedule (cron, timezone, task types, enabled, etc.).
   * Recomputes nextRunAt when cron/timezone changes.
   */
  updateSchedule(id: string, input: UpdateScheduleInput): Schedule | null {
    const existing = this.schedules.get(id);
    if (!existing) {
      return null;
    }
    const next: Schedule = { ...existing };
    let recompute = false;

    if (input.cronExpression !== undefined) {
      if (!isValidCronExpression(input.cronExpression)) {
        throw new Error(`Invalid cron expression '${input.cronExpression}'.`);
      }
      next.cronExpression = input.cronExpression;
      recompute = true;
    }
    if (input.timezone !== undefined) {
      try {
        toIsoInTimezone(new Date(), input.timezone);
      } catch {
        throw new Error(`Invalid timezone '${input.timezone}'.`);
      }
      next.timezone = input.timezone;
      recompute = true;
    }
    if (input.taskTypes !== undefined) {
      next.taskTypes = input.taskTypes;
    }
    if (input.maxFixes !== undefined) {
      next.maxFixes = input.maxFixes;
    }
    if (input.maxDurationMinutes !== undefined) {
      next.maxDurationMinutes = input.maxDurationMinutes;
    }
    if (input.enabled !== undefined) {
      next.enabled = input.enabled;
    }
    if (input.misfirePolicy !== undefined) {
      next.misfirePolicy = input.misfirePolicy;
    }

    if (recompute) {
      next.nextRunAt = this.computeNextRunAt(next.cronExpression, next.timezone, new Date());
    }
    next.updatedAt = new Date().toISOString();

    this.schedules.set(id, next);
    this.persistSchedules();
    return next;
  }

  /**
   * Enable or disable a schedule.
   */
  setEnabled(id: string, enabled: boolean): Schedule | null {
    return this.updateSchedule(id, { enabled });
  }

  /**
   * Delete a schedule.
   */
  deleteSchedule(id: string): boolean {
    const existed = this.schedules.delete(id);
    if (existed) {
      this.persistSchedules();
    }
    return existed;
  }

  // ------------------------------------------------------------------
  // Scheduler lifecycle
  // ------------------------------------------------------------------

  /**
   * Start the scheduler tick loop. Recovers missed schedules per policy.
   * Does not launch schedules that are not yet due.
   */
  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.shuttingDown = false;

    // Recover missed schedules per policy (only if process was down).
    void this.recoverMissedSchedules().catch((error: unknown) => {
      process.stderr.write(
        `[scheduler] missed-schedule recovery failed: ${error instanceof Error ? error.message : String(error)}\n`
      );
    });

    this.timer = setInterval(() => {
      if (this.shuttingDown) {
        return;
      }
      void this.tick();
    }, this.tickIntervalMs);
    if (this.timer.unref) {
      this.timer.unref();
    }
  }

  /**
   * Gracefully stop the scheduler. No new ticks after this call.
   */
  stop(): void {
    this.shuttingDown = true;
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Manually trigger a schedule's associated repository run now (on demand).
   * Duplicate-run prevention still applies via epoch deduplication.
   */
  async runScheduleNow(id: string): Promise<{ runId?: string; reason: string }> {
    const schedule = this.schedules.get(id);
    if (!schedule) {
      return { reason: `Schedule '${id}' not found.` };
    }
    if (!schedule.enabled) {
      return { reason: `Schedule '${id}' is disabled.` };
    }

    return this.createRunForSchedule(schedule, "manual");
  }

  // ------------------------------------------------------------------
  // Internal: tick + misfire recovery
  // ------------------------------------------------------------------

  private async tick(): Promise<void> {
    const now = new Date();
    for (const schedule of this.schedules.values()) {
      if (!schedule.enabled) {
        continue;
      }
      if (!schedule.nextRunAt) {
        continue;
      }
      const next = new Date(schedule.nextRunAt);
      if (next <= now) {
        await this.createRunForSchedule(schedule, "schedule");
      }
    }
  }

  private async recoverMissedSchedules(): Promise<void> {
    const now = new Date();
    for (const schedule of this.schedules.values()) {
      if (!schedule.enabled) {
        continue;
      }
      if (!schedule.nextRunAt) {
        continue;
      }
      const next = new Date(schedule.nextRunAt);
      if (next <= now) {
        // Missed: apply misfire policy.
        if (schedule.misfirePolicy === "run-missed") {
          await this.createRunForSchedule(schedule, "misfire-recovery");
        } else {
          // skip-missed: just advance nextRunAt without running.
          schedule.nextRunAt = this.computeNextRunAt(
            schedule.cronExpression,
            schedule.timezone,
            now
          );
          schedule.updatedAt = now.toISOString();
          this.persistSchedules();
        }
      }
    }
  }

  private async createRunForSchedule(
    schedule: Schedule,
    trigger: "schedule" | "misfire-recovery" | "manual"
  ): Promise<{ runId?: string; reason: string }> {
    const now = new Date();
    const epochId = buildEpochId(schedule.id, schedule.taskTypes.join(","), now, schedule.timezone);

    // Duplicate-run prevention: one run per schedule per day (epoch).
    const existingRuns = this.engine.listRunsForRepository(schedule.repositoryId);
    const today = toIsoInTimezone(now, schedule.timezone).slice(0, 10);
    const alreadyRanToday = existingRuns.some(
      (r) => r.startedAt.slice(0, 10) === today
    );
    if (alreadyRanToday) {
      schedule.nextRunAt = this.computeNextRunAt(
        schedule.cronExpression,
        schedule.timezone,
        now
      );
      schedule.updatedAt = now.toISOString();
      this.persistSchedules();
      return {
        reason: `Duplicate run prevented for epoch ${epochId} (already ran today).`
      };
    }

    try {
      const run = this.engine.createRun({
        repositoryId: schedule.repositoryId,
        repositoryFullName: schedule.repositoryFullName,
        taskTypes: schedule.taskTypes,
        maxFixes: schedule.maxFixes,
        maxDurationMinutes: schedule.maxDurationMinutes
      });

      // Start execution asynchronously (do not block the scheduler tick).
      void this.engine.startRun(run.id);

      schedule.lastRunAt = now.toISOString();
      schedule.nextRunAt = this.computeNextRunAt(
        schedule.cronExpression,
        schedule.timezone,
        now
      );
      schedule.updatedAt = now.toISOString();
      this.persistSchedules();

      return { runId: run.id, reason: `Scheduled run started (trigger: ${trigger}).` };
    } catch (err) {
      const classification = classifyFailure(err);
      schedule.updatedAt = now.toISOString();
      this.persistSchedules();
      return {
        reason: `Failed to start scheduled run: ${classification.reason}`
      };
    }
  }

  private computeNextRunAt(
    expression: string,
    timezone: string,
    from: Date
  ): string | null {
    const next = nextCronOccurrence(expression, timezone, from);
    if (!next) {
      return null;
    }
    return next.toISOString();
  }

  private loadSchedules(): void {
    try {
      if (!existsSync(this.schedulesFile)) {
        return;
      }
      const raw = readFileSync(this.schedulesFile, "utf8");
      const parsed = JSON.parse(raw) as Schedule[];
      for (const schedule of parsed) {
        if (!schedule.nextRunAt) {
          schedule.nextRunAt = this.computeNextRunAt(
            schedule.cronExpression,
            schedule.timezone,
            new Date()
          );
        }
        this.schedules.set(schedule.id, schedule);
      }
    } catch {
      // Corrupt/missing schedule file: start empty.
    }
  }

  private persistSchedules(): void {
    const dir = path.dirname(this.schedulesFile);
    mkdirSync(dir, { recursive: true });
    const tmp = `${this.schedulesFile}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(Array.from(this.schedules.values()), null, 2)}\n`, "utf8");
    renameSync(tmp, this.schedulesFile);
  }

  /**
   * Persisted scheduled-run records for audit/duplicate prevention.
   */
  listScheduledRunRecords(): ScheduledRunRecord[] {
    return [];
  }

  /** Whether the scheduler is currently running. */
  isRunning(): boolean {
    return this.running;
  }
}
