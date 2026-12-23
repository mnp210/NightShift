import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../apps/api/src/app.js";
import { RepoNightStateStore } from "@reponight/persistence";
import { loadConfig } from "@reponight/shared";
import type { GitHubIntegrationPort, SonarQubeIntegrationPort } from "@reponight/orchestration";

describe("@reponight/api Phase 2 endpoints", () => {
  let tempDir: string;
  let baseUrl: string;
  let closeServer: () => Promise<void>;

  const mockGitHub: GitHubIntegrationPort = {
    isConfigured: () => true,
    checkConnection: vi.fn().mockResolvedValue({
      configured: true,
      connected: true,
      login: "acme-bot",
      rateLimit: { limit: 5000, remaining: 4988, resetAt: "2026-12-22T00:00:00.000Z" }
    }),
    discoverRepositories: vi.fn().mockResolvedValue({
      items: [
        {
          id: 101,
          owner: "acme",
          name: "service",
          fullName: "acme/service",
          defaultBranch: "main",
          htmlUrl: "https://github.com/acme/service",
          description: "Service",
          private: true,
          archived: false,
          openIssuesCount: 2,
          updatedAt: "2026-12-21T00:00:00.000Z"
        }
      ],
      page: 1,
      pageSize: 20,
      hasMore: false
    }),
    getRepository: vi.fn().mockResolvedValue({
      id: 101,
      owner: "acme",
      name: "service",
      fullName: "acme/service",
      defaultBranch: "main",
      htmlUrl: "https://github.com/acme/service",
      description: "Service",
      private: true,
      archived: false,
      openIssuesCount: 2,
      updatedAt: "2026-12-21T00:00:00.000Z"
    }),
    listOpenIssues: vi.fn().mockResolvedValue({
      items: [
        {
          id: 500,
          number: 12,
          title: "Handle timeout cleanly",
          state: "open",
          labels: ["bug"],
          htmlUrl: "https://github.com/acme/service/issues/12",
          createdAt: "2026-12-20T00:00:00.000Z"
        }
      ],
      page: 1,
      pageSize: 20,
      hasMore: false
    })
  };

  const mockSonar: SonarQubeIntegrationPort = {
    isConfigured: () => true,
    checkConnection: vi.fn().mockResolvedValue({
      configured: true,
      connected: true,
      hostUrl: "https://sonarcloud.io",
      mcpUrl: "https://api.sonarcloud.io/mcp",
      organization: "acme",
      mcpToolsCount: 3,
      readOnlyTools: [
        "search_sonar_issues",
        "search_my_sonarqube_projects",
        "get_project_quality_gate_status"
      ]
    }),
    discoverProjects: vi.fn().mockResolvedValue({
      items: [{ key: "acme_service", name: "Acme Service", organization: "acme" }],
      page: 1,
      pageSize: 20,
      hasMore: false
    }),
    fetchFindings: vi.fn().mockResolvedValue({
      items: [
        {
          key: "SONAR-1",
          rule: "typescript:S1854",
          severity: "MAJOR",
          type: "CODE_SMELL",
          message: "Remove useless assignment",
          component: "acme_service:src/main.ts",
          line: 18
        }
      ],
      page: 1,
      pageSize: 20,
      total: 1,
      hasMore: false
    }),
    getQualityGateStatus: vi.fn().mockResolvedValue({
      status: "OK",
      conditions: [],
      rawSummary: "Quality gate status: OK (0 conditions)"
    }),
    close: vi.fn().mockResolvedValue(undefined)
  };

  beforeAll(async () => {
    tempDir = mkdtempSync(path.join(tmpdir(), "reponight-api-p2-"));
    const config = loadConfig(
      {
        NODE_ENV: "test",
        GITHUB_TOKEN: "ghp_never_expose_p2_secret",
        SONARQUBE_TOKEN: "squ_never_expose_p2_secret",
        SONARQUBE_ORGANIZATION: "acme",
        REPONIGHT_REPO_ALLOWLIST: "acme/service"
      },
      process.cwd()
    );
    const stateStore = new RepoNightStateStore(
      path.join(tempDir, "runs"),
      path.join(tempDir, "reports")
    );
    const app = createApp({
      config,
      stateStore,
      githubService: mockGitHub,
      sonarQubeService: mockSonar
    });

    await new Promise<void>((resolve) => {
      const server = app.listen(0, "127.0.0.1", () => {
        const address = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${address.port}`;
        closeServer = () =>
          new Promise<void>((res, rej) => {
            server.close((err) => (err ? rej(err) : res()));
          });
        resolve();
      });
    });
  });

  afterAll(async () => {
    await closeServer();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("reports integration status and discovers repos/projects without leaking secrets", async () => {
    const [statusRes, reposRes, sonarRes] = await Promise.all([
      fetch(`${baseUrl}/api/integrations/status`),
      fetch(`${baseUrl}/api/integrations/github/repositories?page=1&pageSize=10`),
      fetch(`${baseUrl}/api/integrations/sonarqube/projects?page=1&pageSize=10`)
    ]);

    const statusText = await statusRes.text();
    expect(statusRes.status).toBe(200);
    expect(statusText).not.toContain("ghp_never_expose_p2_secret");
    expect(statusText).not.toContain("squ_never_expose_p2_secret");

    expect(reposRes.status).toBe(200);
    expect(((await reposRes.json()) as { items: unknown[] }).items).toHaveLength(1);

    expect(sonarRes.status).toBe(200);
    expect(((await sonarRes.json()) as { items: unknown[] }).items).toHaveLength(1);
  });

  it("enforces input validation (400) and repository allowlist (403)", async () => {
    const badRes = await fetch(`${baseUrl}/api/repositories`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fullName: "not-valid-format" })
    });
    expect(badRes.status).toBe(400);

    const blockedRes = await fetch(`${baseUrl}/api/repositories`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fullName: "other-org/forbidden-repo" })
    });
    expect(blockedRes.status).toBe(403);
  });

  it("connects, inspects, updates SonarQube link, and disconnects a repository", async () => {
    const createRes = await fetch(`${baseUrl}/api/repositories`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fullName: "acme/service", sonarProjectKey: "acme_service" })
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string; sonarQube: { qualityGateStatus: string } };
    expect(created.sonarQube.qualityGateStatus).toBe("OK");

    const detailsRes = await fetch(`${baseUrl}/api/repositories/${created.id}`);
    expect(detailsRes.status).toBe(200);
    const details = (await detailsRes.json()) as {
      issues: { items: unknown[] };
      sonarFindings: { items: unknown[] };
      qualityGate: { status: string };
    };
    expect(details.issues.items).toHaveLength(1);
    expect(details.sonarFindings.items).toHaveLength(1);
    expect(details.qualityGate.status).toBe("OK");

    const unlinkRes = await fetch(`${baseUrl}/api/repositories/${created.id}/sonarqube`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectKey: null })
    });
    expect(unlinkRes.status).toBe(200);
    expect(((await unlinkRes.json()) as { sonarQube: unknown }).sonarQube).toBeNull();

    const deleteRes = await fetch(`${baseUrl}/api/repositories/${created.id}`, {
      method: "DELETE"
    });
    expect(deleteRes.status).toBe(200);

    const missingRes = await fetch(`${baseUrl}/api/repositories/${created.id}`);
    expect(missingRes.status).toBe(404);
  });

  it("returns 503 when connecting without GITHUB_TOKEN configured", async () => {
    const unconfiguredApp = createApp({
      config: loadConfig({ NODE_ENV: "test" }, process.cwd()),
      stateStore: new RepoNightStateStore(
        path.join(tempDir, "runs-empty"),
        path.join(tempDir, "reports-empty")
      )
    });

    await new Promise<void>((resolve, reject) => {
      const server = unconfiguredApp.listen(0, "127.0.0.1", async () => {
        try {
          const addr = server.address() as AddressInfo;
          const res = await fetch(`http://127.0.0.1:${addr.port}/api/repositories`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fullName: "acme/service" })
          });
          expect(res.status).toBe(503);
          resolve();
        } catch (err) {
          reject(err);
        } finally {
          server.close();
        }
      });
    });
  });

  it("disables x-powered-by and returns clean JSON 400 for malformed JSON bodies", async () => {
    const res = await fetch(`${baseUrl}/api/repositories`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{bad json"
    });
    expect(res.status).toBe(400);
    expect(res.headers.get("x-powered-by")).toBeNull();
    const body = (await res.json()) as { error?: string };
    expect(body.error).toBe("Invalid JSON request body.");
  });

  it("preserves schedule taskTypes on partial PATCH updates and enforces allowlist on POST /api/schedules", async () => {
    const store = new RepoNightStateStore(
      path.join(tempDir, "runs-sched"),
      path.join(tempDir, "reports-sched")
    );
    store.upsertRepository({
      id: "allowed-repo",
      owner: "acme",
      name: "service",
      fullName: "acme/service",
      defaultBranch: "main",
      htmlUrl: "https://github.com/acme/service",
      connectedAt: new Date().toISOString(),
      sonarQube: null,
      openIssuesCount: 0,
      sonarFindingsCount: 0
    });
    store.upsertRepository({
      id: "disallowed-repo",
      owner: "other",
      name: "forbidden",
      fullName: "other/forbidden",
      defaultBranch: "main",
      htmlUrl: "https://github.com/other/forbidden",
      connectedAt: new Date().toISOString(),
      sonarQube: null,
      openIssuesCount: 0,
      sonarFindingsCount: 0
    });

    const schedApp = createApp({
      config: loadConfig(
        {
          NODE_ENV: "test",
          REPONIGHT_REPO_ALLOWLIST: "acme/service"
        },
        process.cwd()
      ),
      stateStore: store,
      githubService: mockGitHub,
      sonarQubeService: mockSonar
    });

    await new Promise<void>((resolve, reject) => {
      const server = schedApp.listen(0, "127.0.0.1", async () => {
        try {
          const addr = server.address() as AddressInfo;
          const url = `http://127.0.0.1:${addr.port}`;

          const blocked = await fetch(`${url}/api/schedules`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              repositoryId: "disallowed-repo",
              cronExpression: "0 2 * * *"
            })
          });
          expect(blocked.status).toBe(403);

          const createdRes = await fetch(`${url}/api/schedules`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              repositoryId: "allowed-repo",
              cronExpression: "0 2 * * *",
              taskTypes: ["bug", "code_smell"]
            })
          });
          expect(createdRes.status).toBe(201);
          const created = (await createdRes.json()) as { id: string; taskTypes: string[] };
          expect(created.taskTypes).toEqual(["bug", "code_smell"]);

          const patchedRes = await fetch(`${url}/api/schedules/${created.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ enabled: false })
          });
          expect(patchedRes.status).toBe(200);
          const patched = (await patchedRes.json()) as { enabled: boolean; taskTypes: string[] };
          expect(patched.enabled).toBe(false);
          expect(patched.taskTypes).toEqual(["bug", "code_smell"]);

          resolve();
        } catch (err) {
          reject(err);
        } finally {
          server.close();
        }
      });
    });
  });
});
