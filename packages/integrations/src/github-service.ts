import { Octokit } from "octokit";
import {
  redactErrorMessage,
  type GitHubConnectionStatus,
  type GitHubIssueSummary,
  type GitHubRateLimitInfo,
  type GitHubRepositorySummary,
  type PaginatedResult
} from "@reponight/shared";

const REPO_SEGMENT_PATTERN = /^[A-Za-z0-9._-]+$/;

export class GitHubIntegrationError extends Error {
  readonly statusCode: number;
  readonly rateLimitRemaining?: number;
  readonly rateLimitResetAt?: string;

  constructor(
    message: string,
    statusCode = 502,
    options: { rateLimitRemaining?: number; rateLimitResetAt?: string } = {}
  ) {
    super(message);
    this.name = "GitHubIntegrationError";
    this.statusCode = statusCode;
    this.rateLimitRemaining = options.rateLimitRemaining;
    this.rateLimitResetAt = options.rateLimitResetAt;
  }
}

export function parseGitHubFullName(fullName: string): { owner: string; repo: string; fullName: string } {
  const trimmed = fullName.trim();
  const parts = trimmed.split("/");
  if (parts.length !== 2) {
    throw new GitHubIntegrationError(
      `Invalid repository identifier '${trimmed}'. Expected 'owner/repo'.`,
      400
    );
  }
  const [owner = "", repo = ""] = parts;
  if (
    !owner ||
    !repo ||
    owner === "." ||
    owner === ".." ||
    repo === "." ||
    repo === ".." ||
    !REPO_SEGMENT_PATTERN.test(owner) ||
    !REPO_SEGMENT_PATTERN.test(repo)
  ) {
    throw new GitHubIntegrationError(
      `Invalid repository identifier '${trimmed}'. Only alphanumeric characters, '.', '_', and '-' are allowed.`,
      400
    );
  }
  return { owner, repo, fullName: `${owner}/${repo}` };
}

export function isRepositoryAllowed(fullName: string, allowlist: readonly string[]): boolean {
  if (allowlist.length === 0) {
    return true;
  }
  const normalized = fullName.trim().toLowerCase();
  return allowlist.some((entry) => entry.trim().toLowerCase() === normalized);
}

export function extractRateLimit(headers?: Record<string, string | number | undefined>): GitHubRateLimitInfo | undefined {
  if (!headers) {
    return undefined;
  }
  const limitRaw = headers["x-ratelimit-limit"];
  const remainingRaw = headers["x-ratelimit-remaining"];
  const resetRaw = headers["x-ratelimit-reset"];

  const limit = Number(limitRaw);
  const remaining = Number(remainingRaw);
  const resetSeconds = Number(resetRaw);

  if (!Number.isFinite(limit) || !Number.isFinite(remaining) || !Number.isFinite(resetSeconds)) {
    return undefined;
  }

  return {
    limit,
    remaining,
    resetAt: new Date(resetSeconds * 1000).toISOString()
  };
}

export function normalizeGitHubRepository(raw: Record<string, unknown>): GitHubRepositorySummary {
  const ownerObj = raw.owner && typeof raw.owner === "object"
    ? (raw.owner as Record<string, unknown>)
    : {};
  const owner = String(ownerObj.login ?? "");
  const name = String(raw.name ?? "");
  const fullName = String(raw.full_name ?? (owner && name ? `${owner}/${name}` : name));

  return {
    id: Number(raw.id ?? 0),
    owner,
    name,
    fullName,
    defaultBranch: String(raw.default_branch ?? "main"),
    htmlUrl: String(raw.html_url ?? ""),
    description: typeof raw.description === "string" ? raw.description : null,
    private: Boolean(raw.private),
    archived: Boolean(raw.archived),
    openIssuesCount: Number(raw.open_issues_count ?? 0),
    updatedAt: String(raw.updated_at ?? new Date(0).toISOString())
  };
}

export function normalizeGitHubIssue(raw: Record<string, unknown>): GitHubIssueSummary | null {
  // GitHub REST /issues endpoint includes pull requests; exclude them so only issues are returned.
  if (raw.pull_request && typeof raw.pull_request === "object") {
    return null;
  }

  const labelsRaw = Array.isArray(raw.labels) ? raw.labels : [];
  const labels = labelsRaw
    .map((entry) => {
      if (typeof entry === "string") {
        return entry;
      }
      if (entry && typeof entry === "object" && typeof (entry as Record<string, unknown>).name === "string") {
        return String((entry as Record<string, unknown>).name);
      }
      return "";
    })
    .filter(Boolean);

  return {
    id: Number(raw.id ?? 0),
    number: Number(raw.number ?? 0),
    title: String(raw.title ?? ""),
    state: raw.state === "closed" ? "closed" : "open",
    labels,
    htmlUrl: String(raw.html_url ?? ""),
    createdAt: String(raw.created_at ?? new Date(0).toISOString())
  };
}

export interface GitHubServiceOptions {
  token: string;
  octokit?: Octokit;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export class GitHubService {
  private readonly token: string;
  private readonly octokit: Octokit | null;

  constructor(options: GitHubServiceOptions) {
    this.token = options.token.trim();
    if (options.octokit) {
      this.octokit = options.octokit;
    } else if (this.token) {
      this.octokit = new Octokit({
        auth: this.token,
        request: {
          timeout: options.timeoutMs ?? 15_000,
          ...(options.fetch ? { fetch: options.fetch } : {})
        }
      });
    } else {
      this.octokit = null;
    }
  }

  isConfigured(): boolean {
    return this.octokit !== null;
  }

  private requireClient(): Octokit {
    if (!this.octokit) {
      throw new GitHubIntegrationError(
        "GitHub integration is not configured. Set GITHUB_TOKEN in the server environment.",
        503
      );
    }
    return this.octokit;
  }

  private mapError(error: unknown, action: string): GitHubIntegrationError {
    if (error instanceof GitHubIntegrationError) {
      return error;
    }
    const errObj = error && typeof error === "object"
      ? (error as { status?: number; response?: { headers?: Record<string, string | number | undefined> } })
      : {};
    const status = typeof errObj.status === "number" ? errObj.status : 502;
    const rateLimit = extractRateLimit(errObj.response?.headers);
    const safeMessage = redactErrorMessage(error, this.token ? [this.token] : []);

    if (status === 401) {
      return new GitHubIntegrationError(
        `GitHub authentication failed during ${action}. Verify GITHUB_TOKEN.`,
        401,
        { rateLimitRemaining: rateLimit?.remaining, rateLimitResetAt: rateLimit?.resetAt }
      );
    }
    if (status === 403 && rateLimit?.remaining === 0) {
      return new GitHubIntegrationError(
        `GitHub API rate limit exceeded during ${action}. Resets at ${rateLimit.resetAt}.`,
        429,
        { rateLimitRemaining: 0, rateLimitResetAt: rateLimit.resetAt }
      );
    }
    if (status === 404) {
      return new GitHubIntegrationError(
        `GitHub resource not found during ${action}: ${safeMessage}`,
        404,
        { rateLimitRemaining: rateLimit?.remaining, rateLimitResetAt: rateLimit?.resetAt }
      );
    }
    return new GitHubIntegrationError(
      `GitHub ${action} failed (HTTP ${status}): ${safeMessage}`,
      status >= 400 && status < 600 ? status : 502,
      { rateLimitRemaining: rateLimit?.remaining, rateLimitResetAt: rateLimit?.resetAt }
    );
  }

  async checkConnection(): Promise<GitHubConnectionStatus> {
    if (!this.octokit) {
      return {
        configured: false,
        connected: false,
        error: "GITHUB_TOKEN is not configured on the backend."
      };
    }

    try {
      const userResp = await this.octokit.rest.users.getAuthenticated();
      const rateLimit = extractRateLimit(userResp.headers as Record<string, string | number | undefined>);
      return {
        configured: true,
        connected: true,
        login: userResp.data.login,
        rateLimit
      };
    } catch (error) {
      const mapped = this.mapError(error, "connection check");
      return {
        configured: true,
        connected: false,
        error: mapped.message,
        ...(mapped.rateLimitResetAt !== undefined && mapped.rateLimitRemaining !== undefined
          ? {
              rateLimit: {
                limit: 0,
                remaining: mapped.rateLimitRemaining,
                resetAt: mapped.rateLimitResetAt
              }
            }
          : {})
      };
    }
  }

  async discoverRepositories(options: { page?: number; pageSize?: number } = {}): Promise<PaginatedResult<GitHubRepositorySummary>> {
    const client = this.requireClient();
    const page = Math.max(1, options.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, options.pageSize ?? 20));

    try {
      const response = await client.rest.repos.listForAuthenticatedUser({
        sort: "updated",
        direction: "desc",
        per_page: pageSize,
        page
      });
      const items = response.data.map((repo) =>
        normalizeGitHubRepository(repo as unknown as Record<string, unknown>)
      );
      const linkHeader = String(response.headers?.link ?? "");
      const hasMore = linkHeader.includes('rel="next"') || items.length === pageSize;

      return {
        items,
        page,
        pageSize,
        hasMore
      };
    } catch (error) {
      throw this.mapError(error, "repository discovery");
    }
  }

  async getRepository(owner: string, repo: string): Promise<GitHubRepositorySummary> {
    const client = this.requireClient();
    try {
      const response = await client.rest.repos.get({ owner, repo });
      return normalizeGitHubRepository(response.data as unknown as Record<string, unknown>);
    } catch (error) {
      throw this.mapError(error, `fetching repository ${owner}/${repo}`);
    }
  }

  async listOpenIssues(
    owner: string,
    repo: string,
    options: { page?: number; pageSize?: number } = {}
  ): Promise<PaginatedResult<GitHubIssueSummary>> {
    const client = this.requireClient();
    const page = Math.max(1, options.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, options.pageSize ?? 20));

    try {
      const response = await client.rest.issues.listForRepo({
        owner,
        repo,
        state: "open",
        sort: "updated",
        direction: "desc",
        per_page: pageSize,
        page
      });
      const items = response.data
        .map((issue) => normalizeGitHubIssue(issue as unknown as Record<string, unknown>))
        .filter((item): item is GitHubIssueSummary => item !== null);
      const linkHeader = String(response.headers?.link ?? "");
      const hasMore = linkHeader.includes('rel="next"') || response.data.length === pageSize;

      return {
        items,
        page,
        pageSize,
        hasMore
      };
    } catch (error) {
      throw this.mapError(error, `fetching issues for ${owner}/${repo}`);
    }
  }
}
