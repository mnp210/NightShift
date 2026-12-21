import type {
  GitHubConnectionStatus,
  GitHubIssueSummary,
  GitHubRepositorySummary,
  PaginatedResult,
  SonarQubeConnectionStatus,
  SonarQubeFinding,
  SonarQubeProjectSummary,
  SonarQubeQualityGateResult
} from "@reponight/shared";

/**
 * Multi-repository GitHub integration contract consumed by API handlers
 * and future Phase 3 Omega workflows.
 */
export interface GitHubIntegrationPort {
  isConfigured(): boolean;
  checkConnection(): Promise<GitHubConnectionStatus>;
  discoverRepositories(options?: {
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedResult<GitHubRepositorySummary>>;
  getRepository(owner: string, repo: string): Promise<GitHubRepositorySummary>;
  listOpenIssues(
    owner: string,
    repo: string,
    options?: { page?: number; pageSize?: number }
  ): Promise<PaginatedResult<GitHubIssueSummary>>;
}

/**
 * Multi-project read-only SonarQube Cloud integration contract consumed by
 * API handlers and future Phase 3 Omega workflows.
 */
export interface SonarQubeIntegrationPort {
  isConfigured(): boolean;
  checkConnection(): Promise<SonarQubeConnectionStatus>;
  discoverProjects(options?: {
    organization?: string;
    query?: string;
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedResult<SonarQubeProjectSummary>>;
  fetchFindings(options: {
    projectKey: string;
    organization?: string;
    branch?: string;
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedResult<SonarQubeFinding>>;
  getQualityGateStatus(options: {
    projectKey: string;
    organization?: string;
    branch?: string;
  }): Promise<SonarQubeQualityGateResult>;
  close(): Promise<void>;
}

export interface IntegrationRegistry {
  github: GitHubIntegrationPort;
  sonarqube: SonarQubeIntegrationPort;
}
