import { DurableWorkflowEngine } from "@reponight/orchestration";
import { RepoNightStateStore } from "@reponight/persistence";
import { GitHubService } from "@reponight/integrations";
import { SonarQubeService } from "@reponight/integrations";
import { loadConfig } from "@reponight/shared";
import { buildTirionProviderEnv } from "@reponight/shared";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function hasDiscoveredSonarQubeFindings(issuesDiscovered?: number): boolean {
  return (issuesDiscovered ?? 0) > 0;
}

async function main() {
  const config = loadConfig();
  const dataDir = config.resolvedDataDir;
  const reportsDir = config.resolvedReportsDir;
  const workspaceDir = path.join(dataDir, "workspace");

  // Allow both validation repo and NightShift main repo
  const allowlist = ["mnp210/reponight-validation", "mnp210/nightshift"];

  console.log("=== Preflight ===");
  console.log("Target repo: mnp210/NightShift");
  console.log("Allowlist:", allowlist.join(", "));
  console.log("Workspace dir:", workspaceDir);
  console.log("GitHub configured:", config.GITHUB_TOKEN.trim() ? "yes" : "no");
  console.log("SonarQube configured:", config.SONARQUBE_TOKEN.trim() ? "yes" : "no");
  console.log("SonarQube project key:", config.SONARQUBE_PROJECT_KEY);
  console.log("Omega provider:", config.OMEGA_MODEL_PROVIDER);
  console.log("Omega model:", config.OMEGA_MODEL_ID);
  console.log("Tirion home:", config.TIRION_HOME || "(default)");
  console.log("SonarQube Free Tier:", config.SONARQUBE_FREE_TIER);

  const stateStore = new RepoNightStateStore(dataDir, reportsDir);

  // Real GitHub integration
  const github = new GitHubService({ token: config.GITHUB_TOKEN });
  const ghStatus = await github.checkConnection();
  console.log("GitHub connected:", ghStatus.connected, "login:", ghStatus.login);

  // Real SonarQube integration
  const sonarqube = new SonarQubeService({
    token: config.SONARQUBE_TOKEN,
    hostUrl: config.SONARQUBE_HOST_URL,
    mcpUrl: config.SONARQUBE_MCP_URL,
    organization: config.SONARQUBE_ORGANIZATION,
  });
  const sqStatus = await sonarqube.checkConnection();
  console.log("SonarQube connected:", sqStatus.connected);
  console.log("SonarQube tools:", sqStatus.readOnlyTools.join(", "));

  // Build Tirion provider env (excludes secrets)
  const tirionProviderEnv = buildTirionProviderEnv(config);
  console.log("Tirion env keys:", Object.keys(tirionProviderEnv).join(", "));
  console.log("GITHUB_TOKEN leaked:", Boolean(tirionProviderEnv.GITHUB_TOKEN));
  console.log("SONARQUBE_TOKEN leaked:", Boolean(tirionProviderEnv.SONARQUBE_TOKEN));

  // Verify the validation repo has the issue
  console.log("\n=== Checking GitHub Issues ===");
  const repoIssues = await github.listOpenIssues("mnp210", "NightShift", { page: 1, pageSize: 10 });
  console.log("Open issues found:", repoIssues.items.length);
  for (const issue of repoIssues.items) {
    console.log(`  - #${issue.number}: ${issue.title}`);
  }

  // Connect the repository with SonarQube config
  console.log("\n=== Connecting Repository ===");
  stateStore.upsertRepository({
    id: "mnp210/NightShift",
    owner: "mnp210",
    name: "NightShift",
    fullName: "mnp210/NightShift",
    defaultBranch: "main",
    htmlUrl: "https://github.com/mnp210/NightShift",
    connectedAt: new Date().toISOString(),
    sonarQube: {
      projectKey: config.SONARQUBE_PROJECT_KEY,
      organization: config.SONARQUBE_ORGANIZATION,
      hostUrl: config.SONARQUBE_HOST_URL,
      qualityGateStatus: "OK",
      lastAnalyzedAt: new Date().toISOString(),
    },
    openIssuesCount: repoIssues.items.length,
    sonarFindingsCount: 0,
  });
  console.log("Repository connected with SonarQube project:", config.SONARQUBE_PROJECT_KEY);

  // Create the engine
  const engine = new DurableWorkflowEngine(dataDir, path.join(dataDir, "checkpoints"), {
    stateStore,
    github,
    sonarqube,
    workspaceRoot: workspaceDir,
    repoAllowlist: allowlist,
    githubToken: config.GITHUB_TOKEN,
    tirionCliPath: config.TIRION_CLI_PATH,
    tirionTimeoutSeconds: config.TIRION_TIMEOUT_SECONDS,
    tirionMaxAttempts: config.TIRION_MAX_ATTEMPTS,
    tirionInheritEnv: false,
    tirionProviderEnv,
    omegaModelProvider: config.OMEGA_MODEL_PROVIDER,
    omegaModelId: config.OMEGA_MODEL_ID,
    ollamaBaseUrl: config.OLLAMA_BASE_URL,
    sonarqubeFreeTier: config.SONARQUBE_FREE_TIER,
    reportsDir,
    logsDir: dataDir,
    secrets: [config.GITHUB_TOKEN, config.SONARQUBE_TOKEN].filter(Boolean),
  });

  console.log("\n=== Creating Workflow Run ===");
  const run = engine.createRun({
    repositoryId: "mnp210/NightShift",
    repositoryFullName: "mnp210/NightShift",
    taskTypes: ["bug", "code_smell"],
    maxFixes: 1,
    maxDurationMinutes: 60,
  });

  console.log("Run ID:", run.id);
  console.log("Repository:", run.repositoryFullName);
  console.log("Status:", run.status);
  console.log("Max fixes:", run.config.maxFixes);

  console.log("\n=== Starting Workflow ===");
  const startResult = await engine.startRun(run.id);
  console.log("Start result:", JSON.stringify(startResult));

  console.log("\n=== Waiting for Completion ===");
  const finished = await engine.waitForRun(run.id, 300_000);
  console.log("Final status:", finished?.status);
  console.log("Report ID:", finished?.reportId);
  console.log("Quality gate:", finished?.qualityGateStatus);
  console.log("Issues discovered:", finished?.issuesDiscovered);
  console.log("Fixes proposed:", finished?.fixesProposed);
  console.log("Tests passed:", finished?.testsPassed);
  console.log("Tests failed:", finished?.testsFailed);
  console.log("Pending PRs:", finished?.pendingPullRequests);
  console.log("Error message:", finished?.errorMessage);

  // Get checkpoints
  const checkpoints = engine.getCheckpoints(run.id);
  console.log("\n=== Checkpoints ===");
  for (const cp of checkpoints) {
    console.log(`  superstep=${cp.superstep} phase=${cp.phase} completed=${cp.completedNodeIds.join(",")} next=${cp.nextNodeIds.join(",")} savedAt=${cp.savedAt}`);
  }

  // Get the run details
  const runDetail = engine.getRun(run.id);
  console.log("\n=== Run Activities ===");
  for (const activity of runDetail?.activities ?? []) {
    console.log(`  [${activity.timestamp}] ${activity.agent}: ${activity.status} - ${activity.message}`);
  }

  // Verify final state
  console.log("\n=== Verification ===");
  console.log("Run completed:", finished?.status === "completed" || finished?.status === "failed");
  console.log("Has report:", Boolean(finished?.reportId));
  console.log("Checkpoints persisted:", checkpoints.length > 0);
  console.log("Activities recorded:", (runDetail?.activities.length ?? 0) > 0);
  console.log("Real SonarQube findings discovered:", hasDiscoveredSonarQubeFindings(finished?.issuesDiscovered));
  console.log("No secrets leaked to Tirion:", !tirionProviderEnv.GITHUB_TOKEN && !tirionProviderEnv.SONARQUBE_TOKEN);

  await sonarqube.close();
  engine.close();

  console.log("\n=== Workflow Complete ===");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error("WORKFLOW FAILED:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
