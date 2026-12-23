export type NavSection =
  | "dashboard"
  | "repositories"
  | "control-center"
  | "morning-report"
  | "settings";

export type AgentRole =
  | "scout"
  | "analyst"
  | "coding"
  | "testing"
  | "quality"
  | "reporter"
  | "orchestrator";

export type AgentStageStatus =
  | "idle"
  | "pending"
  | "running"
  | "succeeded"
  | "failed"
  | "skipped"
  | "stopped";

export type MaintenanceTaskKind =
  | "bug"
  | "code_smell"
  | "vulnerability"
  | "test_gap"
  | "github_issue";

export type QualityGateStatus = "OK" | "WARN" | "ERROR" | "NONE" | "NOT_CONFIGURED";

export type NightShiftStatus =
  | "idle"
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "stopped"
  | "timed_out"
  | "recovering";

export type AiProviderMode = "ollama" | "cloud";

export type ProviderConnectionState =
  | "connected"
  | "disconnected"
  | "invalid_api_key"
  | "model_unavailable"
  | "unsupported_format"
  | "connection_error";

export interface CloudProviderPreset {
  id: string;
  label: string;
  baseUrl: string;
  envVar: string;
  tirionProfile?: string;
}

export interface ProviderTestResult {
  mode: AiProviderMode;
  state: ProviderConnectionState;
  providerName: string;
  baseUrl: string;
  model: string;
  availableModels?: string[];
  message: string;
  checkedAt: string;
}

export interface RuntimeSettingsResponse {
  runDurationMinutes: number;
  minDurationMinutes: number;
  maxDurationMinutes: number;
  defaultDurationMinutes: number;
  aiProviderMode: AiProviderMode;
  ollamaBaseUrl: string;
  ollamaModel: string;
  cloudProviderPreset: string;
  cloudProviderName: string;
  cloudBaseUrl: string;
  cloudModelId: string;
  cloudApiKeyConfigured: boolean;
  cloudApiKeySource: "session_memory" | "env" | "none";
  cloudCredentialStorage: "session_memory";
  effectiveProvider: string;
  effectiveModel: string;
  presets: CloudProviderPreset[];
  lastTestResult: ProviderTestResult | null;
}

export interface OllamaModelsResult {
  available: boolean;
  baseUrl: string;
  models: string[];
  details: string;
}

export interface AgentDescriptor {
  role: AgentRole;
  name: string;
  order: number;
  summary: string;
  workerBacking: string;
}

export interface RepositoryConnection {
  id: string;
  owner: string;
  name: string;
  fullName: string;
  defaultBranch: string;
  htmlUrl: string;
  connectedAt: string;
  sonarQube: {
    projectKey: string;
    organization: string;
    hostUrl: string;
    qualityGateStatus: QualityGateStatus;
    lastAnalyzedAt?: string;
  } | null;
  openIssuesCount: number;
  sonarFindingsCount: number;
}

export interface AgentActivityEvent {
  id: string;
  runId: string;
  timestamp: string;
  agent: AgentRole;
  status: AgentStageStatus;
  message: string;
}

export interface CheckpointSummary {
  workflowRunId: string;
  phase: string;
  superstep: number;
  completedNodeIds: string[];
  nextNodeIds: string[];
  savedAt: string;
}

export interface NightShiftRun {
  id: string;
  repositoryId: string;
  repositoryFullName: string;
  branchName: string;
  status: NightShiftStatus;
  startedAt: string;
  finishedAt?: string;
  deadlineAt?: string;
  issuesDiscovered: number;
  fixesProposed: number;
  testsPassed: number;
  testsFailed: number;
  pendingPullRequests: number;
  qualityGateStatus: QualityGateStatus;
  checkpoint?: CheckpointSummary;
  activities: AgentActivityEvent[];
  reportId?: string;
  errorMessage?: string;
}

export interface MorningReport {
  id: string;
  runId: string;
  repositoryFullName: string;
  generatedAt: string;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  repositoriesInspected?: string[];
  issuesDiscoveredCount?: number;
  issuesSelectedCount?: number;
  issuesDeferredCount?: number;
  issuesSkippedByPolicyCount?: number;
  issuesAccepted?: number;
  issuesRejected?: number;
  changesAttempted?: number;
  sonarQubeGateBranch?: string;
  sonarQubeGateBranchScoped?: boolean;
  tirionAttempts?: Array<{
    attempt: number;
    ok: boolean;
    outcome: string;
    sessionId: string | null;
    exitCode: number | null;
    timedOut: boolean;
  }>;
  failedOperations?: Array<{ stage: string; reason: string }>;
  recoveredOperations?: Array<{ stage: string; reason: string }>;
  recommendations?: string[];
  restarts?: number;
  logsPath?: string;
  tasksInvestigated: Array<{
    id: string;
    source: "github" | "sonarqube";
    title: string;
    risk: "low" | "medium" | "high";
    outcome: "fixed" | "failed" | "skipped" | "needs_human";
    reason?: string;
    filesModified: string[];
  }>;
  issuesFixedCount: number;
  filesModified: string[];
  testsExecuted: Array<{
    command: string;
    passed: number;
    failed: number;
    exitCode: number;
    durationMs: number;
  }>;
  sonarQubeGateStatus: QualityGateStatus;
  pullRequestsCreated: Array<{
    number: number;
    title: string;
    branch: string;
    baseBranch: string;
    url: string;
    state: "open" | "draft";
    merged: false;
  }>;
  failedTasks: Array<{ taskId: string; title: string; reason: string }>;
  humanInterventionRequired: Array<{ taskId: string; title: string; reason: string }>;
}

export interface ToolProbeStatus {
  name: string;
  available: boolean;
  version?: string;
  details: string;
}

export type SonarQubeAuthMode = "authenticated" | "public_read_only" | "unconfigured";

export type SonarQubeAuthCheckState = "verified" | "invalid" | "missing" | "not_checked";

export type SonarQubeProjectAccessState =
  | "accessible"
  | "inaccessible"
  | "unconfigured"
  | "not_checked";

export type SonarQubeAnalysisCapability =
  | "branch_and_main"
  | "main_only_ci_secret"
  | "unavailable";

export interface SonarQubeCapabilityStatus {
  tokenConfigured: boolean;
  publicReadOnlyEnabled: boolean;
  projectKeyConfigured: boolean;
  accessMode: SonarQubeAuthMode;
  authenticatedAccess: SonarQubeAuthCheckState;
  publicReadAccess: "available" | "unavailable";
  projectAccessibility: SonarQubeProjectAccessState;
  analysisCapability: SonarQubeAnalysisCapability;
  ciTokenSource: "github_actions_secret:SONAR_TOKEN";
  freeTierMainOnly: boolean;
  qualityGateStatus?: QualityGateStatus;
}

export interface EnvironmentHealthStatus {
  service: "reponight-api";
  status: "ok" | "degraded";
  version: string;
  nodeVersion: string;
  timestamp: string;
  uptimeSeconds: number;
  omega: {
    coreLoaded: boolean;
    sdkLoaded: boolean;
    memoryLoaded: boolean;
  };
  tools: {
    git: ToolProbeStatus;
    tirion: ToolProbeStatus;
  };
  credentials: {
    githubConfigured: boolean;
    sonarQubeConfigured: boolean;
    sonarQubeTokenConfigured?: boolean;
    sonarQubePublicReadOnly?: boolean;
    sonarQubeHostUrl: string;
    sonarQubeStatus?: SonarQubeCapabilityStatus;
    llmProviderConfigured: boolean;
    llmProvider: string;
  };
  safetyPolicy: {
    autoMergeDisabled: true;
    directDefaultBranchModificationForbidden: true;
    isolatedBranchesRequired: true;
    humanReviewRequired: true;
  };
}

export interface DashboardSnapshot {
  repositories: RepositoryConnection[];
  latestRun: NightShiftRun | null;
  recentRuns: NightShiftRun[];
  latestReport: MorningReport | null;
  totals: {
    connectedRepositories: number;
    issuesDiscovered: number;
    fixesProposed: number;
    testsPassed: number;
    testsFailed: number;
    pendingPullRequests: number;
  };
}

export interface GitHubIssueSummary {
  id: number;
  number: number;
  title: string;
  state: "open" | "closed";
  labels: string[];
  htmlUrl: string;
  createdAt: string;
}

export interface SonarQubeFinding {
  key: string;
  rule: string;
  severity: "INFO" | "MINOR" | "MAJOR" | "CRITICAL" | "BLOCKER";
  type: "BUG" | "VULNERABILITY" | "CODE_SMELL" | "SECURITY_HOTSPOT";
  message: string;
  component: string;
  line?: number;
}

export interface GitHubRateLimitInfo {
  limit: number;
  remaining: number;
  resetAt: string;
}

export interface GitHubConnectionStatus {
  configured: boolean;
  connected: boolean;
  login?: string;
  rateLimit?: GitHubRateLimitInfo;
  error?: string;
}

export interface GitHubRepositorySummary {
  id: number;
  owner: string;
  name: string;
  fullName: string;
  defaultBranch: string;
  htmlUrl: string;
  description: string | null;
  private: boolean;
  archived: boolean;
  openIssuesCount: number;
  updatedAt: string;
}

export interface SonarQubeQualityGateCondition {
  metric: string;
  status: string;
  actualValue?: string;
  errorThreshold?: string;
}

export interface SonarQubeQualityGateResult {
  status: QualityGateStatus;
  conditions: SonarQubeQualityGateCondition[];
  rawSummary: string;
}

export interface SonarQubeProjectSummary {
  key: string;
  name: string;
  organization: string;
  qualifier?: string;
  visibility?: string;
  lastAnalysisDate?: string;
}

export interface SonarQubeConnectionStatus {
  configured: boolean;
  connected: boolean;
  hostUrl: string;
  mcpUrl: string;
  organization: string;
  mcpToolsCount: number;
  readOnlyTools: string[];
  error?: string;
  accessMode?: SonarQubeAuthMode;
  tokenConfigured?: boolean;
  publicReadOnlyEnabled?: boolean;
  authenticatedAccess?: SonarQubeAuthCheckState;
  publicReadAccess?: "available" | "unavailable";
  projectAccessibility?: SonarQubeProjectAccessState;
  analysisCapability?: SonarQubeAnalysisCapability;
  qualityGateStatus?: QualityGateStatus;
}

export interface IntegrationsStatusPayload {
  github: GitHubConnectionStatus;
  sonarqube: SonarQubeConnectionStatus;
}

export interface PaginatedResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  total?: number;
  hasMore: boolean;
}

export interface RepositoryDetailsPayload {
  repository: RepositoryConnection;
  issues: PaginatedResult<GitHubIssueSummary>;
  sonarFindings: PaginatedResult<SonarQubeFinding> | null;
  qualityGate: SonarQubeQualityGateResult | null;
  errors: {
    github?: string;
    sonarqube?: string;
  };
}

export interface NightShiftsResponse {
  runs: NightShiftRun[];
  agents: AgentDescriptor[];
  safetyPolicy: Record<string, boolean>;
}
