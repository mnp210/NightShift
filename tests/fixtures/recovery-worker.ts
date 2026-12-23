import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DurableWorkflowEngine } from "@reponight/orchestration";
import { RepoNightStateStore } from "@reponight/persistence";
import type { CodingWorkerLike } from "@reponight/agents";

const mode = process.env.RECOVERY_MODE === "resume" ? "resume" : "crash";
const workspaceRoot = process.env.RECOVERY_WORKSPACE ?? "";
const dataDir = process.env.RECOVERY_DATA_DIR ?? "";
const reportsDir = process.env.RECOVERY_REPORTS_DIR ?? "";
const markerLog = process.env.RECOVERY_MARKER_LOG ?? "";
const runIdFile = process.env.RECOVERY_RUN_ID_FILE ?? "";

function marker(entry: string): void {
  appendFileSync(markerLog, `${entry}\n`, "utf8");
}

async function main(): Promise<void> {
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
    sonarFindingsCount: 1
  });

  const github = {
    isConfigured: () => true,
    checkConnection: async () => ({ configured: true, connected: true }),
    discoverRepositories: async () => ({ items: [], page: 1, pageSize: 20, hasMore: false }),
    getRepository: async () => {
      throw new Error("not used");
    },
    listOpenIssues: async () => {
      marker("github.listOpenIssues");
      return { items: [], page: 1, pageSize: 50, hasMore: false };
    }
  };

  const sonar = {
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
    fetchFindings: async () => {
      marker("sonar.fetchFindings");
      return {
        items: [
          {
            key: "SONAR-TEST-1",
            rule: "typescript:S1481",
            severity: "MINOR" as const,
            type: "CODE_SMELL" as const,
            message: "Remove the unused local variable 'unused'.",
            component: "demo_proj:src/calc.ts",
            line: 1
          }
        ],
        page: 1,
        pageSize: 50,
        total: 1,
        hasMore: false
      };
    },
    getQualityGateStatus: async () => {
      marker("sonar.getQualityGateStatus");
      return { status: "OK" as const, conditions: [], rawSummary: "Quality gate status: OK" };
    },
    close: async () => undefined
  };

  const fakeTirionWorker: CodingWorkerLike = {
    maxAttempts: 2,
    async runFixWithRetry({ onAttempt }) {
      marker("tirion.runFixWithRetry");
      if (mode === "crash") {
        process.stdout.write("READY_TO_KILL\n");
        await new Promise(() => undefined);
      }
      writeFileSync(
        path.join(workspaceRoot, "src", "calc.ts"),
        "export function add(a: number, b: number) {\n  return a + b;\n}\n",
        "utf8"
      );
      const result = {
        ok: true,
        outcome: "completed",
        sessionId: "tirion-test-session",
        finalText: "Removed the unused local variable.",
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

  const fakePrClient = {
    async ensureDraftPr(options: { headBranch: string; baseBranch: string }) {
      marker("pr.ensureDraftPr");
      return {
        number: 42,
        url: "https://github.com/demo/repo/pull/42",
        isDraft: true,
        headBranch: options.headBranch,
        baseBranch: options.baseBranch,
        createdNow: true
      };
    }
  };

  const engine = new DurableWorkflowEngine(dataDir, path.join(dataDir, "checkpoints"), {
    stateStore,
    github: github as never,
    sonarqube: sonar as never,
    workspaceRoot,
    repoAllowlist: ["demo/repo"],
    sonarqubeFreeTier: false,
    reportsDir,
    logsDir: dataDir,
    tirionWorkerFactory: () => fakeTirionWorker,
    prClientFactory: () => fakePrClient
  });

  if (mode === "crash") {
    const run = engine.createRun({
      repositoryId: "repo-demo",
      repositoryFullName: "demo/repo",
      maxFixes: 1
    });
    writeFileSync(runIdFile, run.id, "utf8");
    await engine.startRun(run.id);
    const finished = await engine.waitForRun(run.id, 60_000);
    process.stdout.write(`${JSON.stringify({ mode, runId: run.id, status: finished?.status })}\n`);
    return;
  }

  const runId = existsSync(runIdFile) ? readFileSync(runIdFile, "utf8").trim() : "";
  const resumed = await engine.resumeRun(runId);
  const finished = await engine.waitForRun(runId, 60_000);
  process.stdout.write(
    `${JSON.stringify({
      mode,
      runId,
      resumed: resumed.resumed,
      status: finished?.status,
      reportId: finished?.reportId ?? null
    })}\n`
  );
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exit(1);
});
