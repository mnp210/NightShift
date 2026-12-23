/**
 * RepoNight CLI runner.
 *
 * Usage:
 *   tsx scripts/night-shift-runner.ts --repo owner/name [--sonar-key key] [--resume] [--run-id id]
 *
 * - Without --resume: creates and runs a new Night Shift workflow.
 * - With --resume (no --run-id): resumes the most recent interrupted run.
 * - With --resume --run-id <id>: resumes that specific run.
 */
import path from "node:path";
import { loadConfig, materializeRuntimeTirionEnv } from "@reponight/shared";
import { RepoNightStateStore, RuntimeSettingsStore } from "@reponight/persistence";
import { DurableWorkflowEngine } from "@reponight/orchestration";
import { GitHubService, SonarQubeService } from "@reponight/integrations";

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith("--")) {
      flags[key] = next;
      i++;
    } else {
      flags[key] = true;
    }
  }
  return flags;
}

async function main(): Promise<void> {
  const flags = parseArgs(process.argv.slice(2));
  const config = loadConfig();
  const stateStore = new RepoNightStateStore(config.resolvedDataDir, config.resolvedReportsDir);
  const checkpointDir = path.join(config.resolvedDataDir, "checkpoints");
  const runtimeSettingsStore = new RuntimeSettingsStore(config.resolvedDataDir, {
    aiProviderMode: "ollama",
    ollamaBaseUrl: config.OLLAMA_BASE_URL,
    ollamaModel: config.OMEGA_MODEL_ID
  });
  const resolvedProvider = materializeRuntimeTirionEnv(
    config.resolvedDataDir,
    config,
    runtimeSettingsStore.getSettings(),
    runtimeSettingsStore.getSessionCloudApiKey()
  );

  const github = new GitHubService({ token: config.GITHUB_TOKEN });
  const sonarqube = new SonarQubeService({
    token: config.SONARQUBE_TOKEN,
    hostUrl: config.SONARQUBE_HOST_URL,
    mcpUrl: config.SONARQUBE_MCP_URL,
    organization: config.SONARQUBE_ORGANIZATION,
    projectKey: config.SONARQUBE_PROJECT_KEY,
    publicReadOnly: config.SONARQUBE_PUBLIC_READ_ONLY
  });

  const engine = new DurableWorkflowEngine(config.resolvedDataDir, checkpointDir, {
    stateStore,
    github,
    sonarqube,
    workspaceRoot: config.resolvedWorkspaceDir,
    repoAllowlist: config.repoAllowlist,
    githubToken: config.GITHUB_TOKEN,
    tirionCliPath: config.TIRION_CLI_PATH,
    tirionTimeoutSeconds: config.TIRION_TIMEOUT_SECONDS,
    tirionMaxAttempts: config.TIRION_MAX_ATTEMPTS,
    tirionInheritEnv: false,
    tirionProviderEnv: resolvedProvider.env,
    getDynamicRuntimeConfig: () => {
      const resolved = materializeRuntimeTirionEnv(
        config.resolvedDataDir,
        config,
        runtimeSettingsStore.getSettings(),
        runtimeSettingsStore.getSessionCloudApiKey()
      );
      return {
        omegaModelProvider: resolved.provider,
        omegaModelId: resolved.modelId,
        ollamaBaseUrl: resolved.ollamaBaseUrl,
        tirionProviderEnv: resolved.env,
        secrets: resolved.secrets
      };
    },
    omegaModelProvider: resolvedProvider.provider,
    omegaModelId: resolvedProvider.modelId,
    ollamaBaseUrl: resolvedProvider.ollamaBaseUrl,
    sonarqubeFreeTier: config.SONARQUBE_FREE_TIER,
    reportsDir: config.resolvedReportsDir,
    logsDir: config.resolvedDataDir,
    secrets: [
      config.GITHUB_TOKEN,
      config.SONARQUBE_TOKEN,
      config.OPENAI_API_KEY,
      config.ANTHROPIC_API_KEY,
      config.GOOGLE_API_KEY
    ].filter(Boolean)
  });

  try {
    if (flags.resume) {
      const requestedId = typeof flags["run-id"] === "string" ? flags["run-id"] : null;
      const runIds = requestedId ? [requestedId] : engine.findInterruptedRunIds();
      if (runIds.length === 0) {
        console.log("No interrupted runs found to resume.");
        return;
      }
      for (const runId of runIds) {
        const result = await engine.resumeRun(runId);
        console.log(`Resuming ${runId} (status=${result.status}, resumed=${result.resumed})`);
        const finished = await engine.waitForRun(runId, 30 * 60 * 1000);
        console.log(
          JSON.stringify(
            {
              runId,
              status: finished?.status ?? "unknown",
              issuesDiscovered: finished?.issuesDiscovered ?? 0,
              fixesProposed: finished?.fixesProposed ?? 0,
              testsPassed: finished?.testsPassed ?? 0,
              testsFailed: finished?.testsFailed ?? 0,
              qualityGateStatus: finished?.qualityGateStatus ?? "NOT_CONFIGURED",
              reportId: finished?.reportId ?? null,
              errorMessage: finished?.errorMessage ?? null
            },
            null,
            2
          )
        );
      }
      return;
    }

    const repoFullName = typeof flags.repo === "string" ? flags.repo : null;
    if (!repoFullName || repoFullName.split("/").length !== 2) {
      console.error("Usage: tsx scripts/night-shift-runner.ts --repo owner/name [--sonar-key key] [--sonar-org org] [--max-fixes n] [--resume]");
      process.exitCode = 1;
      return;
    }
    const [owner, name] = repoFullName.split("/") as [string, string];

    const existing = stateStore.getRepositoryByFullName(repoFullName);
    const sonarKey =
      typeof flags["sonar-key"] === "string"
        ? flags["sonar-key"]
        : existing?.sonarQube?.projectKey || config.SONARQUBE_PROJECT_KEY;
    const sonarOrg =
      typeof flags["sonar-org"] === "string"
        ? flags["sonar-org"]
        : existing?.sonarQube?.organization ?? config.SONARQUBE_ORGANIZATION;

    const connection = existing ?? {
      id: `gh-${owner}-${name}`,
      owner,
      name,
      fullName: repoFullName,
      defaultBranch: "main",
      htmlUrl: `https://github.com/${repoFullName}`,
      connectedAt: new Date().toISOString(),
      sonarQube: null,
      openIssuesCount: 0,
      sonarFindingsCount: 0
    };
    if (sonarKey) {
      connection.sonarQube = {
        projectKey: sonarKey,
        organization: sonarOrg,
        hostUrl: config.SONARQUBE_HOST_URL,
        qualityGateStatus: connection.sonarQube?.qualityGateStatus ?? "NONE",
        ...(connection.sonarQube?.lastAnalyzedAt
          ? { lastAnalyzedAt: connection.sonarQube.lastAnalyzedAt }
          : {})
      };
    }
    stateStore.upsertRepository(connection);

    const maxFixes = typeof flags["max-fixes"] === "string" ? Number(flags["max-fixes"]) : config.NIGHT_SHIFT_MAX_FIXES;
    let durationMinutes = runtimeSettingsStore.getSettings().runDurationMinutes;
    if (typeof flags.minutes === "string") {
      durationMinutes = Number(flags.minutes);
      if (!Number.isFinite(durationMinutes) || durationMinutes < 5 || durationMinutes > 480) {
        console.error("--minutes must be between 5 and 480.");
        process.exitCode = 1;
        return;
      }
    }
    const run = engine.createRun({
      repositoryId: connection.id,
      repositoryFullName: connection.fullName,
      maxFixes: Number.isFinite(maxFixes) && maxFixes > 0 ? maxFixes : 1,
      maxDurationMinutes: Math.round(durationMinutes)
    });
    console.log(
      `Started run ${run.id} (branch ${run.branchName}, duration ${Math.round(durationMinutes)}m, provider ${resolvedProvider.provider}/${resolvedProvider.modelId})`
    );
    await engine.startRun(run.id);
    const finished = await engine.waitForRun(run.id, 30 * 60 * 1000);
    console.log(
      JSON.stringify(
        {
          runId: run.id,
          status: finished?.status ?? "unknown",
          issuesDiscovered: finished?.issuesDiscovered ?? 0,
          fixesProposed: finished?.fixesProposed ?? 0,
          testsPassed: finished?.testsPassed ?? 0,
          testsFailed: finished?.testsFailed ?? 0,
          qualityGateStatus: finished?.qualityGateStatus ?? "NOT_CONFIGURED",
          reportId: finished?.reportId ?? null,
          errorMessage: finished?.errorMessage ?? null
        },
        null,
        2
      )
    );
  } finally {
    engine.close();
    await sonarqube.close().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
