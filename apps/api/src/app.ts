import cors from "cors";
import express, { type Express, type Request, type Response } from "express";
import path from "node:path";
import { z } from "zod";
import {
  AGENT_DESCRIPTORS,
  REPONIGHT_VERSION,
  SAFETY_POLICY,
  buildTirionProviderEnv,
  getSanitizedCredentialStatus,
  loadConfig,
  redactErrorMessage,
  type EnvironmentHealthStatus,
  type IntegrationsStatusPayload,
  type QualityGateStatus,
  type RepoNightConfig,
  type RepositoryConnection,
  type RepositoryDetailsPayload,
  type SonarQubeProjectConfig
} from "@reponight/shared";
import { RepoNightStateStore } from "@reponight/persistence";
import {
  GitHubIntegrationError,
  GitHubService,
  SonarQubeIntegrationError,
  SonarQubeService,
  isRepositoryAllowed,
  parseGitHubFullName,
  probeGitCli,
  probeTirionCli
} from "@reponight/integrations";
import {
  getOmegaCapabilitiesSummary,
  type GitHubIntegrationPort,
  type SonarQubeIntegrationPort
} from "@reponight/orchestration";
import {
  DurableWorkflowEngine,
  ScheduleService
} from "@reponight/orchestration";

export interface CreateAppOptions {
  config?: RepoNightConfig;
  stateStore?: RepoNightStateStore;
  githubService?: GitHubIntegrationPort;
  sonarQubeService?: SonarQubeIntegrationPort;
}

const connectRepositorySchema = z.object({
  fullName: z.string().min(1, "Repository name (owner/repo) is required."),
  sonarProjectKey: z.string().trim().optional(),
  sonarOrganization: z.string().trim().optional()
});

const updateSonarAssociationSchema = z.object({
  projectKey: z.string().trim().nullable(),
  organization: z.string().trim().optional()
});

function parsePaginationParam(raw: unknown, fallback: number, min: number, max: number): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) {
    return fallback;
  }
  return Math.min(max, value);
}

function getParam(req: Request, name: string): string {
  const raw = req.params[name];
  if (Array.isArray(raw)) {
    return raw[0] ?? "";
  }
  return raw ?? "";
}

function getKnownSecrets(config: RepoNightConfig): string[] {
  return [
    config.GITHUB_TOKEN,
    config.GITHUB_OAUTH_CLIENT_SECRET,
    config.SONARQUBE_TOKEN,
    config.OPENAI_API_KEY,
    config.ANTHROPIC_API_KEY,
    config.GOOGLE_API_KEY
  ].filter(Boolean);
}

export function createApp(options: CreateAppOptions = {}): Express {
  const config = options.config ?? loadConfig();
  const knownSecrets = getKnownSecrets(config);
  const stateStore =
    options.stateStore ??
    new RepoNightStateStore(config.resolvedDataDir, config.resolvedReportsDir);

  const githubService: GitHubIntegrationPort =
    options.githubService ??
    new GitHubService({
      token: config.GITHUB_TOKEN
    });

  const sonarQubeService: SonarQubeIntegrationPort =
    options.sonarQubeService ??
    new SonarQubeService({
      token: config.SONARQUBE_TOKEN,
      hostUrl: config.SONARQUBE_HOST_URL,
      mcpUrl: config.SONARQUBE_MCP_URL,
      organization: config.SONARQUBE_ORGANIZATION,
      projectKey: config.SONARQUBE_PROJECT_KEY,
      publicReadOnly: config.SONARQUBE_PUBLIC_READ_ONLY
    });

  const checkpointDir = path.join(config.resolvedDataDir, "checkpoints");

  const workflowEngine = new DurableWorkflowEngine(
    config.resolvedDataDir,
    checkpointDir,
    {
      stateStore,
      github: githubService,
      sonarqube: sonarQubeService,
      workspaceRoot: config.resolvedWorkspaceDir,
      repoAllowlist: config.repoAllowlist,
      githubToken: config.GITHUB_TOKEN,
      tirionCliPath: config.TIRION_CLI_PATH,
      tirionTimeoutSeconds: config.TIRION_TIMEOUT_SECONDS,
      tirionMaxAttempts: config.TIRION_MAX_ATTEMPTS,
      tirionInheritEnv: false,
      tirionProviderEnv: buildTirionProviderEnv(config),
      omegaModelProvider: config.OMEGA_MODEL_PROVIDER,
      omegaModelId: config.OMEGA_MODEL_ID,
      ollamaBaseUrl: config.OLLAMA_BASE_URL,
      sonarqubeFreeTier: config.SONARQUBE_FREE_TIER,
      reportsDir: config.resolvedReportsDir,
      logsDir: config.resolvedDataDir,
      secrets: knownSecrets
    }
  );

  const scheduleService = new ScheduleService(
    config.resolvedDataDir,
    workflowEngine,
    { stateStore }
  );

  const app = express();

  app.use(
    cors({
      origin: config.REPONIGHT_CORS_ORIGIN
    })
  );
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_req: Request, res: Response) => {
    const omega = getOmegaCapabilitiesSummary();
    const git = probeGitCli();
    const tirion = probeTirionCli(config.TIRION_CLI_PATH);
    const credentials = getSanitizedCredentialStatus(config);

    const coreReady =
      omega.coreLoaded && omega.sdkLoaded && omega.memoryLoaded && git.available;

    const payload: EnvironmentHealthStatus = {
      service: "reponight-api",
      status: coreReady ? "ok" : "degraded",
      version: REPONIGHT_VERSION,
      nodeVersion: process.version,
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      omega: {
        coreLoaded: omega.coreLoaded,
        sdkLoaded: omega.sdkLoaded,
        memoryLoaded: omega.memoryLoaded
      },
      tools: {
        git,
        tirion
      },
      credentials,
      safetyPolicy: {
        autoMergeDisabled: SAFETY_POLICY.autoMergeDisabled,
        directDefaultBranchModificationForbidden:
          SAFETY_POLICY.directDefaultBranchModificationForbidden,
        isolatedBranchesRequired: SAFETY_POLICY.isolatedBranchesRequired,
        humanReviewRequired: SAFETY_POLICY.humanReviewRequired
      }
    };

    res.status(200).json(payload);
  });

  app.get("/api/dashboard", (_req: Request, res: Response) => {
    res.status(200).json(stateStore.getDashboardSnapshot());
  });

  app.get("/api/integrations/status", async (_req: Request, res: Response) => {
    const [github, sonarqube] = await Promise.all([
      githubService.checkConnection(),
      sonarQubeService.checkConnection()
    ]);

    const payload: IntegrationsStatusPayload = { github, sonarqube };
    res.status(200).json(payload);
  });

  app.get("/api/integrations/github/repositories", async (req: Request, res: Response) => {
    const page = parsePaginationParam(req.query.page, 1, 1, 100);
    const pageSize = parsePaginationParam(req.query.pageSize, 20, 1, 100);

    try {
      const result = await githubService.discoverRepositories({ page, pageSize });
      res.status(200).json(result);
    } catch (error) {
      const status = error instanceof GitHubIntegrationError ? error.statusCode : 502;
      res.status(status).json({ error: redactErrorMessage(error, knownSecrets) });
    }
  });

  app.get("/api/integrations/sonarqube/projects", async (req: Request, res: Response) => {
    const page = parsePaginationParam(req.query.page, 1, 1, 100);
    const pageSize = parsePaginationParam(req.query.pageSize, 20, 1, 100);
    const organization =
      typeof req.query.org === "string" && req.query.org.trim()
        ? req.query.org.trim()
        : undefined;
    const query =
      typeof req.query.q === "string" && req.query.q.trim() ? req.query.q.trim() : undefined;

    try {
      const result = await sonarQubeService.discoverProjects({
        organization,
        query,
        page,
        pageSize
      });
      res.status(200).json(result);
    } catch (error) {
      const status = error instanceof SonarQubeIntegrationError ? error.statusCode : 502;
      res.status(status).json({ error: redactErrorMessage(error, knownSecrets) });
    }
  });

  app.get("/api/repositories", (_req: Request, res: Response) => {
    res.status(200).json({
      repositories: stateStore.listRepositories()
    });
  });

  app.post("/api/repositories", async (req: Request, res: Response) => {
    const parsedBody = connectRepositorySchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({
        error: parsedBody.error.issues[0]?.message ?? "Invalid repository connection payload."
      });
      return;
    }

    let parsedName: { owner: string; repo: string; fullName: string };
    try {
      parsedName = parseGitHubFullName(parsedBody.data.fullName);
    } catch (error) {
      res.status(400).json({ error: redactErrorMessage(error, knownSecrets) });
      return;
    }

    if (!isRepositoryAllowed(parsedName.fullName, config.repoAllowlist)) {
      res.status(403).json({
        error: `Repository '${parsedName.fullName}' is not included in REPONIGHT_REPO_ALLOWLIST.`
      });
      return;
    }

    let repoMeta;
    try {
      repoMeta = await githubService.getRepository(parsedName.owner, parsedName.repo);
    } catch (error) {
      const status = error instanceof GitHubIntegrationError ? error.statusCode : 502;
      res.status(status).json({ error: redactErrorMessage(error, knownSecrets) });
      return;
    }

    let sonarQube: SonarQubeProjectConfig | null = null;
    let sonarFindingsCount = 0;

    const projectKey = parsedBody.data.sonarProjectKey?.trim() || "";
    const org = parsedBody.data.sonarOrganization?.trim() || config.SONARQUBE_ORGANIZATION.trim();

    if (projectKey) {
      let qualityGateStatus: QualityGateStatus = sonarQubeService.isConfigured()
        ? "NONE"
        : "NOT_CONFIGURED";
      let lastAnalyzedAt: string | undefined;

      if (sonarQubeService.isConfigured()) {
        try {
          const gate = await sonarQubeService.getQualityGateStatus({
            projectKey,
            organization: org || undefined,
            branch: repoMeta.defaultBranch
          });
          qualityGateStatus = gate.status;
          lastAnalyzedAt = new Date().toISOString();
        } catch {
          qualityGateStatus = "NONE";
        }
        try {
          const findings = await sonarQubeService.fetchFindings({
            projectKey,
            organization: org || undefined,
            branch: repoMeta.defaultBranch,
            page: 1,
            pageSize: 50
          });
          sonarFindingsCount = findings.total ?? findings.items.length;
        } catch {
          sonarFindingsCount = 0;
        }
      }

      sonarQube = {
        projectKey,
        organization: org,
        hostUrl: config.SONARQUBE_HOST_URL,
        qualityGateStatus,
        ...(lastAnalyzedAt ? { lastAnalyzedAt } : {})
      };
    }

    const existing = stateStore.getRepositoryByFullName(repoMeta.fullName);
    const connection: RepositoryConnection = {
      id: existing?.id ?? `gh-${repoMeta.id}`,
      owner: repoMeta.owner,
      name: repoMeta.name,
      fullName: repoMeta.fullName,
      defaultBranch: repoMeta.defaultBranch,
      htmlUrl: repoMeta.htmlUrl,
      connectedAt: existing?.connectedAt ?? new Date().toISOString(),
      sonarQube,
      openIssuesCount: repoMeta.openIssuesCount,
      sonarFindingsCount
    };

    stateStore.upsertRepository(connection);
    res.status(existing ? 200 : 201).json(connection);
  });

  app.get("/api/repositories/:id", async (req: Request, res: Response) => {
    const repo = stateStore.getRepositoryById(getParam(req, "id"));
    if (!repo) {
      res.status(404).json({ error: "Connected repository not found." });
      return;
    }

    const page = parsePaginationParam(req.query.page, 1, 1, 100);
    const pageSize = parsePaginationParam(req.query.pageSize, 20, 1, 100);
    const sonarPage = parsePaginationParam(req.query.sonarPage, 1, 1, 100);
    const sonarPageSize = parsePaginationParam(req.query.sonarPageSize, 20, 1, 500);
    const branch =
      typeof req.query.branch === "string" && req.query.branch.trim()
        ? req.query.branch.trim()
        : repo.defaultBranch;

    const errors: RepositoryDetailsPayload["errors"] = {};
    let issues: RepositoryDetailsPayload["issues"] = {
      items: [],
      page,
      pageSize,
      hasMore: false
    };

    try {
      issues = await githubService.listOpenIssues(repo.owner, repo.name, { page, pageSize });
    } catch (error) {
      errors.github = redactErrorMessage(error, knownSecrets);
    }

    let sonarFindings: RepositoryDetailsPayload["sonarFindings"] = null;
    let qualityGate: RepositoryDetailsPayload["qualityGate"] = null;

    if (repo.sonarQube?.projectKey) {
      if (!sonarQubeService.isConfigured()) {
        errors.sonarqube = "SONARQUBE_TOKEN is not configured on the backend.";
        qualityGate = {
          status: "NOT_CONFIGURED",
          conditions: [],
          rawSummary: "SONARQUBE_TOKEN is not configured on the backend."
        };
      } else {
        try {
          const [findingsRes, gateRes] = await Promise.all([
            sonarQubeService.fetchFindings({
              projectKey: repo.sonarQube.projectKey,
              organization: repo.sonarQube.organization || undefined,
              branch,
              page: sonarPage,
              pageSize: sonarPageSize
            }),
            sonarQubeService.getQualityGateStatus({
              projectKey: repo.sonarQube.projectKey,
              organization: repo.sonarQube.organization || undefined,
              branch
            })
          ]);
          sonarFindings = findingsRes;
          qualityGate = gateRes;
        } catch (error) {
          errors.sonarqube = redactErrorMessage(error, knownSecrets);
        }
      }
    }

    const payload: RepositoryDetailsPayload = {
      repository: repo,
      issues,
      sonarFindings,
      qualityGate,
      errors
    };

    res.status(200).json(payload);
  });

  app.patch("/api/repositories/:id/sonarqube", async (req: Request, res: Response) => {
    const repo = stateStore.getRepositoryById(getParam(req, "id"));
    if (!repo) {
      res.status(404).json({ error: "Connected repository not found." });
      return;
    }

    const parsedBody = updateSonarAssociationSchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({
        error: parsedBody.error.issues[0]?.message ?? "Invalid SonarQube configuration."
      });
      return;
    }

    const projectKey = parsedBody.data.projectKey?.trim() || null;
    if (!projectKey) {
      const updated: RepositoryConnection = {
        ...repo,
        sonarQube: null,
        sonarFindingsCount: 0
      };
      stateStore.upsertRepository(updated);
      res.status(200).json(updated);
      return;
    }

    const organization =
      parsedBody.data.organization?.trim() || config.SONARQUBE_ORGANIZATION.trim();
    let qualityGateStatus: QualityGateStatus = sonarQubeService.isConfigured()
      ? "NONE"
      : "NOT_CONFIGURED";
    let lastAnalyzedAt: string | undefined;
    let sonarFindingsCount = repo.sonarFindingsCount;

    if (sonarQubeService.isConfigured()) {
      try {
        const gate = await sonarQubeService.getQualityGateStatus({
          projectKey,
          organization: organization || undefined,
          branch: repo.defaultBranch
        });
        qualityGateStatus = gate.status;
        lastAnalyzedAt = new Date().toISOString();
      } catch (error) {
        const status = error instanceof SonarQubeIntegrationError ? error.statusCode : 502;
        res.status(status).json({ error: redactErrorMessage(error, knownSecrets) });
        return;
      }
      try {
        const findings = await sonarQubeService.fetchFindings({
          projectKey,
          organization: organization || undefined,
          branch: repo.defaultBranch,
          page: 1,
          pageSize: 50
        });
        sonarFindingsCount = findings.total ?? findings.items.length;
      } catch {
        sonarFindingsCount = 0;
      }
    }

    const updated: RepositoryConnection = {
      ...repo,
      sonarQube: {
        projectKey,
        organization,
        hostUrl: config.SONARQUBE_HOST_URL,
        qualityGateStatus,
        ...(lastAnalyzedAt ? { lastAnalyzedAt } : {})
      },
      sonarFindingsCount
    };

    stateStore.upsertRepository(updated);
    res.status(200).json(updated);
  });

  app.delete("/api/repositories/:id", (req: Request, res: Response) => {
    const removed = stateStore.removeRepository(getParam(req, "id"));
    if (!removed) {
      res.status(404).json({ error: "Connected repository not found." });
      return;
    }
    res.status(200).json({ removed: true });
  });

  app.get("/api/night-shifts", (_req: Request, res: Response) => {
    res.status(200).json({
      runs: workflowEngine.listRuns(),
      agents: AGENT_DESCRIPTORS,
      safetyPolicy: SAFETY_POLICY
    });
  });

  app.post("/api/night-shifts/start", async (req: Request, res: Response) => {
    const parsedBody = z
      .object({
        repositoryId: z.string().min(1),
        taskTypes: z.array(z.string()).optional(),
        maxFixes: z.coerce.number().int().min(1).max(50).optional(),
        maxDurationMinutes: z
          .coerce.number()
          .int()
          .min(5)
          .max(480)
          .optional()
      })
      .safeParse(req.body);

    if (!parsedBody.success) {
      res.status(400).json({
        error: parsedBody.error.issues[0]?.message ?? "Invalid start request."
      });
      return;
    }

    const repo = stateStore.getRepositoryById(parsedBody.data.repositoryId);
    if (!repo) {
      res.status(404).json({ error: "Connected repository not found." });
      return;
    }

    if (!isRepositoryAllowed(repo.fullName, config.repoAllowlist)) {
      res.status(403).json({
        error: `Repository '${repo.fullName}' is not included in REPONIGHT_REPO_ALLOWLIST.`
      });
      return;
    }

    try {
      const run = workflowEngine.createRun({
        repositoryId: repo.id,
        repositoryFullName: repo.fullName,
        taskTypes: (parsedBody.data.taskTypes ?? []) as import("@reponight/shared").MaintenanceTaskKind[],
        maxFixes: parsedBody.data.maxFixes,
        maxDurationMinutes: parsedBody.data.maxDurationMinutes
      });
      const result = await workflowEngine.startRun(run.id);
      res.status(201).json({
        runId: run.id,
        status: result.status,
        resumed: result.resumed
      });
    } catch (error) {
      res.status(409).json({
        error: error instanceof Error ? error.message : "Failed to start Night Shift run."
      });
    }
  });

  app.post("/api/night-shifts/recover", async (_req: Request, res: Response) => {
    const interrupted = workflowEngine.findInterruptedRunIds();
    const recovered: Array<{ runId: string; status?: string; resumed?: boolean; error?: string }> = [];
    for (const runId of interrupted) {
      try {
        const result = await workflowEngine.resumeRun(runId);
        recovered.push({ runId, status: result.status, resumed: result.resumed });
      } catch (error) {
        recovered.push({ runId, error: error instanceof Error ? error.message : String(error) });
      }
    }
    res.status(200).json({ interrupted, recovered });
  });

  app.post("/api/night-shifts/:id/stop", async (req: Request, res: Response) => {
    const runId = getParam(req, "id");
    const stopped = await workflowEngine.cancelRun(runId);
    if (!stopped) {
      const run = workflowEngine.getRun(runId);
      if (!run) {
        res.status(404).json({ error: "Night Shift run not found." });
        return;
      }
      res.status(409).json({
        error: `Cannot stop run '${runId}' in status '${run.status}'.`
      });
      return;
    }
    res.status(200).json({ stopped: true, runId });
  });

  app.post("/api/night-shifts/:id/resume", async (req: Request, res: Response) => {
    const runId = getParam(req, "id");
    try {
      const result = await workflowEngine.resumeRun(runId);
      res.status(200).json({
        runId: result.runId,
        status: result.status,
        resumed: result.resumed,
        checkpoint: result.checkpoint
      });
    } catch (error) {
      res.status(409).json({
        error: error instanceof Error ? error.message : "Failed to resume Night Shift run."
      });
    }
  });

  app.get("/api/night-shifts/:id", async (req: Request, res: Response) => {
    const runId = getParam(req, "id");
    const run = workflowEngine.getRun(runId);
    if (!run) {
      res.status(404).json({ error: "Night Shift run not found." });
      return;
    }
    res.status(200).json(run);
  });

  app.get("/api/night-shifts/:id/checkpoints", (_req: Request, res: Response) => {
    const runId = getParam(_req, "id");
    const checkpoints = workflowEngine.getCheckpoints(runId);
    res.status(200).json({ runId, checkpoints });
  });

  // Schedule endpoints
  app.post("/api/schedules", async (req: Request, res: Response) => {
    const parsedBody = z
      .object({
        repositoryId: z.string().min(1),
        cronExpression: z.string().min(1),
        timezone: z.string().min(1).default("UTC"),
        taskTypes: z.array(z.string()).optional(),
        maxFixes: z.coerce.number().int().min(1).max(50).optional(),
        maxDurationMinutes: z
          .coerce.number()
          .int()
          .min(5)
          .max(480)
          .optional(),
        misfirePolicy: z.enum(["run-missed", "skip-missed"]).optional()
      })
      .safeParse(req.body);

    if (!parsedBody.success) {
      res.status(400).json({
        error: parsedBody.error.issues[0]?.message ?? "Invalid schedule request."
      });
      return;
    }

    const repo = stateStore.getRepositoryById(parsedBody.data.repositoryId);
    if (!repo) {
      res.status(404).json({ error: "Connected repository not found." });
      return;
    }

    try {
      const schedule = scheduleService.createSchedule({
        repositoryId: repo.id,
        repositoryFullName: repo.fullName,
        cronExpression: parsedBody.data.cronExpression,
        timezone: parsedBody.data.timezone,
        taskTypes: (parsedBody.data.taskTypes ?? []) as import("@reponight/shared").MaintenanceTaskKind[],
        maxFixes: parsedBody.data.maxFixes,
        maxDurationMinutes: parsedBody.data.maxDurationMinutes,
        misfirePolicy: parsedBody.data.misfirePolicy
      });
      res.status(201).json(schedule);
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : "Failed to create schedule."
      });
    }
  });

  app.get("/api/schedules", (_req: Request, res: Response) => {
    res.status(200).json({ schedules: scheduleService.listSchedules() });
  });

  app.get("/api/schedules/:id", async (req: Request, res: Response) => {
    const schedule = scheduleService.getSchedule(getParam(req, "id"));
    if (!schedule) {
      res.status(404).json({ error: "Schedule not found." });
      return;
    }
    res.status(200).json(schedule);
  });

  app.patch("/api/schedules/:id", async (req: Request, res: Response) => {
    const parsedBody = z
      .object({
        cronExpression: z.string().min(1).optional(),
        timezone: z.string().min(1).optional(),
        taskTypes: z.array(z.string()).optional(),
        maxFixes: z.coerce.number().int().min(1).max(50).optional(),
        maxDurationMinutes: z
          .coerce.number()
          .int()
          .min(5)
          .max(480)
          .optional(),
        enabled: z.boolean().optional(),
        misfirePolicy: z.enum(["run-missed", "skip-missed"]).optional()
      })
      .safeParse(req.body);

    if (!parsedBody.success) {
      res.status(400).json({
        error: parsedBody.error.issues[0]?.message ?? "Invalid schedule update."
      });
      return;
    }

    try {
      const schedule = scheduleService.updateSchedule(getParam(req, "id"), {
        cronExpression: parsedBody.data.cronExpression,
        timezone: parsedBody.data.timezone,
        taskTypes: (parsedBody.data.taskTypes ?? []) as import("@reponight/shared").MaintenanceTaskKind[],
        maxFixes: parsedBody.data.maxFixes,
        maxDurationMinutes: parsedBody.data.maxDurationMinutes,
        enabled: parsedBody.data.enabled,
        misfirePolicy: parsedBody.data.misfirePolicy
      });
      if (!schedule) {
        res.status(404).json({ error: "Schedule not found." });
        return;
      }
      res.status(200).json(schedule);
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : "Failed to update schedule."
      });
    }
  });

  app.delete("/api/schedules/:id", async (req: Request, res: Response) => {
    const deleted = scheduleService.deleteSchedule(getParam(req, "id"));
    if (!deleted) {
      res.status(404).json({ error: "Schedule not found." });
      return;
    }
    res.status(200).json({ deleted: true });
  });

  app.post("/api/schedules/:id/enable", async (req: Request, res: Response) => {
    const schedule = scheduleService.setEnabled(getParam(req, "id"), true);
    if (!schedule) {
      res.status(404).json({ error: "Schedule not found." });
      return;
    }
    res.status(200).json(schedule);
  });

  app.post("/api/schedules/:id/disable", async (req: Request, res: Response) => {
    const schedule = scheduleService.setEnabled(getParam(req, "id"), false);
    if (!schedule) {
      res.status(404).json({ error: "Schedule not found." });
      return;
    }
    res.status(200).json(schedule);
  });

  app.post("/api/schedules/:id/run", async (req: Request, res: Response) => {
    const result = await scheduleService.runScheduleNow(getParam(req, "id"));
    if (result.reason.startsWith("Schedule") && result.reason.endsWith("not found.")) {
      res.status(404).json({ error: result.reason });
      return;
    }
    if (result.reason.startsWith("Schedule") && result.reason.includes("disabled")) {
      res.status(409).json({ error: result.reason });
      return;
    }
    res.status(200).json(result);
  });

  app.get("/api/reports", (_req: Request, res: Response) => {
    res.status(200).json({
      reports: stateStore.listMorningReports()
    });
  });

  app.use("/api", (_req: Request, res: Response) => {
    res.status(404).json({ error: "API route not found" });
  });

  return app;
}
