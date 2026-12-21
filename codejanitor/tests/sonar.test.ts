import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config/index.js";
import {
  SonarMcpAdapter,
  isReadOnlySonarTool,
  normalizeQualityGate,
  normalizeSonarIssues,
} from "../src/integrations/sonar/index.js";

function createMockSonarFetch(): typeof fetch {
  return async (_input, init) => {
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("authorization"), "Bearer test-sonar-token");
    assert.equal(headers.get("sonarqube_org"), "my-org");

    const bodyText = typeof init?.body === "string" ? init.body : "";
    const req = JSON.parse(bodyText) as { id?: number; method: string; params?: Record<string, unknown> };

    const jsonReply = (result: unknown) =>
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: req.id ?? null,
          result,
        }),
        {
          status: 200,
          headers: {
            "content-type": "application/json",
            "mcp-session-id": "mock-session-1",
          },
        },
      );

    if (req.method === "initialize") {
      return jsonReply({
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "mock-sonar-mcp", version: "1.0.0" },
      });
    }

    if (req.method === "notifications/initialized") {
      return new Response(null, { status: 202 });
    }

    if (req.method === "tools/list") {
      return jsonReply({
        tools: [
          { name: "search_sonar_issues", description: "Search issues" },
          { name: "get_project_quality_gate_status", description: "Get gate status" },
          { name: "change_sonar_issue_status", description: "Mutating tool should be filtered out" },
        ],
      });
    }

    if (req.method === "tools/call") {
      const name = req.params?.name;
      if (name === "search_sonar_issues") {
        return jsonReply({
          content: [
            {
              type: "text",
              text: JSON.stringify({
                issues: [
                  {
                    key: "AY-1",
                    project: "my-proj",
                    rule: "typescript:S1481",
                    message: "Remove the declaration of the unused 'tmp' variable.",
                    component: "my-proj:src/math.ts",
                    line: 12,
                    severity: "MINOR",
                    type: "CODE_SMELL",
                    issueStatus: "OPEN",
                    impacts: [{ softwareQuality: "MAINTAINABILITY", severity: "LOW" }],
                  },
                  {
                    key: "AY-1",
                    project: "my-proj",
                    rule: "typescript:S1481",
                    message: "Duplicate issue should be deduplicated.",
                    component: "my-proj:src/math.ts",
                  },
                ],
              }),
            },
          ],
        });
      }

      if (name === "get_project_quality_gate_status") {
        return jsonReply({
          content: [
            {
              type: "text",
              text: JSON.stringify({
                projectStatus: {
                  status: "OK",
                  conditions: [
                    { metricKey: "new_bugs", status: "OK", actualValue: "0", errorThreshold: "0" },
                  ],
                },
              }),
            },
          ],
        });
      }
    }

    return jsonReply({});
  };
}

test("Sonar MCP adapter exposes read-only tools, fetches issues, and reads quality gate", async () => {
  const adapter = new SonarMcpAdapter({
    url: "https://api.sonarcloud.io/mcp",
    token: "test-sonar-token",
    organization: "my-org",
    projectKey: "my-proj",
    fetch: createMockSonarFetch(),
  });

  const tools = await adapter.listReadOnlyTools();
  assert.deepEqual(
    tools.map((t) => t.name),
    ["search_sonar_issues", "get_project_quality_gate_status"],
  );
  assert.equal(isReadOnlySonarTool("change_sonar_issue_status"), false);

  const issues = await adapter.fetchOpenIssues({ branch: "main" });
  assert.equal(issues.length, 1);
  assert.equal(issues[0].key, "AY-1");
  assert.equal(issues[0].filePath, "src/math.ts");
  assert.equal(issues[0].line, 12);

  const gate = await adapter.getQualityGateStatus({ pullRequest: "7" });
  assert.equal(gate.status, "PASSED");
  assert.equal(gate.conditions.length, 1);

  await adapter.close();
});

test("Sonar normalizers handle empty/malformed payloads safely", () => {
  assert.deepEqual(normalizeSonarIssues(null, "proj"), []);
  assert.equal(normalizeQualityGate({ projectStatus: { status: "ERROR" } }).status, "FAILED");
  assert.equal(normalizeQualityGate(undefined).status, "UNKNOWN");
});

test(
  "Opt-in live SonarQube MCP connection test",
  { skip: process.env.CODEJANITOR_LIVE_SONAR_TEST !== "1" },
  async () => {
    const config = loadConfig();
    const adapter = new SonarMcpAdapter({
      url: config.sonarQubeMcpUrl,
      token: config.sonarQubeToken,
      organization: config.sonarQubeOrg,
      projectKey: config.sonarQubeProjectKey,
    });
    try {
      const tools = await adapter.listReadOnlyTools();
      assert.ok(tools.length > 0);
      const issues = await adapter.fetchOpenIssues({ branch: config.sonarQubeBranch });
      assert.ok(Array.isArray(issues));
    } finally {
      await adapter.close();
    }
  },
);
