import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";
import type { CredentialStatus } from "./types.js";

const portSchema = z.preprocess(
  (value) => (value === "" || value === "0" || value === 0 ? undefined : value),
  z.coerce.number().int().min(1).max(65535).default(4000)
);

const booleanFlag = z.preprocess((value) => {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["1", "true", "yes", "on"].includes(normalized)) return true;
    if (["0", "false", "no", "off"].includes(normalized)) return false;
  }
  return value;
}, z.boolean());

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
  SONARQUBE_FREE_TIER: booleanFlag.default(true),
  SONARQUBE_PUBLIC_READ_ONLY: booleanFlag.default(false),

  REPONIGHT_REPO_ALLOWLIST: z.string().optional().default(""),

  // Local Ollama is the default zero-cost model route. Hosted provider keys stay
  // optional for existing paid-provider setups.
  OMEGA_MODEL_PROVIDER: z.string().min(1).default("ollama"),
  OMEGA_MODEL_ID: z.string().min(1).default("qwen3.5:2b-q4_K_M"),
  OLLAMA_BASE_URL: z.string().url().default("http://127.0.0.1:11434"),
  OPENAI_API_KEY: z.string().optional().default(""),
  ANTHROPIC_API_KEY: z.string().optional().default(""),
  GOOGLE_API_KEY: z.string().optional().default(""),

  TIRION_CLI_PATH: z.string().min(1).default("tirion"),
  // Keep the per-attempt timeout bounded; 300 seconds is the default, 900 is the hard maximum.
  TIRION_TIMEOUT_SECONDS: z.coerce.number().int().min(10).max(900).default(300),
  TIRION_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(2).default(1),
  TIRION_ACCESS_LEVEL: z.enum(["read-only", "workspace-write"]).default("workspace-write"),
  // Optional isolated Tirion home; set this to keep RepoNight state off a full drive.
  TIRION_HOME: z.string().optional().default(""),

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

export function isLocalOllamaUrl(urlString: string): boolean {
  try {
    const url = new URL(urlString);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

/**
 * Builds the explicit environment passed to the Tirion worker. Secrets such as
 * GITHUB_TOKEN and SONARQUBE_TOKEN are never included. In Ollama mode, offline
 * mode is forced so Tirion can only talk to a model server on this computer.
 */
export function buildTirionProviderEnv(config: RepoNightConfig): Record<string, string> {
  const env: Record<string, string> = {};
  if (config.OPENAI_API_KEY.trim()) env.OPENAI_API_KEY = config.OPENAI_API_KEY;
  if (config.ANTHROPIC_API_KEY.trim()) env.ANTHROPIC_API_KEY = config.ANTHROPIC_API_KEY;
  if (config.GOOGLE_API_KEY.trim()) env.GOOGLE_API_KEY = config.GOOGLE_API_KEY;

  if (config.OMEGA_MODEL_PROVIDER === "ollama") {
    if (!isLocalOllamaUrl(config.OLLAMA_BASE_URL)) {
      throw new Error(
        "OLLAMA_BASE_URL must point to localhost/127.0.0.1/[::1] for zero-cost local Ollama mode."
      );
    }
    env.TIRION_OFFLINE = "1";
    env.TIRION_BUILD_PROVIDER_PROFILE = "ollama";
    env.TIRION_BUILD_BASE_MODEL = config.OMEGA_MODEL_ID;
    if (config.TIRION_HOME.trim()) env.TIRION_HOME = config.TIRION_HOME.trim();
  }
  return env;
}

export function getSanitizedCredentialStatus(config: RepoNightConfig): CredentialStatus {
  const githubConfigured = Boolean(
    config.GITHUB_TOKEN.trim() ||
      (config.GITHUB_OAUTH_CLIENT_ID.trim() && config.GITHUB_OAUTH_CLIENT_SECRET.trim())
  );
  const sonarQubeConfigured = Boolean(
    config.SONARQUBE_TOKEN.trim() || config.SONARQUBE_PUBLIC_READ_ONLY
  );
  const llmProviderConfigured = Boolean(
    (config.OMEGA_MODEL_PROVIDER === "ollama" && isLocalOllamaUrl(config.OLLAMA_BASE_URL)) ||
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
