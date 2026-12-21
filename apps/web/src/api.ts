import type {
  DashboardSnapshot,
  EnvironmentHealthStatus,
  GitHubRepositorySummary,
  IntegrationsStatusPayload,
  MorningReport,
  NightShiftsResponse,
  PaginatedResult,
  RepositoryConnection,
  RepositoryDetailsPayload,
  SonarQubeProjectSummary
} from "./types.js";

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    headers: {
      "Content-Type": "application/json"
    },
    ...init
  });
  const body = (await response.json()) as T & { error?: string };
  if (!response.ok) {
    throw new Error(body.error ?? `Request failed with status ${response.status}`);
  }
  return body;
}

export function buildQueryString(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && String(value).trim() !== "") {
      search.set(key, String(value));
    }
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : "";
}

export const apiClient = {
  getHealth: () => fetchJson<EnvironmentHealthStatus>("/api/health"),
  getDashboard: () => fetchJson<DashboardSnapshot>("/api/dashboard"),
  getIntegrationsStatus: () => fetchJson<IntegrationsStatusPayload>("/api/integrations/status"),
  discoverGitHubRepositories: (page = 1, pageSize = 20) =>
    fetchJson<PaginatedResult<GitHubRepositorySummary>>(
      `/api/integrations/github/repositories${buildQueryString({ page, pageSize })}`
    ),
  discoverSonarProjects: (options: { org?: string; q?: string; page?: number; pageSize?: number } = {}) =>
    fetchJson<PaginatedResult<SonarQubeProjectSummary>>(
      `/api/integrations/sonarqube/projects${buildQueryString({
        org: options.org,
        q: options.q,
        page: options.page ?? 1,
        pageSize: options.pageSize ?? 20
      })}`
    ),
  getRepositories: () => fetchJson<{ repositories: RepositoryConnection[] }>("/api/repositories"),
  connectRepository: (payload: {
    fullName: string;
    sonarProjectKey?: string;
    sonarOrganization?: string;
  }) =>
    fetchJson<RepositoryConnection>("/api/repositories", {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  getRepositoryDetails: (
    id: string,
    options: { page?: number; sonarPage?: number; branch?: string } = {}
  ) =>
    fetchJson<RepositoryDetailsPayload>(
      `/api/repositories/${encodeURIComponent(id)}${buildQueryString({
        page: options.page ?? 1,
        sonarPage: options.sonarPage ?? 1,
        branch: options.branch
      })}`
    ),
  updateRepositorySonarQube: (
    id: string,
    payload: { projectKey: string | null; organization?: string }
  ) =>
    fetchJson<RepositoryConnection>(
      `/api/repositories/${encodeURIComponent(id)}/sonarqube`,
      {
        method: "PATCH",
        body: JSON.stringify(payload)
      }
    ),
  removeRepository: (id: string) =>
    fetchJson<{ removed: boolean }>(`/api/repositories/${encodeURIComponent(id)}`, {
      method: "DELETE"
    }),
  getNightShifts: () => fetchJson<NightShiftsResponse>("/api/night-shifts"),
  startNightShift: (payload: {
    repositoryId: string;
    taskTypes: string[];
    maxFixes: number;
    maxDurationMinutes: number;
  }) =>
    fetchJson<{ runId: string }>("/api/night-shifts/start", {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  stopNightShift: (runId: string) =>
    fetchJson<{ stopped: boolean }>(`/api/night-shifts/${encodeURIComponent(runId)}/stop`, {
      method: "POST"
    }),
  getReports: () => fetchJson<{ reports: MorningReport[] }>("/api/reports")
};
