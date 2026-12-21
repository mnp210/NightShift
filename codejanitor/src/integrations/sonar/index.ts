import {
  McpHttpClient,
  type McpCallToolResult,
  type McpTool,
  type JsonObject,
} from "@future-agi/omega-core";
import type { SonarGateResult, SonarGateStatus, SonarIssue } from "../../types/index.js";

const ALLOWED_READ_ONLY_TOOL_NAMES = new Set([
  "search_sonar_issues",
  "search_my_sonarqube_projects",
  "list_organizations",
  "get_project_quality_gate_status",
  "list_quality_gates",
  "get_issue",
  "search_issues",
]);

export type SonarMcpAdapterOptions = {
  url: string;
  token: string;
  organization: string;
  projectKey: string;
  fetch?: typeof fetch;
  requestTimeoutMs?: number;
};

function extractTextOrJson(result: McpCallToolResult): unknown {
  if (result.structuredContent !== undefined) {
    return result.structuredContent;
  }

  const texts: string[] = [];
  for (const part of result.content ?? []) {
    if (part && typeof part === "object" && "text" in part && typeof (part as { text?: unknown }).text === "string") {
      texts.push((part as { text: string }).text);
    }
  }

  const combined = texts.join("\n").trim();
  if (!combined) {
    return null;
  }
  try {
    return JSON.parse(combined);
  } catch {
    return combined;
  }
}

export function normalizeSonarIssues(raw: unknown, defaultProjectKey: string): SonarIssue[] {
  const candidates = extractIssuesArray(raw);
  const seen = new Set<string>();
  const normalized: SonarIssue[] = [];

  for (const item of candidates) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const obj = item as Record<string, unknown>;
    const key = typeof obj.key === "string" ? obj.key : "";
    if (!key || seen.has(key)) {
      continue;
    }
    seen.add(key);

    const component = typeof obj.component === "string" ? obj.component : undefined;
    const filePath =
      typeof obj.filePath === "string"
        ? obj.filePath
        : component && component.includes(":")
          ? component.split(":").slice(1).join(":")
          : component;

    const line =
      typeof obj.line === "number"
        ? obj.line
        : obj.textRange && typeof obj.textRange === "object" && typeof (obj.textRange as Record<string, unknown>).startLine === "number"
          ? ((obj.textRange as Record<string, unknown>).startLine as number)
          : undefined;

    const impactsRaw = Array.isArray(obj.impacts) ? obj.impacts : Array.isArray(obj.impact) ? obj.impact : [];
    const impact = impactsRaw
      .map((entry) => {
        if (typeof entry === "string") return entry;
        if (entry && typeof entry === "object") {
          const rec = entry as Record<string, unknown>;
          const quality = typeof rec.softwareQuality === "string" ? rec.softwareQuality : "";
          const sev = typeof rec.severity === "string" ? rec.severity : "";
          return quality && sev ? `${quality}:${sev}` : quality || sev;
        }
        return "";
      })
      .filter(Boolean);

    const tags = Array.isArray(obj.tags)
      ? obj.tags.filter((tag): tag is string => typeof tag === "string")
      : undefined;

    normalized.push({
      key,
      projectKey: typeof obj.project === "string"
        ? obj.project
        : typeof obj.projectKey === "string"
          ? obj.projectKey
          : defaultProjectKey,
      rule: typeof obj.rule === "string" ? obj.rule : "unknown",
      message: typeof obj.message === "string" ? obj.message : "",
      filePath,
      line,
      severity: typeof obj.severity === "string" ? obj.severity : undefined,
      impact,
      status: typeof obj.issueStatus === "string"
        ? obj.issueStatus
        : typeof obj.status === "string"
          ? obj.status
          : "OPEN",
      type: typeof obj.type === "string" ? obj.type : undefined,
      tags,
    });
  }

  return normalized;
}

function extractIssuesArray(raw: unknown): unknown[] {
  if (Array.isArray(raw)) {
    return raw;
  }
  if (!raw || typeof raw !== "object") {
    return [];
  }
  const rec = raw as Record<string, unknown>;
  if (Array.isArray(rec.issues)) {
    return rec.issues;
  }
  if (rec.paging && Array.isArray(rec.components)) {
    return [];
  }
  return [];
}

export function normalizeQualityGate(raw: unknown): SonarGateResult {
  if (!raw || typeof raw !== "object") {
    return {
      status: "UNKNOWN",
      conditions: [],
      rawSummary: typeof raw === "string" ? raw : "No quality gate payload returned.",
    };
  }

  const obj = raw as Record<string, unknown>;
  const projectStatus =
    obj.projectStatus && typeof obj.projectStatus === "object"
      ? (obj.projectStatus as Record<string, unknown>)
      : obj;

  const rawStatus = String(projectStatus.status ?? obj.status ?? "").toUpperCase();
  let status: SonarGateStatus = "UNKNOWN";
  if (rawStatus === "OK" || rawStatus === "PASSED" || rawStatus === "SUCCESS") {
    status = "PASSED";
  } else if (rawStatus === "ERROR" || rawStatus === "FAILED" || rawStatus === "WARN") {
    status = "FAILED";
  }

  const rawConditions = Array.isArray(projectStatus.conditions) ? projectStatus.conditions : [];
  const conditions = rawConditions
    .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === "object"))
    .map((c) => ({
      metric: String(c.metricKey ?? c.metric ?? "unknown"),
      status: String(c.status ?? "UNKNOWN"),
      actualValue: c.actualValue !== undefined ? String(c.actualValue) : undefined,
      errorThreshold: c.errorThreshold !== undefined ? String(c.errorThreshold) : undefined,
    }));

  return {
    status,
    conditions,
    rawSummary: `Quality gate status: ${status} (${conditions.length} conditions)`,
  };
}

export class SonarMcpAdapter {
  private readonly client: McpHttpClient;
  private readonly organization: string;
  private readonly projectKey: string;

  constructor(options: SonarMcpAdapterOptions) {
    this.organization = options.organization;
    this.projectKey = options.projectKey;
    this.client = new McpHttpClient({
      url: options.url,
      authToken: options.token,
      headers: {
        SONARQUBE_ORG: options.organization,
        SONARQUBE_TOOLSETS: "issues,quality-gates",
      },
      redact: [options.token],
      cacheToolsList: true,
      requestTimeoutMs: options.requestTimeoutMs ?? 30_000,
      fetch: options.fetch,
      clientInfo: {
        name: "codejanitor",
        version: "0.1.0",
      },
    });
  }

  async listReadOnlyTools(): Promise<McpTool[]> {
    const tools = await this.client.listTools();
    return tools.filter((tool) => isReadOnlySonarTool(tool.name));
  }

  async listProjects(): Promise<unknown> {
    const tools = await this.listReadOnlyTools();
    const projectTool = tools.find((t) => t.name === "search_my_sonarqube_projects");
    if (!projectTool) {
      return [];
    }
    const result = await this.client.callTool(projectTool.name, {
      q: this.projectKey,
    });
    if (result.isError) {
      throw new Error(`SonarQube MCP ${projectTool.name} failed.`);
    }
    return extractTextOrJson(result);
  }

  async fetchOpenIssues(options: { branch?: string; pullRequest?: string } = {}): Promise<SonarIssue[]> {
    const tools = await this.listReadOnlyTools();
    const searchTool = tools.find(
      (t) => t.name === "search_sonar_issues" || t.name === "search_issues",
    );
    if (!searchTool) {
      throw new Error("SonarQube MCP server did not expose a read-only issue-search tool.");
    }

    const args: JsonObject = {
      projects: [this.projectKey],
      projectKeys: [this.projectKey],
      organization: this.organization,
      issueStatuses: ["OPEN"],
      statuses: ["OPEN"],
    };

    if (options.pullRequest) {
      args.pullRequest = options.pullRequest;
    } else if (options.branch) {
      args.branch = options.branch;
    }

    const result = await this.client.callTool(searchTool.name, args);
    if (result.isError) {
      throw new Error(`SonarQube MCP ${searchTool.name} returned an error.`);
    }

    const payload = extractTextOrJson(result);
    return normalizeSonarIssues(payload, this.projectKey);
  }

  async getQualityGateStatus(options: { branch?: string; pullRequest?: string } = {}): Promise<SonarGateResult> {
    const tools = await this.listReadOnlyTools();
    const gateTool = tools.find((t) => t.name === "get_project_quality_gate_status");
    if (!gateTool) {
      return {
        status: "UNKNOWN",
        conditions: [],
        rawSummary: "Quality gate tool not exposed by SonarQube MCP server.",
      };
    }

    const args: JsonObject = {
      projectKey: this.projectKey,
      organization: this.organization,
    };
    if (options.pullRequest) {
      args.pullRequest = options.pullRequest;
    } else if (options.branch) {
      args.branch = options.branch;
    }

    const result = await this.client.callTool(gateTool.name, args);
    if (result.isError) {
      return {
        status: "UNKNOWN",
        conditions: [],
        rawSummary: "SonarQube MCP quality-gate call returned an error.",
      };
    }

    const payload = extractTextOrJson(result);
    return normalizeQualityGate(payload);
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}

export function isReadOnlySonarTool(toolName: string): boolean {
  if (ALLOWED_READ_ONLY_TOOL_NAMES.has(toolName)) {
    return true;
  }
  const lower = toolName.toLowerCase();
  const isReadVerb =
    lower.startsWith("get_") ||
    lower.startsWith("list_") ||
    lower.startsWith("search_");
  const isAllowedDomain =
    lower.includes("issue") ||
    lower.includes("quality_gate") ||
    lower.includes("project") ||
    lower.includes("organization");
  const isWriteVerb =
    lower.includes("change") ||
    lower.includes("update") ||
    lower.includes("set_") ||
    lower.includes("create") ||
    lower.includes("delete") ||
    lower.includes("transition") ||
    lower.includes("assign");
  return isReadVerb && isAllowedDomain && !isWriteVerb;
}
