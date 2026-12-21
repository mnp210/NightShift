import path from "node:path";
import dotenv from "dotenv";

export type AppConfig = {
  sonarQubeToken: string;
  sonarQubeOrg: string;
  sonarQubeProjectKey: string;
  sonarQubeMcpUrl: string;
  sonarQubeBranch: string;
  targetRepoPath: string;
  targetRepoAllowlist: string[];
  targetBaseBranch: string;
  maxIssuesPerRun: number;
  maxTirionAttempts: number;
  tirionTimeoutSeconds: number;
  tirionBin: string;
  githubToken?: string;
  githubOwner?: string;
  githubRepo?: string;
  omegaModelProviderId?: string;
  omegaModel?: string;
  omegaModelBaseUrl?: string;
  omegaModelApiKey?: string;
  overnightIntervalMs: number;
  overnightDurationHours: number;
  stateDir: string;
  runsDir: string;
  reportsDir: string;
};

export class ConfigValidationError extends Error {
  readonly missingKeys: string[];
  readonly invalidKeys: string[];

  constructor(missingKeys: string[], invalidKeys: string[], details: string[]) {
    super(`Configuration error: ${details.join("; ")}`);
    this.name = "ConfigValidationError";
    this.missingKeys = missingKeys;
    this.invalidKeys = invalidKeys;
  }
}

function parsePositiveInt(
  raw: string | undefined,
  fallback: number,
  key: string,
  invalidKeys: string[],
  details: string[],
): number {
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    invalidKeys.push(key);
    details.push(`${key} must be a positive integer`);
    return fallback;
  }
  return parsed;
}

function parsePositiveNumber(
  raw: string | undefined,
  fallback: number,
  key: string,
  invalidKeys: string[],
  details: string[],
): number {
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    invalidKeys.push(key);
    details.push(`${key} must be a positive number`);
    return fallback;
  }
  return parsed;
}

export function loadConfig(
  env: Record<string, string | undefined> = process.env,
  cwd: string = process.cwd(),
  options: { loadDotenv?: boolean } = {},
): AppConfig {
  if (options.loadDotenv !== false && env === process.env) {
    dotenv.config({ path: path.resolve(cwd, ".env"), quiet: true });
  }

  const missingKeys: string[] = [];
  const invalidKeys: string[] = [];
  const details: string[] = [];

  const requiredKeys = [
    "SONARQUBE_TOKEN",
    "SONARQUBE_ORG",
    "SONARQUBE_PROJECT_KEY",
    "TARGET_REPO_PATH",
  ] as const;

  for (const key of requiredKeys) {
    const val = env[key];
    if (!val || val.trim() === "") {
      missingKeys.push(key);
    }
  }

  if (missingKeys.length > 0) {
    details.push(`missing required environment variables: ${missingKeys.join(", ")}`);
  }

  const mcpUrl = (env.SONARQUBE_MCP_URL ?? "https://api.sonarcloud.io/mcp").trim();
  try {
    const parsedUrl = new URL(mcpUrl);
    if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
      invalidKeys.push("SONARQUBE_MCP_URL");
      details.push("SONARQUBE_MCP_URL must use https or http");
    }
  } catch {
    invalidKeys.push("SONARQUBE_MCP_URL");
    details.push("SONARQUBE_MCP_URL must be a valid URL");
  }

  const rawTargetRepo = (env.TARGET_REPO_PATH ?? "").trim();
  const targetRepoPath = rawTargetRepo ? path.resolve(cwd, rawTargetRepo) : "";

  const allowlistRaw = (env.TARGET_REPO_ALLOWLIST ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => path.resolve(cwd, entry));

  const targetRepoAllowlist = allowlistRaw.length > 0
    ? allowlistRaw
    : (targetRepoPath ? [targetRepoPath] : []);

  const maxIssuesPerRun = parsePositiveInt(
    env.MAX_ISSUES_PER_RUN,
    1,
    "MAX_ISSUES_PER_RUN",
    invalidKeys,
    details,
  );
  const maxTirionAttempts = parsePositiveInt(
    env.MAX_TIRION_ATTEMPTS,
    2,
    "MAX_TIRION_ATTEMPTS",
    invalidKeys,
    details,
  );
  const tirionTimeoutSeconds = parsePositiveInt(
    env.TIRION_TIMEOUT_SECONDS,
    600,
    "TIRION_TIMEOUT_SECONDS",
    invalidKeys,
    details,
  );
  const overnightIntervalMs = parsePositiveInt(
    env.OVERNIGHT_INTERVAL_MS,
    900_000,
    "OVERNIGHT_INTERVAL_MS",
    invalidKeys,
    details,
  );
  const overnightDurationHours = parsePositiveNumber(
    env.OVERNIGHT_DURATION_HOURS,
    6,
    "OVERNIGHT_DURATION_HOURS",
    invalidKeys,
    details,
  );

  if (missingKeys.length > 0 || invalidKeys.length > 0) {
    throw new ConfigValidationError(missingKeys, invalidKeys, details);
  }

  return {
    sonarQubeToken: env.SONARQUBE_TOKEN!.trim(),
    sonarQubeOrg: env.SONARQUBE_ORG!.trim(),
    sonarQubeProjectKey: env.SONARQUBE_PROJECT_KEY!.trim(),
    sonarQubeMcpUrl: mcpUrl,
    sonarQubeBranch: (env.SONARQUBE_BRANCH ?? "main").trim() || "main",
    targetRepoPath,
    targetRepoAllowlist,
    targetBaseBranch: (env.TARGET_BASE_BRANCH ?? "main").trim() || "main",
    maxIssuesPerRun,
    maxTirionAttempts,
    tirionTimeoutSeconds,
    tirionBin: (env.TIRION_BIN ?? "tirion").trim() || "tirion",
    githubToken: env.GITHUB_TOKEN?.trim() || undefined,
    githubOwner: env.GITHUB_OWNER?.trim() || undefined,
    githubRepo: env.GITHUB_REPO?.trim() || undefined,
    omegaModelProviderId: env.OMEGA_MODEL_PROVIDER_ID?.trim() || undefined,
    omegaModel: env.OMEGA_MODEL?.trim() || undefined,
    omegaModelBaseUrl: env.OMEGA_MODEL_BASE_URL?.trim() || undefined,
    omegaModelApiKey: env.OMEGA_MODEL_API_KEY?.trim() || undefined,
    overnightIntervalMs,
    overnightDurationHours,
    stateDir: path.resolve(cwd, env.CODEJANITOR_STATE_DIR?.trim() || "./state"),
    runsDir: path.resolve(cwd, env.CODEJANITOR_RUNS_DIR?.trim() || "./runs"),
    reportsDir: path.resolve(cwd, env.CODEJANITOR_REPORTS_DIR?.trim() || "./reports"),
  };
}

export function collectSecretsFromConfig(config: Partial<AppConfig>): string[] {
  const candidates = [
    config.sonarQubeToken,
    config.githubToken,
    config.omegaModelApiKey,
  ];
  return candidates.filter((value): value is string => Boolean(value && value.length >= 4));
}
