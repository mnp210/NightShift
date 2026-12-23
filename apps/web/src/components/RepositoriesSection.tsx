import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ExternalLink,
  FolderGit2,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2
} from "lucide-react";
import { apiClient } from "../api";
import type {
  EnvironmentHealthStatus,
  GitHubRepositorySummary,
  IntegrationsStatusPayload,
  RepositoryConnection,
  RepositoryDetailsPayload,
  SonarQubeProjectSummary
} from "../types";
import { StatusBadge } from "./StatusBadge";

interface RepositoriesSectionProps {
  repositories: RepositoryConnection[];
  health: EnvironmentHealthStatus | null;
  apiError: string | null;
  onRefresh: () => Promise<void>;
  onOpenReport?: (reportId: string | undefined) => void;
}

export function RepositoriesSection({
  repositories,
  health,
  apiError,
  onRefresh
}: RepositoriesSectionProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "linked" | "unlinked">("all");
  const [showAddForm, setShowAddForm] = useState(repositories.length === 0);

  const [fullName, setFullName] = useState("");
  const [sonarProjectKey, setSonarProjectKey] = useState("");
  const [sonarOrganization, setSonarOrganization] = useState("");
  const [feedback, setFeedback] = useState<{ kind: "error" | "success"; text: string } | null>(
    null
  );
  const [submitting, setSubmitting] = useState(false);

  const [integrationStatus, setIntegrationStatus] = useState<IntegrationsStatusPayload | null>(
    null
  );
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [discoveredRepos, setDiscoveredRepos] = useState<GitHubRepositorySummary[]>([]);
  const [discoveredReposError, setDiscoveredReposError] = useState<string | null>(null);
  const [discoveringRepos, setDiscoveringRepos] = useState(false);

  const [discoveredProjects, setDiscoveredProjects] = useState<SonarQubeProjectSummary[]>([]);
  const [discoveredProjectsError, setDiscoveredProjectsError] = useState<string | null>(null);
  const [discoveringProjects, setDiscoveringProjects] = useState(false);

  const [selectedRepoId, setSelectedRepoId] = useState<string | null>(repositories[0]?.id ?? null);
  const [details, setDetails] = useState<RepositoryDetailsPayload | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [editSonarKey, setEditSonarKey] = useState("");
  const [editSonarOrg, setEditSonarOrg] = useState("");
  const [savingSonar, setSavingSonar] = useState(false);

  const loadIntegrationStatus = useCallback(async () => {
    setStatusLoading(true);
    setStatusError(null);
    try {
      const payload = await apiClient.getIntegrationsStatus();
      setIntegrationStatus(payload);
    } catch (error) {
      setStatusError(
        error instanceof Error ? error.message : "Failed to verify integration status."
      );
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadIntegrationStatus();
  }, [loadIntegrationStatus]);

  const filteredRepositories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return repositories.filter((repo) => {
      if (filterMode === "linked" && !repo.sonarQube?.projectKey) return false;
      if (filterMode === "unlinked" && repo.sonarQube?.projectKey) return false;
      if (!q) return true;
      return (
        repo.fullName.toLowerCase().includes(q) ||
        repo.owner.toLowerCase().includes(q) ||
        (repo.sonarQube?.projectKey ?? "").toLowerCase().includes(q)
      );
    });
  }, [repositories, searchQuery, filterMode]);

  async function handleDiscoverRepos() {
    setDiscoveringRepos(true);
    setDiscoveredReposError(null);
    try {
      const result = await apiClient.discoverGitHubRepositories(1, 20);
      setDiscoveredRepos(result.items);
    } catch (error) {
      setDiscoveredRepos([]);
      setDiscoveredReposError(
        error instanceof Error ? error.message : "Failed to discover GitHub repositories."
      );
    } finally {
      setDiscoveringRepos(false);
    }
  }

  async function handleDiscoverProjects() {
    setDiscoveringProjects(true);
    setDiscoveredProjectsError(null);
    try {
      const result = await apiClient.discoverSonarProjects({
        org: sonarOrganization.trim() || undefined,
        page: 1,
        pageSize: 20
      });
      setDiscoveredProjects(result.items);
    } catch (error) {
      setDiscoveredProjects([]);
      setDiscoveredProjectsError(
        error instanceof Error ? error.message : "Failed to discover SonarQube projects."
      );
    } finally {
      setDiscoveringProjects(false);
    }
  }

  async function handleConnect(event: FormEvent) {
    event.preventDefault();
    if (!fullName.trim()) {
      setFeedback({ kind: "error", text: "Enter a GitHub repository in owner/repo format." });
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      const connected = await apiClient.connectRepository({
        fullName: fullName.trim(),
        sonarProjectKey: sonarProjectKey.trim() || undefined,
        sonarOrganization: sonarOrganization.trim() || undefined
      });
      setFullName("");
      setSonarProjectKey("");
      setFeedback({
        kind: "success",
        text: `Connected ${connected.fullName} (default branch: ${connected.defaultBranch}).`
      });
      await onRefresh();
    } catch (error) {
      setFeedback({
        kind: "error",
        text: error instanceof Error ? error.message : "Failed to connect repository."
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleInspect(repo: RepositoryConnection) {
    setSelectedRepoId(repo.id);
    setDetailsLoading(true);
    setDetailsError(null);
    setEditSonarKey(repo.sonarQube?.projectKey ?? "");
    setEditSonarOrg(repo.sonarQube?.organization ?? "");
    try {
      const payload = await apiClient.getRepositoryDetails(repo.id);
      setDetails(payload);
    } catch (error) {
      setDetails(null);
      setDetailsError(
        error instanceof Error ? error.message : "Failed to load repository details."
      );
    } finally {
      setDetailsLoading(false);
    }
  }

  async function handleSaveSonarAssociation() {
    if (!selectedRepoId) return;
    setSavingSonar(true);
    setDetailsError(null);
    try {
      const updated = await apiClient.updateRepositorySonarQube(selectedRepoId, {
        projectKey: editSonarKey.trim() || null,
        organization: editSonarOrg.trim() || undefined
      });
      await onRefresh();
      await handleInspect(updated);
    } catch (error) {
      setDetailsError(
        error instanceof Error ? error.message : "Failed to update SonarQube association."
      );
    } finally {
      setSavingSonar(false);
    }
  }

  async function handleRemove(repo: RepositoryConnection) {
    setFeedback(null);
    try {
      await apiClient.removeRepository(repo.id);
      if (selectedRepoId === repo.id) {
        setSelectedRepoId(null);
        setDetails(null);
      }
      setFeedback({ kind: "success", text: `Disconnected ${repo.fullName}.` });
      await onRefresh();
    } catch (error) {
      setFeedback({
        kind: "error",
        text: error instanceof Error ? error.message : "Failed to disconnect repository."
      });
    }
  }

  const githubStatus = integrationStatus?.github;
  const sonarStatus = integrationStatus?.sonarqube;
  const sonarLinkedCount = repositories.filter((r) => Boolean(r.sonarQube?.projectKey)).length;
  const healthyIntegrations =
    (githubStatus?.connected ? 1 : 0) + (sonarStatus?.connected ? 1 : 0);

  return (
    <div className="space-y-8">
      {/* Header */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.1em] text-[#E8A23B]">
            Repository Control
          </p>
          <h1 className="mt-1 font-display text-[24px] font-semibold leading-[30px] tracking-[-0.03em] text-[#F4F4F1]">
            Repositories
          </h1>
          <p className="mt-1 text-[13px] text-[#B0B0B8]">
            Allowlisted GitHub repositories, read-only SonarQube Cloud mappings, and live connection checks.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => void loadIntegrationStatus()}
            disabled={statusLoading}
            className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#27272D] bg-[#16161A] px-3 py-1.5 text-[12px] font-medium text-[#F4F4F1] transition-colors duration-100 hover:border-[#3A3A44] hover:bg-[#1D1D22] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${statusLoading ? "animate-spin" : ""}`} />
            Verify Connections
          </button>
          <button
            type="button"
            onClick={() => setShowAddForm((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-[4px] bg-[#E8A23B] px-3 py-1.5 text-[12px] font-semibold text-[#1A1205] transition-colors duration-100 hover:bg-[#F0B45A]"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Repository
          </button>
        </div>
      </header>

      {statusError && (
        <div className="rounded-[6px] border border-[#E35D56]/35 bg-[#2B1413] px-3 py-2 text-[12px] text-[#F2938E]">
          {statusError}
        </div>
      )}

      {/* Quiet inline header summary strip (replaces 4 boxy KPI cards) */}
      <div className="flex flex-wrap items-center gap-x-8 gap-y-3 border-y border-[#27272D] py-3.5 text-[12px]">
        <OverviewInline label="Connected Repositories" value={apiError ? "—" : String(repositories.length)} />
        <OverviewInline label="SonarQube Mapped" value={apiError ? "—" : String(sonarLinkedCount)} />
        <OverviewInline
          label="Healthy Integrations"
          value={statusLoading ? "…" : `${healthyIntegrations} / 2`}
        />
        <OverviewInline
          label="Sonar Findings (Stored)"
          value={
            apiError
              ? "—"
              : String(repositories.reduce((sum, r) => sum + (r.sonarFindingsCount ?? 0), 0))
          }
        />
      </div>

      {/* Compact Dual Integration Bar */}
      <div className="grid grid-cols-1 gap-px overflow-hidden rounded-[8px] border border-[#27272D] bg-[#27272D] md:grid-cols-2">
        <div className="bg-[#111114] p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-[#F4F4F1]">
              <KeyRound className="h-4 w-4 text-[#5C9BE0]" />
              GitHub Integration (Octokit)
            </div>
            <StatusBadge
              label={
                statusLoading
                  ? "CHECKING"
                  : githubStatus?.connected
                    ? "CONNECTED"
                    : githubStatus?.configured || health?.credentials.githubConfigured
                      ? "ERROR"
                      : "AWAITING TOKEN"
              }
              tone={githubStatus?.connected ? "green" : githubStatus?.configured ? "red" : "amber"}
              dot
            />
          </div>
          <p className="mt-1.5 text-[12px] text-[#83838F]">
            Uses server-side <code>GITHUB_TOKEN</code>; credentials never reach the browser.
          </p>
          {githubStatus?.connected && (
            <p className="mt-2 font-mono text-[12px] text-[#F0B45A]">
              {githubStatus.login}
              {githubStatus.rateLimit
                ? ` · rate ${githubStatus.rateLimit.remaining}/${githubStatus.rateLimit.limit}`
                : ""}
            </p>
          )}
          {githubStatus?.error && (
            <p className="mt-2 text-[12px] text-[#ECC66E]">{githubStatus.error}</p>
          )}
          <div className="mt-3">
            <button
              type="button"
              onClick={() => void handleDiscoverRepos()}
              disabled={discoveringRepos}
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#27272D] bg-[#111114] px-2.5 py-1.5 text-[12px] font-medium text-[#F4F4F1] hover:border-[#3A3A44] hover:bg-[#1D1D22] disabled:opacity-50"
            >
              <Search className="h-3.5 w-3.5" />
              {discoveringRepos ? "Loading..." : "Discover GitHub Repos"}
            </button>
          </div>
          {discoveredReposError && (
            <p className="mt-2 text-[12px] text-[#ECC66E]">{discoveredReposError}</p>
          )}
          {discoveredRepos.length > 0 && (
            <div className="mt-3 max-h-36 space-y-1 overflow-y-auto rounded-[6px] border border-[#27272D] bg-[#0C0C0E] p-2">
              {discoveredRepos.map((repo) => (
                <button
                  key={repo.id}
                  type="button"
                  onClick={() => {
                    setFullName(repo.fullName);
                    setShowAddForm(true);
                  }}
                  className="flex w-full items-center justify-between rounded-[4px] px-2 py-1 text-left font-mono text-[12px] text-[#F4F4F1] hover:bg-[#1D1D22]"
                >
                  <span>{repo.fullName}</span>
                  <span className="text-[#83838F]">{repo.defaultBranch}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="bg-[#111114] p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-[#F4F4F1]">
              <ShieldCheck className="h-4 w-4 text-[#E8A23B]" />
              SonarQube Cloud (Read-Only)
            </div>
            <StatusBadge
              label={
                statusLoading
                  ? "CHECKING"
                  : sonarStatus?.connected
                    ? "CONNECTED"
                    : sonarStatus?.configured || health?.credentials.sonarQubeConfigured
                      ? "ERROR"
                      : "AWAITING TOKEN"
              }
              tone={sonarStatus?.connected ? "green" : sonarStatus?.configured ? "red" : "amber"}
              dot
            />
          </div>
          <p className="mt-1.5 font-mono text-[12px] text-[#83838F]">
            {sonarStatus?.mcpUrl ?? "https://api.sonarcloud.io/mcp"}
          </p>
          {sonarStatus?.connected && (
            <p className="mt-2 font-mono text-[12px] text-[#F0B45A]">
              {sonarStatus.mcpToolsCount} read-only tools
              {sonarStatus.organization ? ` · org ${sonarStatus.organization}` : ""}
            </p>
          )}
          {sonarStatus?.error && (
            <p className="mt-2 text-[12px] text-[#ECC66E]">{sonarStatus.error}</p>
          )}
          <div className="mt-3">
            <button
              type="button"
              onClick={() => void handleDiscoverProjects()}
              disabled={discoveringProjects}
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#27272D] bg-[#111114] px-2.5 py-1.5 text-[12px] font-medium text-[#F4F4F1] hover:border-[#3A3A44] hover:bg-[#1D1D22] disabled:opacity-50"
            >
              <Search className="h-3.5 w-3.5" />
              {discoveringProjects ? "Loading..." : "Discover Sonar Projects"}
            </button>
          </div>
          {discoveredProjectsError && (
            <p className="mt-2 text-[12px] text-[#ECC66E]">{discoveredProjectsError}</p>
          )}
          {discoveredProjects.length > 0 && (
            <div className="mt-3 max-h-36 space-y-1 overflow-y-auto rounded-[6px] border border-[#27272D] bg-[#0C0C0E] p-2">
              {discoveredProjects.map((project) => (
                <button
                  key={project.key}
                  type="button"
                  onClick={() => {
                    setSonarProjectKey(project.key);
                    if (project.organization) setSonarOrganization(project.organization);
                    setShowAddForm(true);
                  }}
                  className="flex w-full items-center justify-between rounded-[4px] px-2 py-1 text-left font-mono text-[12px] text-[#F4F4F1] hover:bg-[#1D1D22]"
                >
                  <span>{project.key}</span>
                  <span className="text-[#83838F]">{project.organization}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Add / Connect Form */}
      {showAddForm && (
        <form
          onSubmit={handleConnect}
          className="rounded-[8px] border border-[#27272D] bg-[#16161A] p-4"
        >
          <h2 className="text-[14px] font-semibold text-[#F4F4F1]">Connect GitHub Repository</h2>
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-4">
            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#B0B0B8]">
                GitHub Repository (owner/repo)
              </label>
              <input
                id="connect-repo-name"
                name="fullName"
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="owner/repo"
                className="w-full rounded-[6px] border border-[#27272D] bg-[#0C0C0E] px-2.5 py-1.5 font-mono text-[12px] text-[#F4F4F1] placeholder:text-[#83838F] focus:border-[#E8A23B] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#B0B0B8]">
                SonarQube Project Key
              </label>
              <input
                id="connect-sonar-key"
                name="sonarProjectKey"
                type="text"
                value={sonarProjectKey}
                onChange={(e) => setSonarProjectKey(e.target.value)}
                placeholder="org_repo-key"
                className="w-full rounded-[6px] border border-[#27272D] bg-[#0C0C0E] px-2.5 py-1.5 font-mono text-[12px] text-[#F4F4F1] placeholder:text-[#83838F] focus:border-[#E8A23B] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#B0B0B8]">
                SonarQube Organization
              </label>
              <input
                id="connect-sonar-org"
                name="sonarOrganization"
                type="text"
                value={sonarOrganization}
                onChange={(e) => setSonarOrganization(e.target.value)}
                placeholder="org-slug"
                className="w-full rounded-[6px] border border-[#27272D] bg-[#0C0C0E] px-2.5 py-1.5 font-mono text-[12px] text-[#F4F4F1] placeholder:text-[#83838F] focus:border-[#E8A23B] focus:outline-none"
              />
            </div>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-[6px] bg-[#E8A23B] px-3 py-1.5 text-[12px] font-semibold text-[#1A1205] hover:bg-[#F0B45A] disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                {submitting ? "Connecting..." : "Connect Repository"}
              </button>
            </div>
          </div>
          {feedback && (
            <div
              className={`mt-3 rounded-[6px] border px-3 py-2 text-[12px] ${
                feedback.kind === "success"
                  ? "border-[#2FB886]/35 bg-[#0D241C] text-[#5AD4A5]"
                  : "border-[#D9A641]/35 bg-[#261E0F] text-[#ECC66E]"
              }`}
            >
              {feedback.text}
            </div>
          )}
        </form>
      )}

      {/* Table + Details Split */}
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-12">
        <div
          className={`overflow-hidden rounded-[8px] border border-[#27272D] bg-[#16161A] ${
            selectedRepoId ? "xl:col-span-8" : "xl:col-span-12"
          }`}
        >
          {/* Toolbar */}
          <div className="flex flex-col gap-2 border-b border-[#27272D] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2 text-[14px] font-semibold text-[#F4F4F1]">
              <FolderGit2 className="h-4 w-4 text-[#E8A23B]" />
              <span>Repositories ({filteredRepositories.length})</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#83838F]" />
                <input
                  id="repo-search"
                  name="repoSearch"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search repos..."
                  className="w-44 rounded-[6px] border border-[#27272D] bg-[#0C0C0E] py-1.5 pl-8 pr-2.5 text-[12px] text-[#F4F4F1] placeholder:text-[#83838F] focus:border-[#E8A23B] focus:outline-none"
                />
              </div>
              <select
                id="repo-filter"
                name="repoFilter"
                value={filterMode}
                onChange={(e) => setFilterMode(e.target.value as "all" | "linked" | "unlinked")}
                className="rounded-[6px] border border-[#27272D] bg-[#0C0C0E] px-2 py-1.5 text-[12px] text-[#F4F4F1] focus:border-[#E8A23B] focus:outline-none"
              >
                <option value="all">All</option>
                <option value="linked">Sonar linked</option>
                <option value="unlinked">Unlinked</option>
              </select>
            </div>
          </div>

          {filteredRepositories.length === 0 ? (
            <div className="px-4 py-10 text-center text-[12px] text-[#83838F]">
              {repositories.length === 0
                ? "No repositories connected yet. Click Add Repository to connect an allowlisted GitHub repo."
                : "No repositories match your current search/filter."}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[12px]">
                <thead className="border-b border-[#27272D] bg-[#111114] text-[#83838F]">
                  <tr>
                    <th className="px-3 py-2.5 font-medium">Repository</th>
                    <th className="px-2 py-2.5 font-medium">Branch</th>
                    <th className="px-2 py-2.5 font-medium">SonarQube</th>
                    <th className="px-2 py-2.5 font-medium">Gate</th>
                    <th
                      className="whitespace-nowrap px-2 py-2.5 font-medium"
                      title="Stored summary counts (GitHub open issues / SonarQube open findings); click Inspect for live counts"
                    >
                      GH / Sonar
                    </th>
                    <th className="px-3 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#27272D] font-mono">
                  {filteredRepositories.map((repo) => (
                    <tr
                      key={repo.id}
                      className={`transition-colors duration-100 hover:bg-[#1D1D22] ${
                        selectedRepoId === repo.id ? "bg-[#291F0F]/25" : ""
                      }`}
                    >
                      <td className="whitespace-nowrap px-3 py-2.5 text-[#F4F4F1]">
                        {repo.fullName}
                      </td>
                      <td className="px-2 py-2.5 text-[#F0B45A]">{repo.defaultBranch}</td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-[#B0B0B8]">
                        {repo.sonarQube?.projectKey ?? "Unmapped"}
                      </td>
                      <td className="px-2 py-2.5">
                        <StatusBadge
                          label={repo.sonarQube?.qualityGateStatus ?? "UNLINKED"}
                          tone={
                            repo.sonarQube?.qualityGateStatus === "OK"
                              ? "green"
                              : repo.sonarQube?.qualityGateStatus === "ERROR"
                                ? "red"
                                : repo.sonarQube?.qualityGateStatus === "WARN"
                                  ? "amber"
                                  : "neutral"
                          }
                        />
                      </td>
                      <td
                        className="whitespace-nowrap px-2 py-2.5 text-[#F4F4F1]"
                        title="Stored summary counts; click Inspect for live counts"
                      >
                        {repo.openIssuesCount} / {repo.sonarFindingsCount}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleInspect(repo)}
                            className="rounded-[4px] border border-[#E8A23B]/35 bg-[#291F0F] px-2 py-1 font-sans text-[12px] font-medium text-[#F0B45A] hover:bg-[#291F0F]/80"
                          >
                            Inspect
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRemove(repo)}
                            aria-label={`Disconnect ${repo.fullName}`}
                            className="rounded-[4px] border border-[#E35D56]/35 bg-[#2B1413] p-1 text-[#F2938E] hover:bg-[#2B1413]/80"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Repository Details Inspector Panel */}
        {selectedRepoId && (
          <aside className="space-y-4 rounded-[8px] border border-[#27272D] bg-[#16161A] p-4 xl:col-span-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="truncate text-[14px] font-semibold text-[#F4F4F1]">
                {details ? details.repository.fullName : "Repository Details"}
              </h2>
              {details && (
                <a
                  href={details.repository.htmlUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 text-[12px] text-[#E8A23B] hover:text-[#F0B45A]"
                >
                  GitHub <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>

            <div className="rounded-[6px] border border-[#2FB886]/30 bg-[#0D241C]/60 px-3 py-2 text-[12px] text-[#5AD4A5]">
              <strong>SAFE FOR ISOLATED MAINTENANCE</strong> — Default branch protected, auto-merge
              disabled.
            </div>

            {!details && !detailsLoading && !detailsError && (
              <p className="text-[12px] text-[#83838F]">
                Click <strong>Inspect</strong> on a repository row to load live GitHub issues and
                SonarQube findings.
              </p>
            )}
            {detailsLoading && (
              <div className="h-28 animate-pulse rounded-[6px] border border-[#27272D] bg-[#1D1D22]" />
            )}
            {detailsError && (
              <div className="rounded-[6px] border border-[#E35D56]/35 bg-[#2B1413] px-3 py-2 text-[12px] text-[#F2938E]">
                {detailsError}
              </div>
            )}

            {details && (
              <div className="space-y-3 text-[12px]">
                <div className="grid grid-cols-1 gap-2 rounded-[6px] border border-[#27272D] bg-[#111114] p-3">
                  <input
                    id="edit-sonar-key"
                    name="editSonarKey"
                    type="text"
                    value={editSonarKey}
                    onChange={(e) => setEditSonarKey(e.target.value)}
                    placeholder="SonarQube project key (empty to unlink)"
                    className="rounded-[6px] border border-[#27272D] bg-[#0C0C0E] px-2.5 py-1.5 font-mono text-[12px] text-[#F4F4F1] placeholder:text-[#83838F] focus:border-[#E8A23B] focus:outline-none"
                  />
                  <div className="flex gap-2">
                    <input
                      id="edit-sonar-org"
                      name="editSonarOrg"
                      type="text"
                      value={editSonarOrg}
                      onChange={(e) => setEditSonarOrg(e.target.value)}
                      placeholder="Organization"
                      className="min-w-0 flex-1 rounded-[6px] border border-[#27272D] bg-[#0C0C0E] px-2.5 py-1.5 font-mono text-[12px] text-[#F4F4F1] placeholder:text-[#83838F] focus:border-[#E8A23B] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={savingSonar}
                      onClick={() => void handleSaveSonarAssociation()}
                      className="shrink-0 rounded-[6px] border border-[#E8A23B]/35 bg-[#291F0F] px-3 py-1.5 font-medium text-[#F0B45A] hover:bg-[#291F0F]/80 disabled:opacity-50"
                    >
                      {savingSonar ? "Saving..." : "Update Link"}
                    </button>
                  </div>
                </div>

                <div className="rounded-[6px] border border-[#27272D] bg-[#111114] p-3">
                  <div className="flex items-center justify-between font-medium text-[#F4F4F1]">
                    <span>GitHub Issues ({details.issues.items.length})</span>
                    <span className="font-mono text-[#83838F]">
                      {details.repository.defaultBranch}
                    </span>
                  </div>
                  {details.errors.github ? (
                    <p className="mt-1.5 text-[#ECC66E]">{details.errors.github}</p>
                  ) : details.issues.items.length === 0 ? (
                    <p className="mt-1.5 text-[#83838F]">No open issues returned.</p>
                  ) : (
                    <ul className="mt-2 max-h-36 space-y-1 overflow-y-auto">
                      {details.issues.items.map((issue) => (
                        <li key={issue.id} className="truncate">
                          <a
                            href={issue.htmlUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[#F4F4F1] hover:text-[#E8A23B]"
                          >
                            #{issue.number} {issue.title}
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="rounded-[6px] border border-[#27272D] bg-[#111114] p-3">
                  <div className="flex items-center justify-between font-medium text-[#F4F4F1]">
                    <span>SonarQube Findings ({details.sonarFindings?.items.length ?? 0})</span>
                    <StatusBadge
                      label={details.qualityGate?.status ?? "UNLINKED"}
                      tone={
                        details.qualityGate?.status === "OK"
                          ? "green"
                          : details.qualityGate?.status === "ERROR"
                            ? "red"
                            : "neutral"
                      }
                    />
                  </div>
                  {details.errors.sonarqube ? (
                    <p className="mt-1.5 text-[#ECC66E]">{details.errors.sonarqube}</p>
                  ) : !details.sonarFindings ? (
                    <p className="mt-1.5 text-[#83838F]">
                      Link a SonarQube project key to load findings.
                    </p>
                  ) : details.sonarFindings.items.length === 0 ? (
                    <p className="mt-1.5 text-[#83838F]">No open findings returned.</p>
                  ) : (
                    <ul className="mt-2 max-h-48 space-y-1.5 overflow-y-auto">
                      {details.sonarFindings.items.map((f) => (
                        <li
                          key={f.key}
                          className="rounded-[4px] border border-[#27272D] bg-[#0C0C0E] px-2.5 py-1.5"
                        >
                          <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                            <span className="text-[#F0B45A]">{f.rule}</span>
                            <span className="text-[#83838F]">
                              {f.severity} · {f.type}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[#F4F4F1]">{f.message}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

function OverviewInline({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline gap-2.5">
      <span className="font-mono text-[18px] font-semibold leading-[22px] text-[#F4F4F1]">
        {value}
      </span>
      <span className="text-[12px] text-[#83838F]">{label}</span>
    </div>
  );
}
