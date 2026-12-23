import { describe, expect, it } from "vitest";
import {
  SonarQubeService,
  isReadOnlySonarTool,
  normalizeSonarFindings,
  normalizeSonarProjects,
  normalizeSonarQualityGate
} from "@reponight/integrations";

function createMockMcpFetch(handlers: {
  tools?: Array<{ name: string; description?: string }>;
  callTool?: (name: string, args: Record<string, unknown>) => unknown;
  failStatus?: number;
  failBody?: string;
}): { fetch: typeof fetch; calls: Array<{ method: string; params?: Record<string, unknown> }> } {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];

  const mockFetch: typeof fetch = async (_input, init) => {
    if (handlers.failStatus) {
      return new Response(handlers.failBody ?? "Unauthorized", {
        status: handlers.failStatus,
        headers: { "Content-Type": "text/plain" }
      });
    }

    const body = JSON.parse(String(init?.body ?? "{}")) as {
      id?: number | string | null;
      method: string;
      params?: Record<string, unknown>;
    };
    calls.push({ method: body.method, params: body.params });

    if (body.method === "initialize") {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            protocolVersion: "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "mock-sonar-mcp", version: "1.0.0" }
          }
        }),
        { status: 200, headers: { "Content-Type": "application/json", "Mcp-Session-Id": "sess-1" } }
      );
    }

    if (body.method === "notifications/initialized") {
      return new Response(null, { status: 202 });
    }

    if (body.method === "tools/list") {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            tools: handlers.tools ?? [
              { name: "search_sonar_issues" },
              { name: "search_my_sonarqube_projects" },
              { name: "get_project_quality_gate_status" },
              { name: "change_issue_status" },
              { name: "delete_project" }
            ]
          }
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (body.method === "tools/call") {
      const toolName = String(body.params?.name ?? "");
      const args = (body.params?.arguments ?? {}) as Record<string, unknown>;
      const payload = handlers.callTool ? handlers.callTool(toolName, args) : {};
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            structuredContent: payload
          }
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({ jsonrpc: "2.0", id: body.id, result: {} }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  return { fetch: mockFetch, calls };
}

describe("SonarQube MCP integration (@reponight/integrations)", () => {
  it("enforces strict read-only tool allowlist", () => {
    expect(isReadOnlySonarTool("search_sonar_issues")).toBe(true);
    expect(isReadOnlySonarTool("search_my_sonarqube_projects")).toBe(true);
    expect(isReadOnlySonarTool("get_project_quality_gate_status")).toBe(true);
    expect(isReadOnlySonarTool("list_organizations")).toBe(true);

    expect(isReadOnlySonarTool("change_issue_status")).toBe(false);
    expect(isReadOnlySonarTool("update_quality_gate")).toBe(false);
    expect(isReadOnlySonarTool("delete_project")).toBe(false);
    expect(isReadOnlySonarTool("set_issue_severity")).toBe(false);
    expect(isReadOnlySonarTool("create_project")).toBe(false);
    expect(isReadOnlySonarTool("assign_issue")).toBe(false);
    expect(isReadOnlySonarTool("get_and_delete_issue")).toBe(false);
  });

  it("normalizes findings with deduplication, line extraction, and pagination metadata", () => {
    const normalized = normalizeSonarFindings(
      {
        paging: { total: 42 },
        issues: [
          {
            key: "AY-1",
            rule: "typescript:S1135",
            severity: "HIGH",
            type: "CODE_SMELL",
            message: "Complete the task",
            component: "org_proj:src/app.ts",
            textRange: { startLine: 12 }
          },
          {
            key: "AY-1",
            rule: "typescript:S1135",
            message: "Duplicate should be ignored"
          },
          {
            key: "AY-2",
            rule: "typescript:S2245",
            severity: "BLOCKER",
            type: "SECURITY_HOTSPOT",
            message: "Review PRNG",
            component: "org_proj:src/rand.ts",
            line: 7
          },
          null,
          { message: "missing key" }
        ]
      },
      { page: 1, pageSize: 20 }
    );

    expect(normalized.total).toBe(42);
    expect(normalized.hasMore).toBe(true);
    expect(normalized.items).toHaveLength(2);
    expect(normalized.items[0]).toMatchObject({
      key: "AY-1",
      severity: "CRITICAL",
      type: "CODE_SMELL",
      line: 12
    });
    expect(normalized.items[1]).toMatchObject({
      key: "AY-2",
      severity: "BLOCKER",
      type: "SECURITY_HOTSPOT",
      line: 7
    });
  });

  it("normalizes projects and quality gate statuses (preserving WARN distinctly)", () => {
    const projects = normalizeSonarProjects(
      {
        total: 1,
        components: [{ key: "acme_web", name: "Acme Web", qualifier: "TRK" }]
      },
      "acme"
    );
    expect(projects.items[0]).toEqual({
      key: "acme_web",
      name: "Acme Web",
      organization: "acme",
      qualifier: "TRK"
    });
    expect(projects.hasMore).toBe(false);

    expect(normalizeSonarQualityGate({ projectStatus: { status: "OK", conditions: [] } }).status).toBe("OK");
    expect(
      normalizeSonarQualityGate({
        projectStatus: {
          status: "WARN",
          conditions: [{ metricKey: "coverage", status: "WARN", actualValue: "72", errorThreshold: "80" }]
        }
      })
    ).toMatchObject({
      status: "WARN",
      conditions: [{ metric: "coverage", status: "WARN", actualValue: "72", errorThreshold: "80" }]
    });
    expect(normalizeSonarQualityGate({ projectStatus: { status: "ERROR" } }).status).toBe("ERROR");
    expect(normalizeSonarQualityGate("not-json").status).toBe("NONE");
  });

  it("handles missing credentials cleanly", async () => {
    const service = new SonarQubeService({ token: "" });
    expect(service.isConfigured()).toBe(false);

    const status = await service.checkConnection();
    expect(status.configured).toBe(false);
    expect(status.connected).toBe(false);

    const gate = await service.getQualityGateStatus({ projectKey: "acme_web" });
    expect(gate.status).toBe("NOT_CONFIGURED");
    await expect(service.discoverProjects()).rejects.toMatchObject({ statusCode: 503 });
  });

  it("initializes MCP, filters out write tools, discovers projects, fetches branch-aware findings and gate", async () => {
    const mock = createMockMcpFetch({
      callTool: (name, args) => {
        if (name === "search_my_sonarqube_projects") {
          return {
            paging: { total: 1 },
            projects: [{ key: "acme_api", name: "Acme API", organization: args.organization }]
          };
        }
        if (name === "search_sonar_issues") {
          expect(args.branch).toBe("develop");
          expect(args.projects).toEqual(["acme_api"]);
          return {
            paging: { total: 1 },
            issues: [
              {
                key: "ISSUE-9",
                rule: "typescript:S1481",
                severity: "MINOR",
                type: "CODE_SMELL",
                message: "Unused variable",
                component: "acme_api:src/index.ts",
                line: 4
              }
            ]
          };
        }
        if (name === "get_project_quality_gate_status") {
          expect(args.branch).toBe("develop");
          return { projectStatus: { status: "OK", conditions: [] } };
        }
        return {};
      }
    });

    const service = new SonarQubeService({
      token: "squ_secret_token_for_test",
      organization: "acme",
      fetch: mock.fetch
    });

    try {
      const status = await service.checkConnection();
      expect(status.connected).toBe(true);
      expect(status.readOnlyTools).toEqual([
        "search_sonar_issues",
        "search_my_sonarqube_projects",
        "get_project_quality_gate_status"
      ]);
      expect(status.readOnlyTools).not.toContain("change_issue_status");
      expect(status.readOnlyTools).not.toContain("delete_project");

      const projects = await service.discoverProjects({ page: 1, pageSize: 10 });
      expect(projects.items[0]?.key).toBe("acme_api");

      const findings = await service.fetchFindings({
        projectKey: "acme_api",
        branch: "develop",
        page: 1,
        pageSize: 10
      });
      expect(findings.items).toHaveLength(1);
      expect(findings.items[0]?.key).toBe("ISSUE-9");

      const gate = await service.getQualityGateStatus({
        projectKey: "acme_api",
        branch: "develop"
      });
      expect(gate.status).toBe("OK");
    } finally {
      await service.close();
    }
  });

  it("supports anonymous public read-only REST mode without a token", async () => {
    const requested: Array<{ url: string; auth: string | null }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      requested.push({ url, auth: headers.get("authorization") });
      if (url.includes("/api/qualitygates/project_status")) {
        return new Response(
          JSON.stringify({ projectStatus: { status: "OK", conditions: [] } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/api/issues/search")) {
        return new Response(
          JSON.stringify({
            paging: { total: 1 },
            issues: [
              {
                key: "ISSUE-1",
                rule: "typescript:S1481",
                severity: "MINOR",
                type: "CODE_SMELL",
                message: "Unused variable",
                component: "acme_web:src/a.ts",
                line: 3
              }
            ]
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("not found", { status: 404 });
    };

    const service = new SonarQubeService({
      token: "",
      hostUrl: "https://sonarcloud.example",
      organization: "acme",
      projectKey: "acme_web",
      publicReadOnly: true,
      fetch: mockFetch
    });

    try {
      expect(service.isConfigured()).toBe(true);
      const status = await service.checkConnection();
      expect(status.connected).toBe(true);
      expect(status.readOnlyTools).toEqual(["rest:issues-search", "rest:quality-gate"]);

      const findings = await service.fetchFindings({ projectKey: "acme_web", branch: "main" });
      expect(findings.items[0]?.key).toBe("ISSUE-1");

      const gate = await service.getQualityGateStatus({ projectKey: "acme_web", branch: "main" });
      expect(gate.status).toBe("OK");
      expect(requested.every((call) => call.auth === null)).toBe(true);
      expect(requested.some((call) => call.url.includes("branch=main"))).toBe(true);
    } finally {
      await service.close();
    }
  });

  it("redacts tokens when MCP HTTP calls fail", async () => {
    const mock = createMockMcpFetch({
      failStatus: 401,
      failBody: "Unauthorized token squ_leak_attempt_999"
    });
    const service = new SonarQubeService({
      token: "squ_leak_attempt_999",
      fetch: mock.fetch
    });

    try {
      const status = await service.checkConnection();
      expect(status.connected).toBe(false);
      expect(status.error).not.toContain("squ_leak_attempt_999");
    } finally {
      await service.close();
    }
  });
});
