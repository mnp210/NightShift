import type {
  DashboardSnapshot,
  EnvironmentHealthStatus,
  GitHubRepositorySummary,
  IntegrationsStatusPayload,
  MorningReport,
  NightShiftsResponse,
  OllamaModelsResult,
  PaginatedResult,
  ProviderTestResult,
  RepositoryConnection,
  RepositoryDetailsPayload,
  RuntimeSettingsResponse,
  SonarQubeProjectSummary
} from "./types.js";

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        "Content-Type": "application/json"
      },
      ...init
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "network error";
    throw new Error(`Backend API unreachable (${detail}). Ensure the server is running on port 4000.`);
  }

  const rawText = await response.text();
  let parsed: (T & { error?: string }) | null = null;
  if (rawText.trim().length > 0) {
    try {
      parsed = JSON.parse(rawText) as T & { error?: string };
    } catch {
      if (!response.ok) {
        throw new Error(
          `Backend API returned non-JSON error (HTTP ${response.status}). Check that the API server is running.`
        );
      }
      throw new Error(`Backend API returned invalid JSON for ${url} (HTTP ${response.status}).`);
    }
  }

  if (!response.ok) {
    const fallback =
      response.status === 502 || response.status === 503 || response.status === 504
        ? `Backend API unavailable (HTTP ${response.status}). Start the server with npm run dev:api.`
        : `Request failed with HTTP ${response.status}`;
    throw new Error(parsed?.error ?? fallback);
  }

  if (parsed === null) {
    throw new Error(`Backend API returned an empty response for ${url} (HTTP ${response.status}).`);
  }

  return parsed;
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
  getReports: () => fetchJson<{ reports: MorningReport[] }>("/api/reports"),
  getSettings: () => fetchJson<RuntimeSettingsResponse>("/api/settings"),
  saveSettings: (payload: {
    runDurationMinutes?: number;
    aiProviderMode?: "ollama" | "cloud";
    ollamaBaseUrl?: string;
    ollamaModel?: string;
    cloudProviderPreset?: string;
    cloudProviderName?: string;
    cloudBaseUrl?: string;
    cloudModelId?: string;
    cloudApiKey?: string;
  }) =>
    fetchJson<RuntimeSettingsResponse>("/api/settings", {
      method: "PUT",
      body: JSON.stringify(payload)
    }),
  clearCloudApiKey: () =>
    fetchJson<RuntimeSettingsResponse>("/api/settings/cloud-key", {
      method: "DELETE"
    }),
  listOllamaModels: (baseUrl?: string) =>
    fetchJson<OllamaModelsResult>(
      `/api/settings/ollama/models${buildQueryString({ baseUrl })}`
    ),
  testProviderConnection: (payload: {
    mode: "ollama" | "cloud";
    ollamaBaseUrl?: string;
    ollamaModel?: string;
    cloudProviderPreset?: string;
    cloudProviderName?: string;
    cloudBaseUrl?: string;
    cloudModelId?: string;
    cloudApiKey?: string;
  }) =>
    fetchJson<ProviderTestResult>("/api/settings/test-provider", {
      method: "POST",
      body: JSON.stringify(payload)
    })
};
