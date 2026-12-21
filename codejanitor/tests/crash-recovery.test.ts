import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runProcess } from "../src/integrations/github/index.js";
import { CheckpointStore } from "../src/state/index.js";

async function initTempTargetRepo(): Promise<string> {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "cj-crash-repo-"));
  await runProcess("git", ["init", "-b", "main"], repoDir);
  await runProcess("git", ["config", "user.email", "test@example.com"], repoDir);
  await runProcess("git", ["config", "user.name", "CodeJanitor Crash Test"], repoDir);

  fs.mkdirSync(path.join(repoDir, "src"), { recursive: true });
  fs.writeFileSync(
    path.join(repoDir, "package.json"),
    JSON.stringify({
      name: "crash-demo",
      version: "1.0.0",
      scripts: { test: "node -e \"process.exit(0)\"" },
    }),
  );
  fs.writeFileSync(
    path.join(repoDir, "src", "calc.ts"),
    "export function add(a: number, b: number) { const unused = 0; return a + b; }\n",
  );
  await runProcess("git", ["add", "-A"], repoDir);
  await runProcess("git", ["commit", "-m", "initial commit"], repoDir);
  return repoDir;
}

test("Crash recovery: killing child process mid-run resumes from saved checkpoint without repeating completed steps", async () => {
  const targetRepo = await initTempTargetRepo();
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "cj-crash-work-"));
  const stateDir = path.join(workDir, "state");
  const runsDir = path.join(workDir, "runs");
  const reportsDir = path.join(workDir, "reports");
  const markerLog = path.join(workDir, "step-executions.log");
  const projectRoot = process.cwd();

  const jsRunner = path.join(workDir, "crash-runner.mjs");
  fs.writeFileSync(
    jsRunner,
    `
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

async function run() {
const projectRoot = process.env.CJ_PROJECT_ROOT;
const { runNightShiftCycle } = await import(pathToFileURL(path.join(projectRoot, "dist/workflow/index.js")).href);
const { loadConfig } = await import(pathToFileURL(path.join(projectRoot, "dist/config/index.js")).href);
const gitMod = await import(pathToFileURL(path.join(projectRoot, "dist/integrations/github/index.js")).href);

const config = loadConfig({
  SONARQUBE_TOKEN: "mock-token-1234",
  SONARQUBE_ORG: "demo-org",
  SONARQUBE_PROJECT_KEY: "demo-proj",
  TARGET_REPO_PATH: process.env.CJ_TARGET_REPO,
  CODEJANITOR_STATE_DIR: process.env.CJ_STATE_DIR,
  CODEJANITOR_RUNS_DIR: process.env.CJ_RUNS_DIR,
  CODEJANITOR_REPORTS_DIR: process.env.CJ_REPORTS_DIR,
}, projectRoot, { loadDotenv: false });

const markerLog = process.env.CJ_MARKER_LOG;
const mode = process.env.CJ_MODE;

const result = await runNightShiftCycle({
  config,
  runId: "run-crash-test-001",
  resume: mode === "resume",
  deps: {
    sonar: {
      fetchOpenIssues: async () => {
        fs.appendFileSync(markerLog, "sonar.fetchOpenIssues\\n");
        return [{
          key: "AY-CRASH-1",
          projectKey: "demo-proj",
          rule: "typescript:S1481",
          message: "Remove unused variable 'unused'",
          filePath: "src/calc.ts",
          line: 1,
          severity: "MINOR",
          impact: ["MAINTAINABILITY:LOW"],
          status: "OPEN",
          type: "CODE_SMELL",
        }];
      },
      getQualityGateStatus: async () => {
        fs.appendFileSync(markerLog, "sonar.getQualityGateStatus\\n");
        return { status: "PASSED", conditions: [], rawSummary: "Quality gate PASSED" };
      },
      close: async () => {},
    },
    tirion: {
      maxAttempts: 2,
      runFixWithRetry: async ({ onAttempt }) => {
        fs.appendFileSync(markerLog, "tirion.runFixWithRetry\\n");
        if (mode === "crash") {
          console.log("READY_TO_KILL");
          await new Promise(() => {}); // hang indefinitely until killed
        }
        fs.writeFileSync(
          path.join(config.targetRepoPath, "src", "calc.ts"),
          "export function add(a: number, b: number) { return a + b; }\\n",
        );
        const res = {
          ok: true,
          outcome: "completed",
          sessionId: "tirion-sess-recovered",
          finalText: "Removed unused variable.",
          exitCode: 0,
          timedOut: false,
          stdout: "{}",
          stderr: "",
        };
        onAttempt?.(1, res);
        return { result: res, attemptsUsed: 1 };
      },
    },
    git: {
      ...gitMod,
      pushFixBranch: async () => {
        fs.appendFileSync(markerLog, "git.pushFixBranch\\n");
      },
    },
    prClient: {
      findExistingPr: async () => null,
      ensureDraftPr: async ({ headBranch, baseBranch }) => {
        fs.appendFileSync(markerLog, "pr.ensureDraftPr\\n");
        return {
          number: 101,
          url: "https://github.com/demo-org/demo-proj/pull/101",
          isDraft: true,
          headBranch,
          baseBranch,
          createdNow: true,
        };
      },
      markReadyForReview: async ({ pr }) => {
        fs.appendFileSync(markerLog, "pr.markReadyForReview\\n");
        return { ...pr, isDraft: false };
      },
    },
  },
});

console.log(JSON.stringify({ status: result.checkpoint.status, error: result.checkpoint.error, step: result.checkpoint.currentStep, restarts: result.checkpoint.restarts }));
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
`,
  );

  try {
    // Phase 1: launch child in crash mode and hard-kill it when it reaches tirion_fix
    await new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, [jsRunner], {
        cwd: projectRoot,
        env: {
          ...process.env,
          CJ_PROJECT_ROOT: projectRoot,
          CJ_TARGET_REPO: targetRepo,
          CJ_STATE_DIR: stateDir,
          CJ_RUNS_DIR: runsDir,
          CJ_REPORTS_DIR: reportsDir,
          CJ_MARKER_LOG: markerLog,
          CJ_MODE: "crash",
        },
        shell: false,
        windowsHide: true,
      });

      let stdout = "";
      let stderr = "";
      let killed = false;
      child.stderr?.on("data", (d) => {
        stderr += d.toString();
      });
      child.stdout?.on("data", (chunk) => {
        const text = chunk.toString();
        stdout += text;
        if (text.includes("READY_TO_KILL") && !killed) {
          killed = true;
          if (process.platform === "win32" && child.pid) {
            spawn("taskkill", ["/F", "/T", "/PID", String(child.pid)], {
              shell: false,
              stdio: "ignore",
              windowsHide: true,
            });
          } else {
            child.kill("SIGKILL");
          }
        }
      });

      const phase1Timer = setTimeout(
        () => reject(new Error(`Phase 1 timed out. stderr: ${stderr}`)),
        25_000,
      );
      phase1Timer.unref();

      child.on("error", (err) => {
        clearTimeout(phase1Timer);
        reject(err);
      });
      child.on("close", (code) => {
        clearTimeout(phase1Timer);
        if (!killed) {
          reject(new Error(`Phase 1 exited early (code=${code}) before READY_TO_KILL. stdout: ${stdout} | stderr: ${stderr}`));
          return;
        }
        resolve();
      });
    });

    const store = new CheckpointStore(stateDir);
    const midCheckpoint = store.load("run-crash-test-001");
    assert.ok(midCheckpoint);
    assert.equal(midCheckpoint.status, "RUNNING");
    assert.deepEqual(midCheckpoint.completedSteps, ["start", "scan", "plan", "branch_created"]);
    assert.equal(midCheckpoint.currentStep, "tirion_fix");

    // Phase 2: restart in resume mode
    const phase2Out = await new Promise<string>((resolve, reject) => {
      const child = spawn(process.execPath, [jsRunner], {
        cwd: projectRoot,
        env: {
          ...process.env,
          CJ_PROJECT_ROOT: projectRoot,
          CJ_TARGET_REPO: targetRepo,
          CJ_STATE_DIR: stateDir,
          CJ_RUNS_DIR: runsDir,
          CJ_REPORTS_DIR: reportsDir,
          CJ_MARKER_LOG: markerLog,
          CJ_MODE: "resume",
        },
        shell: false,
        windowsHide: true,
      });
      let stdout = "";
      let stderr = "";
      child.stdout?.on("data", (d) => {
        stdout += d.toString();
      });
      child.stderr?.on("data", (d) => {
        stderr += d.toString();
      });
      child.on("error", reject);
      child.on("close", (code) => {
        if (code !== 0) {
          reject(new Error(`Resume exited with ${code}: ${stderr}`));
        } else {
          resolve(stdout);
        }
      });
    });

    assert.match(phase2Out, /"status":"COMPLETED"/);
    assert.match(phase2Out, /"restarts":1/);

    const finalCp = store.load("run-crash-test-001");
    assert.ok(finalCp);
    assert.equal(finalCp.status, "COMPLETED");
    assert.equal(finalCp.restarts, 1);
    assert.equal(finalCp.resumedFromStep, "tirion_fix");
    assert.equal(finalCp.verification?.decision, "PASS");

    // Verify completed steps (sonar.fetchOpenIssues) ran ONCE, NOT twice!
    const markers = fs.readFileSync(markerLog, "utf8").trim().split(/\r?\n/);
    assert.equal(
      markers.filter((m) => m === "sonar.fetchOpenIssues").length,
      1,
      `Expected sonar.fetchOpenIssues once, got markers: ${markers.join(", ")}`,
    );
    assert.equal(markers.filter((m) => m === "pr.ensureDraftPr").length, 1);
    assert.equal(markers.filter((m) => m === "pr.markReadyForReview").length, 1);

    // Verify JSONL log records run_started, run_resumed, and morning_report_written
    const logLines = fs
      .readFileSync(path.join(runsDir, "run-crash-test-001.jsonl"), "utf8")
      .trim()
      .split(/\r?\n/)
      .map((l) => JSON.parse(l) as { event: string });
    assert.ok(logLines.some((e) => e.event === "run_started"));
    assert.ok(logLines.some((e) => e.event === "run_resumed"));
    assert.ok(logLines.some((e) => e.event === "morning_report_written"));

    // Verify Morning Report exists
    assert.ok(fs.existsSync(path.join(reportsDir, "run-crash-test-001.md")));
  } finally {
    fs.rmSync(targetRepo, { recursive: true, force: true });
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});
