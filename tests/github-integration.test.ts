import { describe, expect, it, vi } from "vitest";
import type { Octokit } from "octokit";
import {
  GitHubIntegrationError,
  GitHubService,
  extractRateLimit,
  isRepositoryAllowed,
  normalizeGitHubIssue,
  normalizeGitHubRepository,
  parseGitHubFullName
} from "@reponight/integrations";

function createMockOctokit(overrides: Partial<{
  getAuthenticated: ReturnType<typeof vi.fn>;
  listForAuthenticatedUser: ReturnType<typeof vi.fn>;
  getRepo: ReturnType<typeof vi.fn>;
  listForRepo: ReturnType<typeof vi.fn>;
}> = {}): Octokit {
  return {
    rest: {
      users: {
        getAuthenticated: overrides.getAuthenticated ?? vi.fn()
      },
      repos: {
        listForAuthenticatedUser: overrides.listForAuthenticatedUser ?? vi.fn(),
        get: overrides.getRepo ?? vi.fn()
      },
      issues: {
        listForRepo: overrides.listForRepo ?? vi.fn()
      }
    }
  } as unknown as Octokit;
}

describe("GitHub integration (@reponight/integrations)", () => {
  it("validates owner/repo names and rejects traversal or malformed identifiers", () => {
    expect(parseGitHubFullName("future-agi/omega")).toEqual({
      owner: "future-agi",
      repo: "omega",
      fullName: "future-agi/omega"
    });
    expect(() => parseGitHubFullName("invalid")).toThrow(GitHubIntegrationError);
    expect(() => parseGitHubFullName("../secret/repo")).toThrow(GitHubIntegrationError);
    expect(() => parseGitHubFullName("owner/repo/extra")).toThrow(GitHubIntegrationError);
    expect(() => parseGitHubFullName("owner/repo with space")).toThrow(GitHubIntegrationError);
  });

  it("enforces explicit repository allowlists case-insensitively", () => {
    expect(isRepositoryAllowed("acme/app", [])).toBe(true);
    expect(isRepositoryAllowed("Acme/App", ["acme/app", "acme/lib"])).toBe(true);
    expect(isRepositoryAllowed("evil/repo", ["acme/app"])).toBe(false);
  });

  it("extracts rate limit headers and normalizes repositories and issues (filtering PRs)", () => {
    const rate = extractRateLimit({
      "x-ratelimit-limit": "5000",
      "x-ratelimit-remaining": "4991",
      "x-ratelimit-reset": "1735689600"
    });
    expect(rate).toEqual({
      limit: 5000,
      remaining: 4991,
      resetAt: new Date(1735689600 * 1000).toISOString()
    });

    const repo = normalizeGitHubRepository({
      id: 42,
      name: "demo",
      full_name: "acme/demo",
      owner: { login: "acme" },
      default_branch: "main",
      html_url: "https://github.com/acme/demo",
      description: "Demo repo",
      private: false,
      archived: false,
      open_issues_count: 3,
      updated_at: "2026-12-01T00:00:00Z"
    });
    expect(repo.fullName).toBe("acme/demo");
    expect(repo.defaultBranch).toBe("main");

    expect(
      normalizeGitHubIssue({
        id: 1,
        number: 10,
        title: "A PR returned by issues API",
        pull_request: { url: "https://api.github.com/repos/acme/demo/pulls/10" }
      })
    ).toBeNull();

    const issue = normalizeGitHubIssue({
      id: 2,
      number: 11,
      title: "Fix null pointer",
      state: "open",
      labels: [{ name: "bug" }, "good first issue"],
      html_url: "https://github.com/acme/demo/issues/11",
      created_at: "2026-12-01T00:00:00Z"
    });
    expect(issue).toEqual({
      id: 2,
      number: 11,
      title: "Fix null pointer",
      state: "open",
      labels: ["bug", "good first issue"],
      htmlUrl: "https://github.com/acme/demo/issues/11",
      createdAt: "2026-12-01T00:00:00Z"
    });
  });

  it("handles missing credentials honestly without calling network", async () => {
    const service = new GitHubService({ token: "" });
    expect(service.isConfigured()).toBe(false);

    const status = await service.checkConnection();
    expect(status.configured).toBe(false);
    expect(status.connected).toBe(false);
    await expect(service.discoverRepositories()).rejects.toMatchObject({ statusCode: 503 });
  });

  it("handles authentication success, 401 failure, and 403 rate-limit exhaustion with redaction", async () => {
    const okService = new GitHubService({
      token: "ghp_secret_token_99999",
      octokit: createMockOctokit({
        getAuthenticated: vi.fn().mockResolvedValue({
          data: { login: "octocat" },
          headers: {
            "x-ratelimit-limit": "5000",
            "x-ratelimit-remaining": "4999",
            "x-ratelimit-reset": "1735689600"
          }
        })
      })
    });
    const okStatus = await okService.checkConnection();
    expect(okStatus.connected).toBe(true);
    expect(okStatus.login).toBe("octocat");
    expect(okStatus.rateLimit?.remaining).toBe(4999);

    const authFailService = new GitHubService({
      token: "ghp_bad_secret_12345",
      octokit: createMockOctokit({
        getAuthenticated: vi.fn().mockRejectedValue({
          status: 401,
          message: "Bad credentials for ghp_bad_secret_12345"
        })
      })
    });
    const failStatus = await authFailService.checkConnection();
    expect(failStatus.connected).toBe(false);
    expect(failStatus.error).toContain("authentication failed");
    expect(failStatus.error).not.toContain("ghp_bad_secret_12345");

    const rateLimitService = new GitHubService({
      token: "ghp_valid_token_abc",
      octokit: createMockOctokit({
        listForAuthenticatedUser: vi.fn().mockRejectedValue({
          status: 403,
          response: {
            headers: {
              "x-ratelimit-limit": "5000",
              "x-ratelimit-remaining": "0",
              "x-ratelimit-reset": "1735689600"
            }
          }
        })
      })
    });
    await expect(rateLimitService.discoverRepositories()).rejects.toMatchObject({
      statusCode: 429,
      rateLimitRemaining: 0
    });
  });

  it("discovers repositories and lists paginated open issues excluding pull requests", async () => {
    const octokit = createMockOctokit({
      listForAuthenticatedUser: vi.fn().mockResolvedValue({
        data: [
          {
            id: 100,
            name: "alpha",
            full_name: "acme/alpha",
            owner: { login: "acme" },
            default_branch: "main",
            html_url: "https://github.com/acme/alpha",
            open_issues_count: 2,
            updated_at: "2026-12-01T00:00:00Z"
          }
        ],
        headers: { link: '<https://api.github.com/user/repos?page=2>; rel="next"' }
      }),
      listForRepo: vi.fn().mockResolvedValue({
        data: [
          { id: 1, number: 1, title: "Issue 1", state: "open", labels: [], html_url: "https://example/1", created_at: "2026-12-01T00:00:00Z" },
          { id: 2, number: 2, title: "PR 2", pull_request: {} }
        ],
        headers: {}
      })
    });

    const service = new GitHubService({ token: "ghp_test_token_1234", octokit });
    const discovered = await service.discoverRepositories({ page: 1, pageSize: 1 });
    expect(discovered.items).toHaveLength(1);
    expect(discovered.hasMore).toBe(true);

    const issues = await service.listOpenIssues("acme", "alpha", { page: 1, pageSize: 10 });
    expect(issues.items).toHaveLength(1);
    expect(issues.items[0]?.number).toBe(1);
    expect(issues.hasMore).toBe(false);
  });
});
