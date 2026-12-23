import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DurableWorkflowEngine,
  createInitialDaemonState,
  getDaemonSkipIssueIds,
  interruptibleSleep,
  loadDaemonState,
  recordDaemonCycleResult,
  saveDaemonState,
  type WorkflowRunState
} from "@reponight/orchestration";
import { RepoNightStateStore } from "@reponight/persistence";
import type { CodingWorkerLike } from "@reponight/agents";
import { prepareIsolatedBranch } from "@reponight/integrations";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function git(args: string[], cwd: string): string {
  const res = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
  if (res.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
  }
  return res.stdout.trim();
}

function createDisposableRepo() {
  const root = mkdtempSync(path.join(tmpdir(), "reponight-daemon-"));
  tempDirs.push(root);
  const workspaceRoot = path.join(root, "workspace");
  const dataDir = path.join(root, "runs");
  const reportsDir = path.join(root, "reports");
  mkdirSync(path.join(workspaceRoot, "src"), { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(reportsDir, { recursive: true });

  writeFileSync(
    path.join(workspaceRoot, "package.json"),
    JSON.stringify({
      name: "daemon-demo",
      version: "1.0.0",
      private: true,
      scripts: { test: "node -e \"process.exit(0)\"" }
    }),
    "utf8"
  );
  writeFileSync(path.join(workspaceRoot, "src", "a.ts"), "export const a = 1;\n", "utf8");
  writeFileSync(path.join(workspaceRoot, "src", "b.ts"), "export const b = 1;\n", "utf8");

  git(["init", "-b", "main"], workspaceRoot);
  git(["config", "user.email", "daemon-test@example.com"], workspaceRoot);
  git(["config", "user.name", "Daemon Test"], workspaceRoot);
  git(["add", "-A"], workspaceRoot);
  git(["commit", "-m", "initial"], workspaceRoot);

  return { root, workspaceRoot, dataDir, reportsDir };
}

describe("Six-hour daemon reliability (branch reuse, duplicate prevention, interruptible sleep)", () => {
  it("executes 3 consecutive real cycles reusing one daemon branch without repeating handled issues", async () => {
    const { workspaceRoot, dataDir, reportsDir } = createDisposableRepo();
    const stateStore = new RepoNightStateStore(dataDir, reportsDir);
    stateStore.upsertRepository({
      id: "repo-demo",
      owner: "demo",
      name: "repo",
      fullName: "demo/repo",
      defaultBranch: "main",
      htmlUrl: "https://github.com/demo/repo",
      connectedAt: new Date().toISOString(),
      sonarQube: {
        projectKey: "demo_proj",
        organization: "demo",
        hostUrl: "https://sonarcloud.io",
        qualityGateStatus: "OK"
      },
      openIssuesCount: 0,
      sonarFindingsCount: 2
    });

    const codedTasks: string[] = [];
    const fakeWorker: CodingWorkerLike = {
      maxAttempts: 1,
      async runFixWithRetry({ issue, decision, onAttempt }) {
        codedTasks.push(issue.key);
        const file = decision.expectedFiles[0]!;
        const abs = path.join(workspaceRoot, file);
        const content = readFileSync(abs, "utf8");
        writeFileSync(abs, content.replace("= 1", "= 2"), "utf8");
        const result = {
          ok: true,
          outcome: "completed",
          sessionId: `sess-${issue.key}`,
          finalText: `Updated ${file}`,
          exitCode: 0,
          timedOut: false,
          stdout: "{}",
          stderr: "",
          toolCalls: 1,
          toolSuccesses: 1,
          toolErrors: 0,
          toolDenials: 0
        };
        onAttempt?.(1, result);
        return { result, attemptsUsed: 1 };
      }
    };

    const engine = new DurableWorkflowEngine(dataDir, path.join(dataDir, "checkpoints"), {
      stateStore,
      github: {
        isConfigured: () => true,
        checkConnection: async () => ({ configured: true, connected: true }),
        discoverRepositories: async () => ({ items: [], page: 1, pageSize: 20, hasMore: false }),
        getRepository: async () => {
          throw new Error("unused");
        },
        listOpenIssues: async () => ({ items: [], page: 1, pageSize: 50, hasMore: false })
      } as never,
      sonarqube: {
        isConfigured: () => true,
        checkConnection: async () => ({
          configured: true,
          connected: true,
          hostUrl: "https://sonarcloud.io",
          mcpUrl: "https://api.sonarcloud.io/mcp",
          organization: "demo",
          mcpToolsCount: 1,
          readOnlyTools: ["search_sonar_issues"]
        }),
        discoverProjects: async () => ({ items: [], page: 1, pageSize: 20, hasMore: false }),
        fetchFindings: async () => ({
          items: [
            {
              key: "S-1",
              rule: "typescript:S2871",
              severity: "MINOR" as const,
              type: "CODE_SMELL" as const,
              message: "Fix a.ts",
              component: "demo_proj:src/a.ts",
              line: 1
            },
            {
              key: "S-2",
              rule: "typescript:S1481",
              severity: "MINOR" as const,
              type: "CODE_SMELL" as const,
              message: "Fix b.ts",
              component: "demo_proj:src/b.ts",
              line: 1
            }
          ],
          page: 1,
          pageSize: 50,
          total: 2,
          hasMore: false
        }),
        getQualityGateStatus: async () => ({
          status: "OK" as const,
          conditions: [],
          rawSummary: "Baseline OK"
        }),
        close: async () => undefined
      } as never,
      workspaceRoot,
      repoAllowlist: ["demo/repo"],
      sonarqubeFreeTier: true,
      reportsDir,
      logsDir: dataDir,
      tirionWorkerFactory: () => fakeWorker
    });

    let daemon = createInitialDaemonState({
      daemonId: "test-3c",
      repositoryFullName: "demo/repo",
      maxAttemptsPerIssue: 2
    });
    saveDaemonState(dataDir, daemon);

    try {
      for (let cycle = 1; cycle <= 3; cycle++) {
        const run = engine.createRun({
          repositoryId: "repo-demo",
          repositoryFullName: "demo/repo",
          maxFixes: 1,
          daemonId: daemon.daemonId,
          branchName: daemon.branchName,
          skipIssueIds: getDaemonSkipIssueIds(daemon),
          priorChangedFiles: daemon.accumulatedChangedFiles
        });
        await engine.startRun(run.id);
        const done = await engine.waitForRun(run.id, 60_000);
        expect(done?.status).toBe("completed");
        expect(done?.branchName).toBe("reponight/daemon/test-3c");

        const snap = JSON.parse(
          readFileSync(path.join(dataDir, "checkpoints", `${run.id}.state.json`), "utf8")
        ) as WorkflowRunState;
        daemon = recordDaemonCycleResult(daemon, {
          runId: run.id,
          baseCommit: snap.baseCommit,
          activeTaskId: snap.activeTaskId ?? null,
          codingAttempted: Boolean(snap.codingResult?.attempted),
          codingOk: Boolean(snap.codingResult?.result?.ok),
          testsPassed: Boolean(snap.testResult?.passed),
          qualityBranchScoped: snap.qualityResult?.branchScoped ?? false,
          qualityPassed: Boolean(snap.qualityResult?.passed),
          prCreated: Boolean(snap.prInfo),
          changedFiles: snap.testResult?.summary?.changedFiles ?? []
        });
        saveDaemonState(dataDir, daemon);
      }

      // Cycle 1 fixed a.ts, Cycle 2 fixed b.ts on the SAME branch, Cycle 3 had no new task.
      expect(codedTasks).toEqual(["sonar-S-1", "sonar-S-2"]);
      expect(git(["rev-parse", "--abbrev-ref", "HEAD"], workspaceRoot)).toBe("reponight/daemon/test-3c");
      expect(readFileSync(path.join(workspaceRoot, "src", "a.ts"), "utf8")).toContain("= 2");
      expect(readFileSync(path.join(workspaceRoot, "src", "b.ts"), "utf8")).toContain("= 2");
      expect(daemon.cyclesCompleted).toBe(3);
      expect(daemon.accumulatedChangedFiles).toEqual(["src/a.ts", "src/b.ts"]);
      expect(daemon.issueAttempts["sonar-S-1"]?.lastOutcome).toBe("locally_verified");
      expect(daemon.issueAttempts["sonar-S-1"]?.sonarVerified).toBe(false);
      expect(daemon.issueAttempts["sonar-S-2"]?.lastOutcome).toBe("locally_verified");
      expect(daemon.issueAttempts["sonar-S-2"]?.sonarVerified).toBe(false);

      // Ownership checks reject mismatched daemonId or repo.
      expect(() => loadDaemonState(dataDir, "test-3c", "other/repo")).toThrow(/repository mismatch/);
      expect(loadDaemonState(dataDir, "test-3c", "demo/repo")?.branchName).toBe("reponight/daemon/test-3c");
    } finally {
      engine.close();
    }
  }, 60_000);

  it("bounds failed retries and wakes immediately from a 900-second interruptible sleep", async () => {
    let daemon = createInitialDaemonState({
      daemonId: "retry-test",
      repositoryFullName: "demo/repo",
      maxAttemptsPerIssue: 2
    });
    daemon = recordDaemonCycleResult(daemon, {
      runId: "wf-1",
      activeTaskId: "sonar-X",
      codingAttempted: true,
      codingOk: false,
      testsPassed: false,
      qualityBranchScoped: false,
      qualityPassed: false,
      prCreated: false,
      changedFiles: [],
      reason: "failed once"
    });
    expect(getDaemonSkipIssueIds(daemon)).toEqual([]);

    daemon = recordDaemonCycleResult(daemon, {
      runId: "wf-2",
      activeTaskId: "sonar-X",
      codingAttempted: true,
      codingOk: false,
      testsPassed: false,
      qualityBranchScoped: false,
      qualityPassed: false,
      prCreated: false,
      changedFiles: [],
      reason: "failed twice"
    });
    expect(getDaemonSkipIssueIds(daemon)).toEqual(["sonar-X"]);

    // Interruptible 900s sleep must abort promptly (< 500ms).
    const controller = new AbortController();
    const start = Date.now();
    setTimeout(() => controller.abort(), 25);
    const completedFull = await interruptibleSleep(900_000, controller.signal);
    const elapsed = Date.now() - start;
    expect(completedFull).toBe(false);
    expect(elapsed).toBeLessThan(500);
  });

  it("refuses switching onto a reused branch when another branch is dirty", async () => {
    const { workspaceRoot } = createDisposableRepo();
    await prepareIsolatedBranch({
      repoPath: workspaceRoot,
      branchName: "reponight/daemon/d1",
      baseBranch: "main"
    });
    git(["checkout", "main"], workspaceRoot);
    writeFileSync(path.join(workspaceRoot, "src", "a.ts"), "export const a = 999;\n", "utf8");
    await expect(
      prepareIsolatedBranch({
        repoPath: workspaceRoot,
        branchName: "reponight/daemon/d1"
      })
    ).rejects.toThrow(/dirty branch/);
  });
});
