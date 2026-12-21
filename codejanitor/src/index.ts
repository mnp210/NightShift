import { pathToFileURL } from "node:url";
import {
  ConfigValidationError,
  collectSecretsFromConfig,
  loadConfig,
} from "./config/index.js";
import {
  getGitBranch,
  isWorkspaceClean,
} from "./integrations/github/index.js";
import { SonarMcpAdapter } from "./integrations/sonar/index.js";
import { TirionWorker } from "./integrations/tirion/index.js";
import { JsonlLogger } from "./logging/index.js";
import { writeMorningReport } from "./reports/index.js";
import { CheckpointStore } from "./state/index.js";
import { generateRunId, runNightShiftCycle } from "./workflow/index.js";

type ParsedArgs = {
  command: string;
  flags: Record<string, string | boolean>;
};

export function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const args = [...argv];
  const command = args[0] && !args[0].startsWith("-") ? args.shift()! : "run";
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (!token.startsWith("--")) {
      continue;
    }
    const eqIndex = token.indexOf("=");
    if (eqIndex !== -1) {
      const key = token.slice(2, eqIndex);
      const val = token.slice(eqIndex + 1);
      flags[key] = val;
      continue;
    }
    const key = token.slice(2);
    const next = args[i + 1];
    if (next && !next.startsWith("--")) {
      flags[key] = next;
      i++;
    } else {
      flags[key] = true;
    }
  }

  return { command, flags };
}

function getStringFlag(
  flags: Record<string, string | boolean>,
  key: string,
): string | undefined {
  const val = flags[key];
  return typeof val === "string" ? val : undefined;
}

function printUsage(): void {
  console.log(`CodeJanitor CLI

Usage:
  codejanitor check [--live-sonar] [--tirion-smoke]
  codejanitor run [--run-id <id>] [--resume]
  codejanitor overnight [--interval-ms <ms>] [--duration-hours <hours>]
  codejanitor status [--run-id <id>]
  codejanitor report [--run-id <id>]
`);
}

async function handleCheck(flags: Record<string, string | boolean>): Promise<number> {
  const config = loadConfig();
  const secrets = collectSecretsFromConfig(config);
  const runId = `check-${generateRunId()}`;
  const logger = new JsonlLogger(config.runsDir, runId, secrets);

  const branch = await getGitBranch(config.targetRepoPath);
  const { clean } = await isWorkspaceClean(config.targetRepoPath);
  logger.log("orchestrator", "config_checked", {
    targetRepoPath: config.targetRepoPath,
    branch,
    clean,
    sonarQubeOrg: config.sonarQubeOrg,
    sonarQubeProjectKey: config.sonarQubeProjectKey,
  });

  console.log(`Config OK.`);
  console.log(`Target repo: ${config.targetRepoPath} (branch=${branch}, clean=${clean})`);
  console.log(`SonarQube project: ${config.sonarQubeProjectKey} (org=${config.sonarQubeOrg})`);

  if (flags["live-sonar"]) {
    const sonar = new SonarMcpAdapter({
      url: config.sonarQubeMcpUrl,
      token: config.sonarQubeToken,
      organization: config.sonarQubeOrg,
      projectKey: config.sonarQubeProjectKey,
    });
    try {
      const tools = await sonar.listReadOnlyTools();
      const issues = await sonar.fetchOpenIssues({ branch: config.sonarQubeBranch });
      console.log(`SonarQube MCP OK: ${tools.length} read-only tools, ${issues.length} open issues.`);
      for (const issue of issues.slice(0, 5)) {
        console.log(`  - ${issue.key} [${issue.rule}] ${issue.filePath ?? "unknown"}:${issue.line ?? "?"}`);
      }
    } finally {
      await sonar.close();
    }
  }

  if (flags["tirion-smoke"]) {
    const tirion = new TirionWorker({
      tirionBin: config.tirionBin,
      targetRepoPath: config.targetRepoPath,
      allowlist: config.targetRepoAllowlist,
      timeoutSeconds: 120,
      maxAttempts: 1,
    });
    const res = await tirion.runOnce(
      "Inspect this repository and explain the test commands. Do not edit files.",
      { readOnly: true },
    );
    console.log(`Tirion smoke test: ok=${res.ok}, outcome=${res.outcome}, sessionId=${res.sessionId}`);
  }

  return 0;
}

async function handleRun(flags: Record<string, string | boolean>): Promise<number> {
  const config = loadConfig();
  const runId = getStringFlag(flags, "run-id");
  const resume = Boolean(flags.resume);

  const result = await runNightShiftCycle({
    config,
    runId,
    resume,
  });

  console.log(`Run ${result.checkpoint.runId} finished: status=${result.checkpoint.status}`);
  console.log(`Resumed: ${result.resumed}`);
  console.log(`Completed steps: ${result.checkpoint.completedSteps.join(", ")}`);
  console.log(`Log: ${result.logPath}`);
  console.log(`Report: ${result.reportPath}`);

  return result.checkpoint.status === "FAILED" ? 1 : 0;
}

async function handleOvernight(flags: Record<string, string | boolean>): Promise<number> {
  const config = loadConfig();
  const intervalOverride = getStringFlag(flags, "interval-ms");
  const durationOverride = getStringFlag(flags, "duration-hours");

  const intervalMs = intervalOverride ? Number(intervalOverride) : config.overnightIntervalMs;
  const durationHours = durationOverride
    ? Number(durationOverride)
    : config.overnightDurationHours;

  const totalDurationMs = Math.max(1, durationHours * 3600 * 1000);
  const startTime = Date.now();
  const deadline = startTime + totalDurationMs;

  const daemonRunId = getStringFlag(flags, "run-id") ?? `overnight-${generateRunId()}`;
  const secrets = collectSecretsFromConfig(config);
  const daemonLogger = new JsonlLogger(config.runsDir, daemonRunId, secrets);
  const checkpointStore = new CheckpointStore(config.stateDir);

  let stopRequested = false;
  const onStop = (signal: string) => {
    stopRequested = true;
    daemonLogger.log("orchestrator", "daemon_signal_received", { signal });
  };
  process.once("SIGINT", () => onStop("SIGINT"));
  process.once("SIGTERM", () => onStop("SIGTERM"));

  daemonLogger.log("orchestrator", "overnight_started", {
    durationHours,
    intervalMs,
    sonarProjectKey: config.sonarQubeProjectKey,
    targetRepoPath: config.targetRepoPath,
  });

  let cycle = 0;
  while (!stopRequested && Date.now() < deadline) {
    cycle++;
    const latest = checkpointStore.loadLatest();
    const shouldResumeIncomplete =
      latest !== null && latest.status === "RUNNING";
    const cycleRunId = shouldResumeIncomplete
      ? latest.runId
      : `${daemonRunId}-c${String(cycle).padStart(3, "0")}`;

    daemonLogger.log("orchestrator", "overnight_cycle_started", {
      cycle,
      cycleRunId,
      resume: shouldResumeIncomplete,
    });

    try {
      const result = await runNightShiftCycle({
        config,
        runId: cycleRunId,
        resume: shouldResumeIncomplete,
      });
      daemonLogger.log("orchestrator", "overnight_cycle_finished", {
        cycle,
        cycleRunId,
        status: result.checkpoint.status,
        issueKey: result.checkpoint.issueKey,
        verification: result.checkpoint.verification?.decision ?? null,
      });
    } catch (err) {
      daemonLogger.log("orchestrator", "overnight_cycle_error", {
        cycle,
        cycleRunId,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    const remainingMs = deadline - Date.now();
    if (stopRequested || remainingMs <= 0) {
      break;
    }

    const waitMs = Math.min(intervalMs, remainingMs);
    daemonLogger.log("orchestrator", "overnight_sleeping", { waitMs });
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }

  daemonLogger.log("orchestrator", "overnight_finished", {
    cyclesExecuted: cycle,
    stopRequested,
  });
  return 0;
}

function handleStatus(flags: Record<string, string | boolean>): number {
  const config = loadConfig();
  const store = new CheckpointStore(config.stateDir);
  const runId = getStringFlag(flags, "run-id");
  const checkpoint = runId ? store.load(runId) : store.loadLatest();
  if (!checkpoint) {
    console.log("No saved checkpoint found.");
    return 0;
  }
  console.log(JSON.stringify({
    runId: checkpoint.runId,
    workflowId: checkpoint.workflowId,
    status: checkpoint.status,
    currentStep: checkpoint.currentStep,
    completedSteps: checkpoint.completedSteps,
    issueKey: checkpoint.issueKey,
    branch: checkpoint.branch,
    tirionSessionId: checkpoint.tirionSessionId,
    attempt: checkpoint.attempt,
    restarts: checkpoint.restarts,
    updatedAt: checkpoint.updatedAt,
  }, null, 2));
  return 0;
}

function handleReport(flags: Record<string, string | boolean>): number {
  const config = loadConfig();
  const store = new CheckpointStore(config.stateDir);
  const runId = getStringFlag(flags, "run-id");
  const checkpoint = runId ? store.load(runId) : store.loadLatest();
  if (!checkpoint) {
    console.error("No saved checkpoint found to generate a report.");
    return 1;
  }
  const logger = new JsonlLogger(
    config.runsDir,
    checkpoint.runId,
    collectSecretsFromConfig(config),
  );
  const reportPath = writeMorningReport({
    reportsDir: config.reportsDir,
    checkpoint,
    events: logger.readAll(),
    sonarProjectKey: config.sonarQubeProjectKey,
    repoPath: config.targetRepoPath,
  });
  console.log(`Report written: ${reportPath}`);
  return 0;
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const { command, flags } = parseCliArgs(argv);
  if (flags.help || command === "help") {
    printUsage();
    return 0;
  }

  try {
    switch (command) {
      case "check":
        return await handleCheck(flags);
      case "run":
        return await handleRun(flags);
      case "overnight":
        return await handleOvernight(flags);
      case "status":
        return handleStatus(flags);
      case "report":
        return handleReport(flags);
      default:
        console.error(`Unknown command: ${command}`);
        printUsage();
        return 1;
    }
  } catch (err) {
    if (err instanceof ConfigValidationError) {
      console.error(err.message);
      return 1;
    }
    console.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
}

const isEntrypoint =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    });
}
