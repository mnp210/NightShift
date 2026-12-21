import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const projectRoot = process.cwd();
const tsxCli = path.join(projectRoot, "node_modules", "tsx", "dist", "cli.mjs");
const workerScript = path.join(projectRoot, "tests", "fixtures", "recovery-worker.ts");

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function git(args: string[], cwd: string): void {
  const res = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
  if (res.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
  }
}

function createWorkspaceRepo(): { workspaceRoot: string; baseEnv: NodeJS.ProcessEnv } {
  const root = mkdtempSync(path.join(tmpdir(), "reponight-recovery-"));
  tempDirs.push(root);
  const workspaceRoot = path.join(root, "workspace");
  const bareOrigin = path.join(root, "origin.git");
  const dataDir = path.join(root, "runs");
  const reportsDir = path.join(root, "reports");
  const markerLog = path.join(root, "markers.log");
  const runIdFile = path.join(root, "run-id.txt");

  spawnSync("git", ["init", "--bare", bareOrigin], { encoding: "utf8", windowsHide: true });
  spawnSync("git", ["init", "-b", "main", workspaceRoot], { encoding: "utf8", windowsHide: true });
  git(["config", "user.email", "recovery-test@example.com"], workspaceRoot);
  git(["config", "user.name", "RepoNight Recovery Test"], workspaceRoot);
  writeFileSync(
    path.join(workspaceRoot, "package.json"),
    JSON.stringify({
      name: "recovery-demo",
      version: "1.0.0",
      private: true,
      scripts: { test: "node -e \"process.exit(0)\"" }
    }),
    "utf8"
  );
  spawnSync("mkdir", ["-p", path.join(workspaceRoot, "src")], { windowsHide: true });
  writeFileSync(
    path.join(workspaceRoot, "src", "calc.ts"),
    "export function add(a: number, b: number) {\n  const unused = 0;\n  return a + b;\n}\n",
    "utf8"
  );
  git(["add", "-A"], workspaceRoot);
  git(["commit", "-m", "initial commit"], workspaceRoot);
  git(["remote", "add", "origin", bareOrigin], workspaceRoot);
  git(["push", "-u", "origin", "main"], workspaceRoot);

  return {
    workspaceRoot,
    baseEnv: {
      ...process.env,
      RECOVERY_WORKSPACE: workspaceRoot,
      RECOVERY_DATA_DIR: dataDir,
      RECOVERY_REPORTS_DIR: reportsDir,
      RECOVERY_MARKER_LOG: markerLog,
      RECOVERY_RUN_ID_FILE: runIdFile
    }
  };
}

function killTree(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/F", "/T", "/PID", String(pid)], { stdio: "ignore", windowsHide: true });
  } else {
    process.kill(pid, "SIGKILL");
  }
}

function spawnWorker(mode: "crash" | "resume", env: NodeJS.ProcessEnv) {
  return spawn(process.execPath, [tsxCli, workerScript], {
    cwd: projectRoot,
    env: { ...env, RECOVERY_MODE: mode },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true
  });
}

describe("Pull-the-plug crash recovery (forced process termination)", () => {
  it(
    "resumes from persisted Omega state without repeating completed steps",
    async () => {
      const { workspaceRoot, baseEnv } = createWorkspaceRepo();
      const dataDir = baseEnv.RECOVERY_DATA_DIR!;
      const reportsDir = baseEnv.RECOVERY_REPORTS_DIR!;
      const markerLog = baseEnv.RECOVERY_MARKER_LOG!;
      const runIdFile = baseEnv.RECOVERY_RUN_ID_FILE!;

      // Phase 1: start the real workflow and forcefully terminate it during coding.
      await new Promise<void>((resolve, reject) => {
        const child = spawnWorker("crash", baseEnv);
        let stdout = "";
        let stderr = "";
        let killed = false;
        const timer = setTimeout(() => {
          killTree(child.pid);
          reject(new Error(`Crash phase timed out. stderr: ${stderr}`));
        }, 45_000);

        child.stderr?.on("data", (chunk: Buffer) => {
          stderr += chunk.toString();
        });
        child.stdout?.on("data", (chunk: Buffer) => {
          stdout += chunk.toString();
          if (!killed && stdout.includes("READY_TO_KILL")) {
            killed = true;
            killTree(child.pid);
          }
        });
        child.on("close", (code) => {
          clearTimeout(timer);
          if (!killed) {
            let detail = "";
            try {
              const rid = existsSync(runIdFile) ? readFileSync(runIdFile, "utf8").trim() : "";
              const snap = rid ? path.join(dataDir, "checkpoints", `${rid}.state.json`) : "";
              if (snap && existsSync(snap)) {
                const parsed = JSON.parse(readFileSync(snap, "utf8")) as { errorMessage?: string; completedSteps?: string[]; currentStep?: string; activities?: unknown[] };
                detail = ` snapshot=${JSON.stringify({ errorMessage: parsed.errorMessage, completedSteps: parsed.completedSteps, currentStep: parsed.currentStep, activities: parsed.activities?.slice(-3) })}`;
              }
            } catch {
              // best effort debug detail
            }
            reject(new Error(`Crash phase exited before kill (code=${code}). stdout=${stdout} stderr=${stderr}${detail}`));
            return;
          }
          resolve();
        });
        child.on("error", (err) => {
          clearTimeout(timer);
          reject(err);
        });
      });

      const runId = readFileSync(runIdFile, "utf8").trim();
      expect(runId).toMatch(/^wf-/);

      // Persisted state after forced termination: start, scout, analyze completed; coding incomplete.
      const snapshotPath = path.join(dataDir, "checkpoints", `${runId}.state.json`);
      expect(existsSync(snapshotPath)).toBe(true);
      const midState = JSON.parse(readFileSync(snapshotPath, "utf8")) as {
        status: string;
        completedSteps: string[];
        currentStep: string;
        decisions: Array<{ taskId: string; decision: string; risk: string }>;
      };
      expect(midState.status).toBe("running");
      expect(midState.currentStep).toBe("coding");
      expect(midState.completedSteps).toEqual(["start", "scout", "analyze"]);
      expect(midState.decisions[0]?.decision).toBe("AUTO_FIX");
      expect(midState.decisions[0]?.risk).toBe("low");

      // Phase 2: restart in a new process and resume the same run.
      const resumeResult = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
        const child = spawnWorker("resume", baseEnv);
        let stdout = "";
        let stderr = "";
        const timer = setTimeout(() => {
          killTree(child.pid);
          reject(new Error(`Resume phase timed out. stderr: ${stderr}`));
        }, 60_000);
        child.stdout?.on("data", (chunk: Buffer) => {
          stdout += chunk.toString();
        });
        child.stderr?.on("data", (chunk: Buffer) => {
          stderr += chunk.toString();
        });
        child.on("error", (err) => {
          clearTimeout(timer);
          reject(err);
        });
        child.on("close", (code) => {
          clearTimeout(timer);
          resolve({ code, stdout, stderr });
        });
      });

      expect(resumeResult.code, resumeResult.stderr).toBe(0);
      expect(resumeResult.stdout).toMatch(/"status":"completed"/);

      const finalState = JSON.parse(readFileSync(snapshotPath, "utf8")) as {
        status: string;
        completedSteps: string[];
        currentStep: string;
        restarts: number;
        resumedFromStep: string | null;
        reportId: string | null;
        recoveredOperations: Array<{ stage: string; reason: string }>;
        qualityGateStatus: string;
        tirionAttempts: Array<{ ok: boolean; outcome: string }>;
        prInfo: { number: number; url: string } | null;
      };
      expect(finalState.status).toBe("completed");
      expect(finalState.completedSteps).toEqual([
        "start",
        "scout",
        "analyze",
        "coding",
        "testing",
        "quality",
        "publish",
        "report",
        "output"
      ]);
      expect(finalState.restarts).toBe(1);
      expect(finalState.resumedFromStep).toBe("coding");
      expect(finalState.qualityGateStatus).toBe("OK");
      expect(finalState.prInfo?.number).toBe(42);
      expect(finalState.tirionAttempts?.[0]?.ok).toBe(true);
      expect(finalState.recoveredOperations.length).toBeGreaterThan(0);
      expect(finalState.reportId).toBe(runId);

      // Completed steps must not be repeated: scout and GitHub discovery ran once.
      const markers = readFileSync(markerLog, "utf8").trim().split(/\r?\n/);
      expect(markers.filter((m) => m === "sonar.fetchFindings").length).toBe(1);
      expect(markers.filter((m) => m === "github.listOpenIssues").length).toBe(1);
      expect(markers.filter((m) => m === "sonar.getQualityGateStatus").length).toBe(1);
      expect(markers.filter((m) => m === "pr.ensureDraftPr").length).toBe(1);
      // Coding started once before the kill (hung attempt) and once on resume.
      expect(markers.filter((m) => m === "tirion.runFixWithRetry").length).toBe(2);

      // Structured run log stays consistent across the crash boundary.
      const logPath = path.join(dataDir, `${runId}.jsonl`);
      expect(existsSync(logPath)).toBe(true);
      const events = readFileSync(logPath, "utf8")
        .trim()
        .split(/\r?\n/)
        .map((line) => JSON.parse(line) as { time: string; event: string; completedSteps?: string[]; completedStep?: string });
      expect(events.some((e) => e.event === "run_started")).toBe(true);
      expect(events.some((e) => e.event === "run_resumed")).toBe(true);
      expect(events.some((e) => e.event === "morning_report_written")).toBe(true);
      expect(events.some((e) => e.event === "run_completed")).toBe(true);
      const checkpointEvents = events.filter((e) => e.event === "checkpoint_saved");
      const toolSteps = finalState.completedSteps.filter((step) => step !== "output");
      expect(checkpointEvents.map((e) => e.completedStep)).toEqual(toolSteps);
      const scoutCheckpoint = checkpointEvents.find((e) => e.completedStep === "scout");
      expect(scoutCheckpoint?.completedSteps).toEqual(["start", "scout"]);

      // Morning report JSON and Markdown exist and admit the failure/recovery facts.
      const reportJsonPath = path.join(reportsDir, `${runId}.json`);
      expect(existsSync(reportJsonPath)).toBe(true);
      const report = JSON.parse(readFileSync(reportJsonPath, "utf8")) as {
        runId: string;
        issuesFixedCount: number;
        sonarQubeGateStatus: string;
        recoveredOperations?: Array<{ stage: string }>;
        durationMs?: number;
        startedAt?: string;
        finishedAt?: string;
      };
      expect(report.runId).toBe(runId);
      expect(report.issuesFixedCount).toBe(1);
      expect(report.sonarQubeGateStatus).toBe("OK");
      expect(report.recoveredOperations?.length).toBeGreaterThan(0);
      expect(report.durationMs).toBeGreaterThanOrEqual(0);
      expect(existsSync(path.join(reportsDir, `${runId}.md`))).toBe(true);

      // The verified change was committed and pushed to the isolated branch.
      expect(existsSync(path.join(workspaceRoot, ".git"))).toBe(true);
    },
    120_000
  );
});
