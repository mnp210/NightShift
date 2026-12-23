import { describe, expect, it } from "vitest";
import { SonarQubeService } from "@reponight/integrations";
import {
  getSanitizedCredentialStatus,
  getSonarQubeCapabilityStatus,
  loadConfig
} from "@reponight/shared";

function createDualMockFetch(options: {
  mcpFailStatus?: number;
  mcpFailBody?: string;
  gateStatusCode?: number;
  gateStatus?: "OK" | "WARN" | "ERROR" | "NONE";
  issues?: Array<{
    key: string;
    rule: string;
    severity: string;
    type: string;
    message: string;
    component: string;
    line?: number;
  }>;
}): { fetch: typeof fetch; authHeaders: Array<string | null> } {
  const authHeaders: Array<string | null> = [];

  const mockFetch: typeof fetch = async (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const headers = new Headers(init?.headers);
    authHeaders.push(headers.get("authorization"));

    if (url.includes("/api/qualitygates/project_status")) {
      const code = options.gateStatusCode ?? 200;
      if (code !== 200) {
        return new Response("Forbidden", { status: code });
      }
      return new Response(
        JSON.stringify({
          projectStatus: { status: options.gateStatus ?? "OK", conditions: [] }
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (url.includes("/api/issues/search")) {
      const items = options.issues ?? [];
      return new Response(
        JSON.stringify({ paging: { total: items.length }, issues: items }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (options.mcpFailStatus) {
      return new Response(options.mcpFailBody ?? "Unauthorized", {
        status: options.mcpFailStatus,
        headers: { "Content-Type": "text/plain" }
      });
    }

    const body = JSON.parse(String(init?.body ?? "{}")) as {
      id?: number | string | null;
      method?: string;
    };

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
        {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Mcp-Session-Id": "sess-auth-test"
          }
        }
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
            tools: [
              { name: "search_sonar_issues" },
              { name: "get_project_quality_gate_status" }
            ]
          }
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: {} }), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  };

  return { fetch: mockFetch, authHeaders };
}

describe("SonarQube separated authentication & capability status", () => {
  it("keeps public access operational without a token while marking authenticated access missing", async () => {
    const config = loadConfig(
      {
        SONARQUBE_TOKEN: "",
        SONARQUBE_PUBLIC_READ_ONLY: "true",
        SONARQUBE_PROJECT_KEY: "mnp210_NightShift",
        SONARQUBE_FREE_TIER: "true"
      },
      process.cwd()
    );

    const caps = getSonarQubeCapabilityStatus(config);
    expect(caps.tokenConfigured).toBe(false);
    expect(caps.publicReadOnlyEnabled).toBe(true);
    expect(caps.accessMode).toBe("public_read_only");
    expect(caps.authenticatedAccess).toBe("missing");
    expect(caps.publicReadAccess).toBe("available");
    expect(caps.projectAccessibility).toBe("not_checked");
    expect(caps.analysisCapability).toBe("main_only_ci_secret");
    expect(caps.ciTokenSource).toBe("github_actions_secret:SONAR_TOKEN");

    const sanitized = getSanitizedCredentialStatus(config);
    expect(sanitized.sonarQubeConfigured).toBe(true); // backward compat
    expect(sanitized.sonarQubeTokenConfigured).toBe(false);
    expect(sanitized.sonarQubePublicReadOnly).toBe(true);

    const mock = createDualMockFetch({
      gateStatus: "ERROR",
      issues: [
        {
          key: "PUB-1",
          rule: "typescript:S2871",
          severity: "CRITICAL",
          type: "BUG",
          message: "Provide compare function",
          component: "mnp210_NightShift:src/a.ts",
          line: 10
        }
      ]
    });
    const service = new SonarQubeService({
      token: "",
      hostUrl: "https://sonarcloud.example",
      projectKey: "mnp210_NightShift",
      publicReadOnly: true,
      freeTier: true,
      fetch: mock.fetch
    });

    try {
      const status = await service.checkConnection();
      expect(status.connected).toBe(true);
      expect(status.accessMode).toBe("public_read_only");
      expect(status.authenticatedAccess).toBe("missing");
      expect(status.publicReadAccess).toBe("available");
      expect(status.projectAccessibility).toBe("accessible");
      expect(status.analysisCapability).toBe("main_only_ci_secret");
      expect(status.qualityGateStatus).toBe("ERROR");

      const findings = await service.fetchFindings({
        projectKey: "mnp210_NightShift",
        branch: "main"
      });
      expect(findings.items).toHaveLength(1);
      expect(mock.authHeaders.every((header) => header === null)).toBe(true);
    } finally {
      await service.close();
    }
  });

  it("reports authenticated access verified when configured token succeeds", async () => {
    const config = loadConfig(
      {
        SONARQUBE_TOKEN: "squ_valid_test_token_never_leak",
        SONARQUBE_PUBLIC_READ_ONLY: "false",
        SONARQUBE_PROJECT_KEY: "mnp210_NightShift",
        SONARQUBE_FREE_TIER: "false"
      },
      process.cwd()
    );

    const caps = getSonarQubeCapabilityStatus(config);
    expect(caps.tokenConfigured).toBe(true);
    expect(caps.authenticatedAccess).toBe("not_checked");
    expect(caps.analysisCapability).toBe("branch_and_main");
    expect(JSON.stringify(getSanitizedCredentialStatus(config))).not.toContain(
      "squ_valid_test_token_never_leak"
    );

    const mock = createDualMockFetch({ gateStatus: "OK" });
    const service = new SonarQubeService({
      token: "squ_valid_test_token_never_leak",
      hostUrl: "https://sonarcloud.example",
      projectKey: "mnp210_NightShift",
      publicReadOnly: false,
      freeTier: false,
      fetch: mock.fetch
    });

    try {
      const status = await service.checkConnection();
      expect(status.connected).toBe(true);
      expect(status.accessMode).toBe("authenticated");
      expect(status.tokenConfigured).toBe(true);
      expect(status.authenticatedAccess).toBe("verified");
      expect(status.projectAccessibility).toBe("accessible");
      expect(status.analysisCapability).toBe("branch_and_main");
      expect(status.qualityGateStatus).toBe("OK");
      expect(JSON.stringify(status)).not.toContain("squ_valid_test_token_never_leak");
    } finally {
      await service.close();
    }
  });

  it("reports missing token and unavailable public access when neither is configured", async () => {
    const config = loadConfig(
      {
        SONARQUBE_TOKEN: "",
        SONARQUBE_PUBLIC_READ_ONLY: "false",
        SONARQUBE_PROJECT_KEY: ""
      },
      process.cwd()
    );

    const caps = getSonarQubeCapabilityStatus(config);
    expect(caps.accessMode).toBe("unconfigured");
    expect(caps.tokenConfigured).toBe(false);
    expect(caps.authenticatedAccess).toBe("missing");
    expect(caps.publicReadAccess).toBe("unavailable");
    expect(caps.projectAccessibility).toBe("unconfigured");
    expect(getSanitizedCredentialStatus(config).sonarQubeConfigured).toBe(false);

    const service = new SonarQubeService({
      token: "",
      publicReadOnly: false
    });
    try {
      const status = await service.checkConnection();
      expect(status.configured).toBe(false);
      expect(status.connected).toBe(false);
      expect(status.authenticatedAccess).toBe("missing");
      expect(status.publicReadAccess).toBe("unavailable");
      expect(status.projectAccessibility).toBe("unconfigured");
      expect(status.qualityGateStatus).toBe("NOT_CONFIGURED");
    } finally {
      await service.close();
    }
  });

  it("reports invalid authentication on HTTP 401 without leaking the token", async () => {
    const secret = "squ_invalid_token_do_not_leak";
    const mock = createDualMockFetch({
      mcpFailStatus: 401,
      mcpFailBody: `Unauthorized: invalid token ${secret}`
    });

    const service = new SonarQubeService({
      token: secret,
      hostUrl: "https://sonarcloud.example",
      projectKey: "mnp210_NightShift",
      publicReadOnly: true,
      fetch: mock.fetch
    });

    try {
      const status = await service.checkConnection();
      expect(status.connected).toBe(false);
      expect(status.tokenConfigured).toBe(true);
      expect(status.authenticatedAccess).toBe("invalid");
      expect(status.publicReadAccess).toBe("available");
      expect(status.error).not.toContain(secret);
    } finally {
      await service.close();
    }
  });

  it("distinguishes quality-gate failure from successful authentication and project access", async () => {
    const mock = createDualMockFetch({
      gateStatus: "ERROR"
    });

    const service = new SonarQubeService({
      token: "squ_valid_gate_error_token",
      hostUrl: "https://sonarcloud.example",
      projectKey: "mnp210_NightShift",
      freeTier: true,
      fetch: mock.fetch
    });

    try {
      const status = await service.checkConnection();
      expect(status.connected).toBe(true);
      expect(status.authenticatedAccess).toBe("verified");
      expect(status.projectAccessibility).toBe("accessible");
      expect(status.analysisCapability).toBe("main_only_ci_secret");
      expect(status.qualityGateStatus).toBe("ERROR");
    } finally {
      await service.close();
    }
  });
});
