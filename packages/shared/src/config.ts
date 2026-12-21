import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";
import type { CredentialStatus } from "./types.js";

const portSchema = z.preprocess(
  (value) => (value === "" || value === "0" || value === 0 ? undefined : value),
  z.coerce.number().int().min(1).max(65535).default(4000)
);

const envSchema = z.object({
  PORT: portSchema,
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  REPONIGHT_DATA_DIR: z.string().min(1).default("./runs"),
  REPONIGHT_REPORTS_DIR: z.string().min(1).default("./reports"),
  REPONIGHT_CORS_ORIGIN: z.string().min(1).default("http://localhost:5173"),
  REPONIGHT_WORKSPACE_DIR: z.string().min(1).default("./workspace"),

  GITHUB_TOKEN: z.string().optional().default(""),
  GITHUB_OAUTH_CLIENT_ID: z.string().optional().default(""),
  GITHUB_OAUTH_CLIENT_SECRET: z.string().optional().default(""),

  SONARQUBE_TOKEN: z.string().optional().default(""),
  SONARQUBE_HOST_URL: z.string().url().default("https://sonarcloud.io"),
  SONARQUBE_MCP_URL: z.string().url().default("https://api.sonarcloud.io/mcp"),
  SONARQUBE_ORGANIZATION: z.string().optional().default(""),
  SONARQUBE_PROJECT_KEY: z.string().optional().default(""),

  REPONIGHT_REPO_ALLOWLIST: z.string().optional().default(""),

  OMEGA_MODEL_PROVIDER: z.string().min(1).default("openai"),
  OMEGA_MODEL_ID: z.string().min(1).default("gpt-4o-mini"),
  OPENAI_API_KEY: z.string().optional().default(""),
  ANTHROPIC_API_KEY: z.string().optional().default(""),
  GOOGLE_API_KEY: z.string().optional().default(""),

  TIRION_CLI_PATH: z.string().min(1).default("tirion"),
  TIRION_TIMEOUT_SECONDS: z.coerce.number().int().min(10).max(3600).default(300),
  TIRION_ACCESS_LEVEL: z.enum(["read-only", "workspace-write"]).default("workspace-write"),

  NIGHT_SHIFT_MAX_FIXES: z.coerce.number().int().min(1).max(50).default(5),
  NIGHT_SHIFT_MAX_DURATION_MINUTES: z.coerce.number().int().min(5).max(480).default(60)
});

export type RepoNightConfig = z.infer<typeof envSchema> & {
  resolvedDataDir: string;
  resolvedReportsDir: string;
  resolvedWorkspaceDir: string;
  repoAllowlist: string[];
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd()): RepoNightConfig {
  dotenv.config({ path: path.resolve(cwd, ".env"), quiet: true });
  const parsed = envSchema.parse(env);

  const repoAllowlist = parsed.REPONIGHT_REPO_ALLOWLIST
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);

  return {
    ...parsed,
    resolvedDataDir: path.resolve(cwd, parsed.REPONIGHT_DATA_DIR),
    resolvedReportsDir: path.resolve(cwd, parsed.REPONIGHT_REPORTS_DIR),
    resolvedWorkspaceDir: path.resolve(cwd, parsed.REPONIGHT_WORKSPACE_DIR),
    repoAllowlist
  };
}

export function getSanitizedCredentialStatus(config: RepoNightConfig): CredentialStatus {
  const githubConfigured = Boolean(
    config.GITHUB_TOKEN.trim() ||
      (config.GITHUB_OAUTH_CLIENT_ID.trim() && config.GITHUB_OAUTH_CLIENT_SECRET.trim())
  );
  const sonarQubeConfigured = Boolean(config.SONARQUBE_TOKEN.trim());
  const llmProviderConfigured = Boolean(
    config.OPENAI_API_KEY.trim() ||
      config.ANTHROPIC_API_KEY.trim() ||
      config.GOOGLE_API_KEY.trim()
  );

  return {
    githubConfigured,
    sonarQubeConfigured,
    sonarQubeHostUrl: config.SONARQUBE_HOST_URL,
    llmProviderConfigured,
    llmProvider: config.OMEGA_MODEL_PROVIDER
  };
}
