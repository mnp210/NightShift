import {
  McpHttpClient,
  type JsonObject,
  type McpCallToolResult,
  type McpTool
} from "@future-agi/omega-core";
import {
  redactErrorMessage,
  type PaginatedResult,
  type QualityGateStatus,
  type SonarQubeConnectionStatus,
  type SonarQubeFinding,
  type SonarQubeProjectSummary,
  type SonarQubeQualityGateCondition,
  type SonarQubeQualityGateResult
} from "@reponight/shared";

const ALLOWED_READ_ONLY_TOOL_NAMES = new Set([
  "search_sonar_issues",
  "search_my_sonarqube_projects",
  "list_organizations",
  "get_project_quality_gate_status",
  "list_quality_gates",
  "get_issue",
  "search_issues"
]);

const WRITE_VERB_PATTERN =
  /(change|update|set_|create|delete|transition|assign|mark|accept|dismiss|resolve|reopen|bulk|write|add_|remove_|comment|submit)/i;

export class SonarQubeIntegrationError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = "SonarQubeIntegrationError";
    this.statusCode = statusCode;
  }
}

export function isReadOnlySonarTool(toolName: string): boolean {
  if (WRITE_VERB_PATTERN.test(toolName)) {
    return false;
  }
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
  return isReadVerb && isAllowedDomain;
}

function extractTextOrJson(result: McpCallToolResult): unknown {
  if (result.structuredContent !== undefined) {
    return result.structuredContent;
  }

  const texts: string[] = [];
  for (const part of result.content ?? []) {
    if (
      part &&
      typeof part === "object" &&
      "text" in part &&
      typeof (part as { text?: unknown }).text === "string"
    ) {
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

function normalizeSeverity(raw: unknown): SonarQubeFinding["severity"] {
  const upper = String(raw ?? "INFO").toUpperCase();
  if (upper === "BLOCKER" || upper === "CRITICAL" || upper === "MAJOR" || upper === "MINOR" || upper === "INFO") {
    return upper;
  }
  if (upper === "HIGH") return "CRITICAL";
  if (upper === "MEDIUM") return "MAJOR";
  if (upper === "LOW") return "MINOR";
  return "INFO";
}

function normalizeFindingType(raw: unknown): SonarQubeFinding["type"] {
  const upper = String(raw ?? "CODE_SMELL").toUpperCase();
  if (
    upper === "BUG" ||
    upper === "VULNERABILITY" ||
    upper === "CODE_SMELL" ||
    upper === "SECURITY_HOTSPOT"
  ) {
    return upper;
  }
  return "CODE_SMELL";
}

export function normalizeSonarFindings(
  raw: unknown,
  options: { page?: number; pageSize?: number } = {}
): PaginatedResult<SonarQubeFinding> {
  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.min(500, Math.max(1, options.pageSize ?? 50));

  let candidates: unknown[] = [];
  let total: number | undefined;

  if (Array.isArray(raw)) {
    candidates = raw;
  } else if (raw && typeof raw === "object") {
    const rec = raw as Record<string, unknown>;
    if (Array.isArray(rec.issues)) {
      candidates = rec.issues;
    } else if (Array.isArray(rec.findings)) {
      candidates = rec.findings;
    }
    if (rec.paging && typeof rec.paging === "object") {
      const paging = rec.paging as Record<string, unknown>;
      if (typeof paging.total === "number" && Number.isFinite(paging.total)) {
        total = paging.total;
      }
    } else if (typeof rec.total === "number" && Number.isFinite(rec.total)) {
      total = rec.total;
    }
  }

  const seen = new Set<string>();
  const items: SonarQubeFinding[] = [];

  for (const entry of candidates) {
    if (!entry || typeof entry !== "object") {
      continue;
    }
    const obj = entry as Record<string, unknown>;
    const key = typeof obj.key === "string" ? obj.key : "";
    if (!key || seen.has(key)) {
      continue;
    }
    seen.add(key);

    const component = typeof obj.component === "string"
      ? obj.component
      : typeof obj.filePath === "string"
        ? obj.filePath
        : "unknown";

    const line =
      typeof obj.line === "number" && Number.isFinite(obj.line)
        ? obj.line
        : obj.textRange &&
            typeof obj.textRange === "object" &&
            typeof (obj.textRange as Record<string, unknown>).startLine === "number"
          ? ((obj.textRange as Record<string, unknown>).startLine as number)
          : undefined;

    items.push({
      key,
      rule: typeof obj.rule === "string" ? obj.rule : "unknown",
      severity: normalizeSeverity(obj.severity),
      type: normalizeFindingType(obj.type),
      message: typeof obj.message === "string" ? obj.message : "",
      component,
      ...(line !== undefined ? { line } : {})
    });
  }

  const hasMore =
    total !== undefined ? page * pageSize < total : items.length >= pageSize;

  return {
    items,
    page,
    pageSize,
    ...(total !== undefined ? { total } : {}),
    hasMore
  };
}

export function normalizeSonarProjects(
  raw: unknown,
  defaultOrganization: string,
  options: { page?: number; pageSize?: number } = {}
): PaginatedResult<SonarQubeProjectSummary> {
  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, options.pageSize ?? 50));

  let candidates: unknown[] = [];
  let total: number | undefined;

  if (Array.isArray(raw)) {
    candidates = raw;
  } else if (raw && typeof raw === "object") {
    const rec = raw as Record<string, unknown>;
    if (Array.isArray(rec.projects)) {
      candidates = rec.projects;
    } else if (Array.isArray(rec.components)) {
      candidates = rec.components;
    }
    if (rec.paging && typeof rec.paging === "object") {
      const paging = rec.paging as Record<string, unknown>;
      if (typeof paging.total === "number" && Number.isFinite(paging.total)) {
        total = paging.total;
      }
    } else if (typeof rec.total === "number" && Number.isFinite(rec.total)) {
      total = rec.total;
    }
  }

  const items: SonarQubeProjectSummary[] = [];
  for (const entry of candidates) {
    if (!entry || typeof entry !== "object") {
      continue;
    }
    const obj = entry as Record<string, unknown>;
    const key = typeof obj.key === "string" ? obj.key : "";
    if (!key) {
      continue;
    }
    items.push({
      key,
      name: typeof obj.name === "string" && obj.name ? obj.name : key,
      organization:
        typeof obj.organization === "string" && obj.organization
          ? obj.organization
          : defaultOrganization,
      ...(typeof obj.qualifier === "string" ? { qualifier: obj.qualifier } : {}),
      ...(typeof obj.visibility === "string" ? { visibility: obj.visibility } : {}),
      ...(typeof obj.lastAnalysisDate === "string" ? { lastAnalysisDate: obj.lastAnalysisDate } : {})
    });
  }

  const hasMore =
    total !== undefined ? page * pageSize < total : items.length >= pageSize;

  return {
    items,
    page,
    pageSize,
    ...(total !== undefined ? { total } : {}),
    hasMore
  };
}

export function normalizeSonarQualityGate(raw: unknown): SonarQubeQualityGateResult {
  if (!raw || typeof raw !== "object") {
    return {
      status: "NONE",
      conditions: [],
      rawSummary: typeof raw === "string" ? raw : "No quality gate payload returned."
    };
  }

  const obj = raw as Record<string, unknown>;
  const projectStatus =
    obj.projectStatus && typeof obj.projectStatus === "object"
      ? (obj.projectStatus as Record<string, unknown>)
      : obj;

  const rawStatus = String(projectStatus.status ?? obj.status ?? "").toUpperCase();
  let status: QualityGateStatus = "NONE";
  if (rawStatus === "OK" || rawStatus === "PASSED" || rawStatus === "SUCCESS") {
    status = "OK";
  } else if (rawStatus === "WARN" || rawStatus === "WARNING") {
    status = "WARN";
  } else if (rawStatus === "ERROR" || rawStatus === "FAILED" || rawStatus === "FAIL") {
    status = "ERROR";
  }

  const rawConditions = Array.isArray(projectStatus.conditions) ? projectStatus.conditions : [];
  const conditions: SonarQubeQualityGateCondition[] = rawConditions
    .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === "object"))
    .map((c) => ({
      metric: String(c.metricKey ?? c.metric ?? "unknown"),
      status: String(c.status ?? "UNKNOWN"),
      ...(c.actualValue !== undefined ? { actualValue: String(c.actualValue) } : {}),
      ...(c.errorThreshold !== undefined ? { errorThreshold: String(c.errorThreshold) } : {})
    }));

  return {
    status,
    conditions,
    rawSummary: `Quality gate status: ${status} (${conditions.length} conditions)`
  };
}

export interface SonarQubeServiceOptions {
  token: string;
  hostUrl?: string;
  mcpUrl?: string;
  organization?: string;
  projectKey?: string;
  publicReadOnly?: boolean;
  freeTier?: boolean;
  requestTimeoutMs?: number;
  fetch?: typeof fetch;
}

export class SonarQubeService {
  private readonly token: string;
  private readonly hostUrl: string;
  private readonly mcpUrl: string;
  private readonly defaultOrganization: string;
  private readonly defaultProjectKey: string;
  private readonly publicReadOnly: boolean;
  private readonly freeTier: boolean;
  private readonly requestTimeoutMs: number;
  private readonly fetchImpl?: typeof fetch;
  private client: McpHttpClient | null = null;

  constructor(options: SonarQubeServiceOptions) {
    this.token = options.token.trim();
    this.hostUrl = (options.hostUrl ?? "https://sonarcloud.io").trim();
    this.mcpUrl = (options.mcpUrl ?? "https://api.sonarcloud.io/mcp").trim();
    this.defaultOrganization = (options.organization ?? "").trim();
    this.defaultProjectKey = (options.projectKey ?? "").trim();
    this.publicReadOnly = options.publicReadOnly === true;
    this.freeTier = options.freeTier ?? true;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 30_000;
    this.fetchImpl = options.fetch;
  }

  isConfigured(): boolean {
    return Boolean(this.token || this.publicReadOnly);
  }

  private getClient(): McpHttpClient {
    if (!this.token) {
      throw new SonarQubeIntegrationError(
        "SonarQube integration is not configured. Set SONARQUBE_TOKEN in the server environment.",
        503
      );
    }
    if (!this.client) {
      const headers: Record<string, string> = {
        SONARQUBE_TOOLSETS: "issues,quality-gates,projects"
      };
      if (this.defaultOrganization) {
        headers.SONARQUBE_ORG = this.defaultOrganization;
      }
      this.client = new McpHttpClient({
        url: this.mcpUrl,
        authToken: this.token,
        headers,
        redact: [this.token],
        cacheToolsList: true,
        requestTimeoutMs: this.requestTimeoutMs,
        fetch: this.fetchImpl,
        clientInfo: {
          name: "reponight",
          version: "0.1.0"
        }
      });
    }
    return this.client;
  }

  private mapError(error: unknown, action: string): SonarQubeIntegrationError {
    if (error instanceof SonarQubeIntegrationError) {
      return error;
    }
    const safe = redactErrorMessage(error, this.token ? [this.token] : []);
    const lower = safe.toLowerCase();
    const statusCode = lower.includes("401") || lower.includes("unauthorized")
      ? 401
      : lower.includes("403") || lower.includes("forbidden")
        ? 403
        : 502;
    return new SonarQubeIntegrationError(`SonarQube ${action} failed: ${safe}`, statusCode);
  }

  async listReadOnlyTools(): Promise<McpTool[]> {
    const client = this.getClient();
    try {
      const tools = await client.listTools();
      return tools.filter((tool) => isReadOnlySonarTool(tool.name));
    } catch (error) {
      throw this.mapError(error, "MCP tool discovery");
    }
  }

  async checkConnection(): Promise<SonarQubeConnectionStatus> {
    const analysisCapability = this.freeTier ? "main_only_ci_secret" : "branch_and_main";

    if (!this.isConfigured()) {
      return {
        configured: false,
        connected: false,
        hostUrl: this.hostUrl,
        mcpUrl: this.mcpUrl,
        organization: this.defaultOrganization,
        mcpToolsCount: 0,
        readOnlyTools: [],
        accessMode: "unconfigured",
        tokenConfigured: false,
        publicReadOnlyEnabled: false,
        authenticatedAccess: "missing",
        publicReadAccess: "unavailable",
        projectAccessibility: this.defaultProjectKey ? "not_checked" : "unconfigured",
        analysisCapability,
        qualityGateStatus: "NOT_CONFIGURED",
        error: "SONARQUBE_TOKEN is not configured on the backend."
      };
    }

    if (this.publicReadOnly && !this.token) {
      if (!this.defaultProjectKey) {
        return {
          configured: true,
          connected: false,
          hostUrl: this.hostUrl,
          mcpUrl: this.mcpUrl,
          organization: this.defaultOrganization,
          mcpToolsCount: 0,
          readOnlyTools: [],
          accessMode: "public_read_only",
          tokenConfigured: false,
          publicReadOnlyEnabled: true,
          authenticatedAccess: "missing",
          publicReadAccess: "available",
          projectAccessibility: "unconfigured",
          analysisCapability,
          qualityGateStatus: "NOT_CONFIGURED",
          error: "SONARQUBE_PROJECT_KEY is required for public read-only SonarQube mode."
        };
      }
      try {
        const params = new URLSearchParams({ projectKey: this.defaultProjectKey });
        const response = await (this.fetchImpl ?? fetch)(
          `${this.hostUrl.replace(/\/$/, "")}/api/qualitygates/project_status?${params}`,
          { headers: { Accept: "application/json" } }
        );
        if (!response.ok) {
          return {
            configured: true,
            connected: false,
            hostUrl: this.hostUrl,
            mcpUrl: this.mcpUrl,
            organization: this.defaultOrganization,
            mcpToolsCount: 0,
            readOnlyTools: [],
            accessMode: "public_read_only",
            tokenConfigured: false,
            publicReadOnlyEnabled: true,
            authenticatedAccess: "missing",
            publicReadAccess: "unavailable",
            projectAccessibility: "inaccessible",
            analysisCapability,
            error: `SonarQube public REST API returned HTTP ${response.status}.`
          };
        }
        let qualityGateStatus: QualityGateStatus = "NONE";
        try {
          const payload = (await response.json()) as unknown;
          qualityGateStatus = normalizeSonarQualityGate(payload).status;
        } catch {
          qualityGateStatus = "NONE";
        }
        return {
          configured: true,
          connected: true,
          hostUrl: this.hostUrl,
          mcpUrl: this.mcpUrl,
          organization: this.defaultOrganization,
          mcpToolsCount: 0,
          readOnlyTools: ["rest:issues-search", "rest:quality-gate"],
          accessMode: "public_read_only",
          tokenConfigured: false,
          publicReadOnlyEnabled: true,
          authenticatedAccess: "missing",
          publicReadAccess: "available",
          projectAccessibility: "accessible",
          analysisCapability,
          qualityGateStatus
        };
      } catch (error) {
        return {
          configured: true,
          connected: false,
          hostUrl: this.hostUrl,
          mcpUrl: this.mcpUrl,
          organization: this.defaultOrganization,
          mcpToolsCount: 0,
          readOnlyTools: [],
          accessMode: "public_read_only",
          tokenConfigured: false,
          publicReadOnlyEnabled: true,
          authenticatedAccess: "missing",
          publicReadAccess: "unavailable",
          projectAccessibility: "not_checked",
          analysisCapability,
          error: redactErrorMessage(error, this.token ? [this.token] : [])
        };
      }
    }

    try {
      const tools = await this.listReadOnlyTools();
      let projectAccessibility: SonarQubeConnectionStatus["projectAccessibility"] =
        this.defaultProjectKey ? "not_checked" : "unconfigured";
      let qualityGateStatus: QualityGateStatus | undefined;

      if (this.defaultProjectKey) {
        try {
          const params = new URLSearchParams({ projectKey: this.defaultProjectKey });
          const gateResponse = await (this.fetchImpl ?? fetch)(
            `${this.hostUrl.replace(/\/$/, "")}/api/qualitygates/project_status?${params}`,
            {
              headers: {
                Accept: "application/json",
                Authorization: `Basic ${Buffer.from(`${this.token}:`).toString("base64")}`
              }
            }
          );
          if (gateResponse.ok) {
            const payload = (await gateResponse.json()) as {
              projectStatus?: { status?: string };
            };
            if (payload && typeof payload === "object" && payload.projectStatus) {
              projectAccessibility = "accessible";
              qualityGateStatus = normalizeSonarQualityGate(payload).status;
            }
          } else if (gateResponse.status === 403 || gateResponse.status === 404) {
            projectAccessibility = "inaccessible";
          }
        } catch {
          projectAccessibility = "not_checked";
        }
      }

      return {
        configured: true,
        connected: true,
        hostUrl: this.hostUrl,
        mcpUrl: this.mcpUrl,
        organization: this.defaultOrganization,
        mcpToolsCount: tools.length,
        readOnlyTools: tools.map((t) => t.name),
        accessMode: "authenticated",
        tokenConfigured: true,
        publicReadOnlyEnabled: this.publicReadOnly,
        authenticatedAccess: "verified",
        publicReadAccess: this.publicReadOnly ? "available" : "unavailable",
        projectAccessibility,
        analysisCapability,
        ...(qualityGateStatus ? { qualityGateStatus } : {})
      };
    } catch (error) {
      const mapped = this.mapError(error, "connection check");
      const isAuthFailure =
        mapped.statusCode === 401 ||
        mapped.statusCode === 403 ||
        /unauthorized|forbidden|invalid token|401|403/i.test(mapped.message);
      return {
        configured: true,
        connected: false,
        hostUrl: this.hostUrl,
        mcpUrl: this.mcpUrl,
        organization: this.defaultOrganization,
        mcpToolsCount: 0,
        readOnlyTools: [],
        accessMode: "authenticated",
        tokenConfigured: true,
        publicReadOnlyEnabled: this.publicReadOnly,
        authenticatedAccess: isAuthFailure ? "invalid" : "not_checked",
        publicReadAccess: this.publicReadOnly ? "available" : "unavailable",
        projectAccessibility: this.defaultProjectKey ? "not_checked" : "unconfigured",
        analysisCapability,
        error: mapped.message
      };
    }
  }

  async discoverProjects(
    options: { organization?: string; query?: string; page?: number; pageSize?: number } = {}
  ): Promise<PaginatedResult<SonarQubeProjectSummary>> {
    const client = this.getClient();
    const org = (options.organization ?? this.defaultOrganization).trim();
    const page = Math.max(1, options.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, options.pageSize ?? 50));

    try {
      const tools = await this.listReadOnlyTools();
      const projectTool = tools.find((t) => t.name === "search_my_sonarqube_projects");
      if (!projectTool) {
        throw new SonarQubeIntegrationError(
          "SonarQube MCP server did not expose a read-only project discovery tool.",
          502
        );
      }

      const args: JsonObject = {
        pageIndex: page,
        pageSize
      };
      if (org) {
        args.organization = org;
      }
      if (options.query?.trim()) {
        args.q = options.query.trim();
      }

      const result = await client.callTool(projectTool.name, args);
      if (result.isError) {
        throw new SonarQubeIntegrationError(
          `SonarQube MCP ${projectTool.name} returned an error.`,
          502
        );
      }
      return normalizeSonarProjects(extractTextOrJson(result), org, { page, pageSize });
    } catch (error) {
      throw this.mapError(error, "project discovery");
    }
  }

  async fetchFindings(options: {
    projectKey: string;
    organization?: string;
    branch?: string;
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedResult<SonarQubeFinding>> {
    const org = (options.organization ?? this.defaultOrganization).trim();
    const page = Math.max(1, options.page ?? 1);
    const pageSize = Math.min(500, Math.max(1, options.pageSize ?? 50));

    if (this.publicReadOnly && !this.token) {
      const restResult = await this.fetchFindingsRest(options);
      if (restResult) {
        return restResult;
      }
      throw new SonarQubeIntegrationError(
        `SonarQube public REST API request for ${options.projectKey} failed.`,
        502
      );
    }

    const client = this.getClient();

    try {
      const tools = await this.listReadOnlyTools();
      const searchTool = tools.find(
        (t) =>
          t.name === "search_sonar_issues" ||
          t.name === "search_issues" ||
          t.name === "search_sonar_issues_in_projects"
      );
      if (!searchTool) {
        throw new SonarQubeIntegrationError(
          "SonarQube MCP server did not expose a read-only issue-search tool.",
          502
        );
      }

      const args: JsonObject = {
        projects: [options.projectKey]
      };
      if (searchTool.name === "search_issues") {
        args.componentKeys = [options.projectKey];
      }
      if (org) {
        args.organization = org;
      }
      if (options.branch?.trim()) {
        args.branch = options.branch.trim();
      }
      if (page > 1) {
        args.p = page;
        args.ps = pageSize;
      }

      const result = await client.callTool(searchTool.name, args);
      if (result.isError) {
        throw new SonarQubeIntegrationError(
          `SonarQube MCP ${searchTool.name} returned an error.`,
          502
        );
      }
      return normalizeSonarFindings(extractTextOrJson(result), { page, pageSize });
    } catch (error) {
      // MCP tool calls may fail due to server-side MCP issues. Fall back to the
      // SonarCloud REST API which uses the same authentication token.
      const restResult = await this.fetchFindingsRest(options);
      if (restResult) {
        return restResult;
      }
      throw this.mapError(error, `fetching findings for ${options.projectKey}`);
    }
  }

  /**
   * REST API fallback for fetching SonarQube findings when the MCP tool call fails.
   * Uses the same authentication token as the MCP client.
   */
  private async fetchFindingsRest(options: {
    projectKey: string;
    organization?: string;
    branch?: string;
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedResult<SonarQubeFinding> | null> {
    const org = (options.organization ?? this.defaultOrganization).trim();
    const page = Math.max(1, options.page ?? 1);
    const pageSize = Math.min(500, Math.max(1, options.pageSize ?? 50));

    const params = new URLSearchParams({
      componentKeys: options.projectKey,
      issueStatuses: "OPEN",
      ps: String(pageSize),
      p: String(page)
    });
    if (org) {
      params.set("organization", org);
    }
    if (options.branch?.trim()) {
      params.set("branch", options.branch.trim());
    }

    const url = `${this.hostUrl.replace(/\/$/, "")}/api/issues/search?${params}`;
    const token = this.token;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (token) {
      headers.Authorization = `Basic ${Buffer.from(`${token}:`).toString("base64")}`;
    }

    const response = await (this.fetchImpl ?? fetch)(url, { headers });

    if (!response.ok) {
      return null;
    }

    const body = await response.json();
    return normalizeSonarFindings(body, { page, pageSize });
  }

  private async fetchQualityGateRest(options: {
    projectKey: string;
    organization?: string;
    branch?: string;
  }): Promise<SonarQubeQualityGateResult | null> {
    const params = new URLSearchParams({ projectKey: options.projectKey });
    if (options.branch?.trim()) {
      params.set("branch", options.branch.trim());
    }
    const url = `${this.hostUrl.replace(/\/$/, "")}/api/qualitygates/project_status?${params}`;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (this.token) {
      headers.Authorization = `Basic ${Buffer.from(`${this.token}:`).toString("base64")}`;
    }
    const response = await (this.fetchImpl ?? fetch)(url, { headers });
    if (!response.ok) {
      return null;
    }
    return normalizeSonarQualityGate(await response.json());
  }

  async getQualityGateStatus(options: {
    projectKey: string;
    organization?: string;
    branch?: string;
  }): Promise<SonarQubeQualityGateResult> {
    if (!this.isConfigured()) {
      return {
        status: "NOT_CONFIGURED",
        conditions: [],
        rawSummary: "SONARQUBE_TOKEN is not configured on the backend."
      };
    }

    if (this.publicReadOnly && !this.token) {
      try {
        const rest = await this.fetchQualityGateRest(options);
        if (rest) {
          return rest;
        }
      } catch (error) {
        const safe = redactErrorMessage(error, []);
        return {
          status: "NONE",
          conditions: [],
          rawSummary: `SonarQube public REST quality gate request failed: ${safe}`
        };
      }
      return {
        status: "NONE",
        conditions: [],
        rawSummary: "SonarQube public REST quality gate request failed."
      };
    }

    const client = this.getClient();
    const org = (options.organization ?? this.defaultOrganization).trim();

    try {
      const tools = await this.listReadOnlyTools();
      const gateTool = tools.find((t) => t.name === "get_project_quality_gate_status");
      if (!gateTool) {
        const rest = await this.fetchQualityGateRest(options).catch(() => null);
        if (rest) {
          return rest;
        }
        return {
          status: "NONE",
          conditions: [],
          rawSummary: "Quality gate tool not exposed by SonarQube MCP server."
        };
      }

      const args: JsonObject = {
        projectKey: options.projectKey
      };
      if (org) {
        args.organization = org;
      }
      if (options.branch?.trim()) {
        args.branch = options.branch.trim();
      }

      const result = await client.callTool(gateTool.name, args);
      if (result.isError) {
        const rest = await this.fetchQualityGateRest(options).catch(() => null);
        if (rest) {
          return rest;
        }
        return {
          status: "NONE",
          conditions: [],
          rawSummary: `SonarQube MCP ${gateTool.name} returned an error.`
        };
      }
      return normalizeSonarQualityGate(extractTextOrJson(result));
    } catch (error) {
      const rest = await this.fetchQualityGateRest(options).catch(() => null);
      if (rest) {
        return rest;
      }
      throw this.mapError(error, `fetching quality gate for ${options.projectKey}`);
    }
  }

  async close(): Promise<void> {
    if (this.client) {
      await this.client.close();
      this.client = null;
    }
  }
}
