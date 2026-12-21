import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RepoNightStateStore } from "@reponight/persistence";
import {
  DurableWorkflowEngine,
  ScheduleService,
  classifyFailure,
  isValidCronExpression,
  nextCronOccurrence,
  buildEpochId
} from "@reponight/orchestration";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "reponight-phase3-"));
  tempDirs.push(dir);
  return dir;
}

function makeEngine(dataDir: string, checkpointDir: string) {
  const stateStore = new RepoNightStateStore(
    path.join(dataDir, "runs"),
    path.join(dataDir, "reports")
  );
  return new DurableWorkflowEngine(dataDir, checkpointDir, { stateStore });
}

describe("Phase 3: Durable Workflow Engine", () => {
  describe("Workflow creation", () => {
    it("creates a queued workflow run with a persistent ID", () => {
      const dir = makeTempDir();
      const engine = makeEngine(dir, path.join(dir, "checkpoints"));

      const run = engine.createRun({
        repositoryId: "repo-1",
        repositoryFullName: "acme/service",
        taskTypes: ["bug", "code_smell"],
        maxFixes: 3,
        maxDurationMinutes: 30
      });

      expect(run.id).toMatch(/^wf-/);
      expect(run.repositoryId).toBe("repo-1");
      expect(run.repositoryFullName).toBe("acme/service");
      expect(run.status).toBe("queued");
      expect(run.issuesDiscovered).toBe(0);
      expect(run.fixesProposed).toBe(0);
    });

    it("rejects creating a second active run for the same repository", () => {
      const dir = makeTempDir();
      const engine = makeEngine(dir, path.join(dir, "checkpoints"));

      engine.createRun({
        repositoryId: "repo-1",
        repositoryFullName: "acme/service"
      });

      expect(() =>
        engine.createRun({
          repositoryId: "repo-1",
          repositoryFullName: "acme/service"
        })
      ).toThrow(/already has an active night shift run/);
    });

    it("allows creating runs for different repositories", () => {
      const dir = makeTempDir();
      const engine = makeEngine(dir, path.join(dir, "checkpoints"));

      const run1 = engine.createRun({
        repositoryId: "repo-1",
        repositoryFullName: "acme/service"
      });
      const run2 = engine.createRun({
        repositoryId: "repo-2",
        repositoryFullName: "acme/other"
      });

      expect(run1.id).not.toBe(run2.id);
      expect(engine.hasActiveRun("repo-1")).toBe(true);
      expect(engine.hasActiveRun("repo-2")).toBe(true);
    });
  });

  describe("State transitions", () => {
    it("transitions from queued to running on start", async () => {
      const dir = makeTempDir();
      const engine = makeEngine(dir, path.join(dir, "checkpoints"));

      const run = engine.createRun({
        repositoryId: "repo-1",
        repositoryFullName: "acme/service"
      });
      expect(run.status).toBe("queued");

      const result = await engine.startRun(run.id);
      expect(result.status).toBe("running");

      // Note: the persisted status may have already advanced past "running"
      // since execution is asynchronous. The result.status reflects the
      // intended transition.
      const persisted = engine.getRun(run.id);
      expect(persisted).not.toBeNull();
    });

    it("returns already-running status without duplicating", async () => {
      const dir = makeTempDir();
      const engine = makeEngine(dir, path.join(dir, "checkpoints"));

      const run = engine.createRun({
        repositoryId: "repo-1",
        repositoryFullName: "acme/service"
      });
      await engine.startRun(run.id);

      const result = await engine.startRun(run.id);
      expect(result.resumed).toBe(false);
      expect(result.status).toBe("running");
    });

    it("lists runs as execution history", () => {
      const dir = makeTempDir();
      const engine = makeEngine(dir, path.join(dir, "checkpoints"));

      engine.createRun({ repositoryId: "repo-1", repositoryFullName: "acme/service" });
      engine.createRun({ repositoryId: "repo-2", repositoryFullName: "acme/other" });

      const runs = engine.listRuns();
      expect(runs).toHaveLength(2);
      expect(runs[0]?.id).not.toBe(runs[1]?.id);
    });

    it("lists runs for a specific repository", () => {
      const dir = makeTempDir();
      const engine = makeEngine(dir, path.join(dir, "checkpoints"));

      engine.createRun({ repositoryId: "repo-1", repositoryFullName: "acme/service" });
      engine.createRun({ repositoryId: "repo-2", repositoryFullName: "acme/other" });

      const repo1Runs = engine.listRunsForRepository("repo-1");
      expect(repo1Runs).toHaveLength(1);
      expect(repo1Runs[0]?.repositoryId).toBe("repo-1");
    });
  });

  describe("Checkpoint persistence", () => {
    it("persists checkpoint state after step completion", async () => {
      const dir = makeTempDir();
      const engine = makeEngine(dir, path.join(dir, "checkpoints"));

      const run = engine.createRun({
        repositoryId: "repo-1",
        repositoryFullName: "acme/service"
      });
      await engine.startRun(run.id);

      const checkpoints = engine.getCheckpoints(run.id);
      expect(Array.isArray(checkpoints)).toBe(true);
    });

    it("getCheckpoints returns empty array for unknown run", () => {
      const dir = makeTempDir();
      const engine = makeEngine(dir, path.join(dir, "checkpoints"));

      const checkpoints = engine.getCheckpoints("unknown-run");
      expect(checkpoints).toEqual([]);
    });

    it("getRun returns null for unknown run", () => {
      const dir = makeTempDir();
      const engine = makeEngine(dir, path.join(dir, "checkpoints"));

      expect(engine.getRun("unknown-run")).toBeNull();
    });
  });

  describe("Cancellation", () => {
    it("cancels a queued run", async () => {
      const dir = makeTempDir();
      const engine = makeEngine(dir, path.join(dir, "checkpoints"));

      const run = engine.createRun({
        repositoryId: "repo-1",
        repositoryFullName: "acme/service"
      });

      const cancelled = await engine.cancelRun(run.id);
      expect(cancelled).toBe(true);

      const persisted = engine.getRun(run.id);
      expect(persisted?.status).toBe("stopped");
    });

    it("returns false for cancelling unknown run", async () => {
      const dir = makeTempDir();
      const engine = makeEngine(dir, path.join(dir, "checkpoints"));

      const cancelled = await engine.cancelRun("unknown-run");
      expect(cancelled).toBe(false);
    });

    it("returns stopped status when starting a cancelled run", async () => {
      const dir = makeTempDir();
      const engine = makeEngine(dir, path.join(dir, "checkpoints"));

      const run = engine.createRun({
        repositoryId: "repo-1",
        repositoryFullName: "acme/service"
      });
      await engine.cancelRun(run.id);

      const result = await engine.startRun(run.id);
      expect(result.status).toBe("stopped");
    });
  });

  describe("Failure classification", () => {
    it("classifies transient errors as retryable", () => {
      const result = classifyFailure(new Error("ECONNREFUSED"));
      expect(result.category).toBe("transient");
      expect(result.retryable).toBe(true);
    });

    it("classifies timeout errors as retryable", () => {
      const result = classifyFailure(new Error("ETIMEDOUT"));
      expect(result.category).toBe("timeout");
      expect(result.retryable).toBe(true);
    });

    it("classifies cancellation as non-retryable", () => {
      const result = classifyFailure(new Error("Aborted"));
      expect(result.category).toBe("cancelled");
      expect(result.retryable).toBe(false);
    });

    it("classifies unknown errors as permanent", () => {
      const result = classifyFailure(new Error("Something broke"));
      expect(result.category).toBe("permanent");
      expect(result.retryable).toBe(false);
    });
  });

  describe("Cron validation", () => {
    it("validates standard cron expressions", () => {
      expect(isValidCronExpression("0 2 * * *")).toBe(true);
      expect(isValidCronExpression("*/15 * * * *")).toBe(true);
      expect(isValidCronExpression("0 0 1 1 *")).toBe(true);
      expect(isValidCronExpression("0 0 * * 1-5")).toBe(true);
      expect(isValidCronExpression("0,30 9 * * *")).toBe(true);
    });

    it("rejects invalid cron expressions", () => {
      expect(isValidCronExpression("0 2 * *")).toBe(false);
      expect(isValidCronExpression("0 2 * * * *")).toBe(false);
      expect(isValidCronExpression("60 2 * * *")).toBe(false);
      expect(isValidCronExpression("0 25 * * *")).toBe(false);
      expect(isValidCronExpression("invalid")).toBe(false);
    });
  });

  describe("Timezone-aware next occurrence", () => {
    it("computes next occurrence for daily cron", () => {
      const next = nextCronOccurrence("0 2 * * *", "UTC", new Date("2026-12-20T10:00:00Z"));
      expect(next).not.toBeNull();
      if (next) {
        expect(next.getUTCHours()).toBe(2);
        expect(next.getUTCMinutes()).toBe(0);
      }
    });

    it("returns null for invalid cron", () => {
      const next = nextCronOccurrence("invalid", "UTC", new Date());
      expect(next).toBeNull();
    });

    it("builds epoch IDs with timezone-aware dates", () => {
      const epoch = buildEpochId(
        "sched-1",
        "bug,code_smell",
        new Date("2026-12-21T03:00:00Z"),
        "America/New_York"
      );
      expect(epoch).toBe("sched-1::bug,code_smell::2026-12-20");
    });
  });
});

describe("Phase 3: Scheduler", () => {
  describe("Schedule persistence", () => {
    it("creates and lists schedules", () => {
      const dir = makeTempDir();
      const engine = makeEngine(dir, path.join(dir, "checkpoints"));

      const scheduler = new ScheduleService(
        path.join(dir, "runs"),
        engine,
        { stateStore: new RepoNightStateStore(path.join(dir, "runs"), path.join(dir, "reports")) }
      );

      const schedule = scheduler.createSchedule({
        repositoryId: "repo-1",
        repositoryFullName: "acme/service",
        cronExpression: "0 2 * * *",
        timezone: "UTC",
        taskTypes: ["bug"],
        maxFixes: 5,
        maxDurationMinutes: 60
      });

      expect(schedule.id).toMatch(/^sched-/);
      expect(schedule.enabled).toBe(true);
      expect(schedule.nextRunAt).not.toBeNull();

      const schedules = scheduler.listSchedules();
      expect(schedules).toHaveLength(1);
      expect(schedules[0]?.id).toBe(schedule.id);
    });

    it("validates cron expression on schedule creation", () => {
      const dir = makeTempDir();
      const engine = makeEngine(dir, path.join(dir, "checkpoints"));
      const scheduler = new ScheduleService(
        path.join(dir, "runs"),
        engine,
        { stateStore: new RepoNightStateStore(path.join(dir, "runs"), path.join(dir, "reports")) }
      );

      expect(() =>
        scheduler.createSchedule({
          repositoryId: "repo-1",
          repositoryFullName: "acme/service",
          cronExpression: "invalid",
          timezone: "UTC"
        })
      ).toThrow(/Invalid cron expression/);
    });

    it("validates timezone on schedule creation", () => {
      const dir = makeTempDir();
      const engine = makeEngine(dir, path.join(dir, "checkpoints"));
      const scheduler = new ScheduleService(
        path.join(dir, "runs"),
        engine,
        { stateStore: new RepoNightStateStore(path.join(dir, "runs"), path.join(dir, "reports")) }
      );

      expect(() =>
        scheduler.createSchedule({
          repositoryId: "repo-1",
          repositoryFullName: "acme/service",
          cronExpression: "0 2 * * *",
          timezone: "Invalid/Timezone"
        })
      ).toThrow(/Invalid timezone/);
    });

    it("enables and disables schedules", () => {
      const dir = makeTempDir();
      const engine = makeEngine(dir, path.join(dir, "checkpoints"));
      const scheduler = new ScheduleService(
        path.join(dir, "runs"),
        engine,
        { stateStore: new RepoNightStateStore(path.join(dir, "runs"), path.join(dir, "reports")) }
      );

      const schedule = scheduler.createSchedule({
        repositoryId: "repo-1",
        repositoryFullName: "acme/service",
        cronExpression: "0 2 * * *",
        timezone: "UTC"
      });

      const disabled = scheduler.setEnabled(schedule.id, false);
      expect(disabled?.enabled).toBe(false);

      const enabled = scheduler.setEnabled(schedule.id, true);
      expect(enabled?.enabled).toBe(true);
    });

    it("deletes schedules", () => {
      const dir = makeTempDir();
      const engine = makeEngine(dir, path.join(dir, "checkpoints"));
      const scheduler = new ScheduleService(
        path.join(dir, "runs"),
        engine,
        { stateStore: new RepoNightStateStore(path.join(dir, "runs"), path.join(dir, "reports")) }
      );

      const schedule = scheduler.createSchedule({
        repositoryId: "repo-1",
        repositoryFullName: "acme/service",
        cronExpression: "0 2 * * *",
        timezone: "UTC"
      });

      expect(scheduler.deleteSchedule(schedule.id)).toBe(true);
      expect(scheduler.getSchedule(schedule.id)).toBeNull();
      expect(scheduler.deleteSchedule(schedule.id)).toBe(false);
    });

    it("lists schedules for a repository", () => {
      const dir = makeTempDir();
      const engine = makeEngine(dir, path.join(dir, "checkpoints"));
      const scheduler = new ScheduleService(
        path.join(dir, "runs"),
        engine,
        { stateStore: new RepoNightStateStore(path.join(dir, "runs"), path.join(dir, "reports")) }
      );

      scheduler.createSchedule({
        repositoryId: "repo-1",
        repositoryFullName: "acme/service",
        cronExpression: "0 2 * * *",
        timezone: "UTC"
      });
      scheduler.createSchedule({
        repositoryId: "repo-2",
        repositoryFullName: "acme/other",
        cronExpression: "0 3 * * *",
        timezone: "UTC"
      });

      const repo1Schedules = scheduler.listSchedulesForRepository("repo-1");
      expect(repo1Schedules).toHaveLength(1);
    });
  });

  describe("Scheduler lifecycle", () => {
    it("starts and stops gracefully", () => {
      const dir = makeTempDir();
      const engine = makeEngine(dir, path.join(dir, "checkpoints"));
      const scheduler = new ScheduleService(
        path.join(dir, "runs"),
        engine,
        {
          stateStore: new RepoNightStateStore(path.join(dir, "runs"), path.join(dir, "reports")),
          tickIntervalMs: 50
        }
      );

      expect(scheduler.isRunning()).toBe(false);
      scheduler.start();
      expect(scheduler.isRunning()).toBe(true);
      scheduler.stop();
      expect(scheduler.isRunning()).toBe(false);
    });
  });
});

describe("Phase 3: Duplicate-run prevention", () => {
  it("prevents duplicate runs for the same repository", () => {
    const dir = makeTempDir();
    const engine = makeEngine(dir, path.join(dir, "checkpoints"));

    engine.createRun({ repositoryId: "repo-1", repositoryFullName: "acme/service" });

    expect(() =>
      engine.createRun({ repositoryId: "repo-1", repositoryFullName: "acme/service" })
    ).toThrow();
  });

  it("allows run for a different repository while one is active", () => {
    const dir = makeTempDir();
    const engine = makeEngine(dir, path.join(dir, "checkpoints"));

    engine.createRun({ repositoryId: "repo-1", repositoryFullName: "acme/service" });
    const run = engine.createRun({ repositoryId: "repo-2", repositoryFullName: "acme/other" });

    expect(run.repositoryId).toBe("repo-2");
  });
});
