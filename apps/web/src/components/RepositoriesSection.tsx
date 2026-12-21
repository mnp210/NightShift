import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ExternalLink,
  FolderGit2,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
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
  onRefresh: () => Promise<void>;
}

export function RepositoriesSection({
  repositories,
  health,
  onRefresh
}: RepositoriesSectionProps) {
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

  const [selectedRepoId, setSelectedRepoId] = useState<string | null>(null);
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
    if (!selectedRepoId) {
      return;
    }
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

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-100">
            Repository Management
          </h1>
          <p className="text-sm text-slate-400">
            Connect GitHub repositories via server-side Octokit credentials, associate read-only
            SonarQube Cloud projects via MCP, and inspect open issues and findings.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadIntegrationStatus()}
          disabled={statusLoading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-cyan-500/50 hover:text-cyan-200 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${statusLoading ? "animate-spin" : ""}`} />
          Verify Connections
        </button>
      </div>

      {statusError && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {statusError}
        </div>
      )}

      {/* Live Integration Connection Status */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-slate-800/90 bg-[#0b1120] p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-200">
              <KeyRound className="h-4 w-4 text-blue-400" />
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
              tone={
                githubStatus?.connected
                  ? "green"
                  : githubStatus?.configured
                    ? "red"
                    : "amber"
              }
            />
          </div>
          <p className="mt-2 text-xs text-slate-400">
            Tokens remain strictly in backend environment variables (<code>GITHUB_TOKEN</code>) and
            are never exposed to the browser.
          </p>
          {githubStatus?.connected && (
            <p className="mt-2 font-mono text-xs text-cyan-300">
              User: {githubStatus.login}
              {githubStatus.rateLimit
                ? ` · Rate limit: ${githubStatus.rateLimit.remaining}/${githubStatus.rateLimit.limit}`
                : ""}
            </p>
          )}
          {githubStatus?.error && (
            <p className="mt-2 text-xs text-amber-300">{githubStatus.error}</p>
          )}
          <div className="mt-3">
            <button
              type="button"
              onClick={() => void handleDiscoverRepos()}
              disabled={discoveringRepos}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-500/50 hover:text-cyan-200 disabled:opacity-50"
            >
              <Search className="h-3.5 w-3.5" />
              {discoveringRepos ? "Loading..." : "Discover GitHub Repos"}
            </button>
          </div>
          {discoveredReposError && (
            <p className="mt-2 text-xs text-amber-300">{discoveredReposError}</p>
          )}
          {discoveredRepos.length > 0 && (
            <div className="mt-3 max-h-40 space-y-1 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/60 p-2">
              {discoveredRepos.map((repo) => (
                <button
                  key={repo.id}
                  type="button"
                  onClick={() => setFullName(repo.fullName)}
                  className="flex w-full items-center justify-between rounded px-2 py-1 text-left font-mono text-[11px] text-slate-300 hover:bg-slate-800/80"
                >
                  <span>{repo.fullName}</span>
                  <span className="text-slate-500">{repo.defaultBranch}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-[#0b1120] p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-200">
              <ShieldAlert className="h-4 w-4 text-violet-400" />
              SonarQube Cloud MCP (Read-Only)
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
              tone={
                sonarStatus?.connected
                  ? "green"
                  : sonarStatus?.configured
                    ? "red"
                    : "amber"
              }
            />
          </div>
          <p className="mt-2 text-xs text-slate-400">
            MCP endpoint:{" "}
            <code className="text-slate-300">
              {sonarStatus?.mcpUrl ?? "https://api.sonarcloud.io/mcp"}
            </code>
          </p>
          {sonarStatus?.connected && (
            <p className="mt-2 font-mono text-xs text-cyan-300">
              Read-only MCP tools discovered: {sonarStatus.mcpToolsCount}
              {sonarStatus.organization ? ` · Org: ${sonarStatus.organization}` : ""}
            </p>
          )}
          {sonarStatus?.error && (
            <p className="mt-2 text-xs text-amber-300">{sonarStatus.error}</p>
          )}
          <div className="mt-3">
            <button
              type="button"
              onClick={() => void handleDiscoverProjects()}
              disabled={discoveringProjects}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-500/50 hover:text-cyan-200 disabled:opacity-50"
            >
              <Search className="h-3.5 w-3.5" />
              {discoveringProjects ? "Loading..." : "Discover Sonar Projects"}
            </button>
          </div>
          {discoveredProjectsError && (
            <p className="mt-2 text-xs text-amber-300">{discoveredProjectsError}</p>
          )}
          {discoveredProjects.length > 0 && (
            <div className="mt-3 max-h-40 space-y-1 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/60 p-2">
              {discoveredProjects.map((project) => (
                <button
                  key={project.key}
                  type="button"
                  onClick={() => {
                    setSonarProjectKey(project.key);
                    if (project.organization) {
                      setSonarOrganization(project.organization);
                    }
                  }}
                  className="flex w-full items-center justify-between rounded px-2 py-1 text-left font-mono text-[11px] text-slate-300 hover:bg-slate-800/80"
                >
                  <span>{project.key}</span>
                  <span className="text-slate-500">{project.organization}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Connect Form */}
      <form
        onSubmit={handleConnect}
        className="rounded-xl border border-slate-800/90 bg-[#0b1120] p-4"
      >
        <h2 className="text-sm font-medium text-slate-200">Connect GitHub Repository</h2>
        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-400">
              GitHub Repository (owner/repo)
            </label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. future-agi/omega"
              className="w-full rounded-lg border border-slate-700/80 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-400">
              SonarQube Project Key (optional)
            </label>
            <input
              type="text"
              value={sonarProjectKey}
              onChange={(e) => setSonarProjectKey(e.target.value)}
              placeholder="e.g. org_repo-key"
              className="w-full rounded-lg border border-slate-700/80 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-400">
              SonarQube Org (optional)
            </label>
            <input
              type="text"
              value={sonarOrganization}
              onChange={(e) => setSonarOrganization(e.target.value)}
              placeholder="e.g. my-org"
              className="w-full rounded-lg border border-slate-700/80 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-500 focus:outline-none"
            />
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-blue-500/50 bg-blue-600/20 px-4 py-2 text-xs font-medium text-blue-200 transition hover:bg-blue-600/30 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              {submitting ? "Connecting..." : "Connect Repository"}
            </button>
          </div>
        </div>
        {feedback && (
          <div
            className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
              feedback.kind === "success"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                : "border-amber-500/30 bg-amber-500/10 text-amber-200"
            }`}
          >
            {feedback.text}
          </div>
        )}
      </form>

      {/* Connected Repositories Table */}
      <div className="rounded-xl border border-slate-800/90 bg-[#0b1120]">
        <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-medium text-slate-200">
            <FolderGit2 className="h-4 w-4 text-cyan-400" />
            Connected Repositories ({repositories.length})
          </div>
        </div>

        {repositories.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <p className="text-sm font-medium text-slate-300">No repositories connected</p>
            <p className="mt-1 text-xs text-slate-500">
              Configure <code>GITHUB_TOKEN</code> (and optionally <code>SONARQUBE_TOKEN</code>) in{" "}
              <code>.env</code>, then connect a repository above to inspect live issues and findings.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800/80 bg-slate-950/40 text-slate-400">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Repository</th>
                  <th className="px-4 py-2.5 font-medium">Default Branch</th>
                  <th className="px-4 py-2.5 font-medium">SonarQube Project</th>
                  <th className="px-4 py-2.5 font-medium">Quality Gate</th>
                  <th className="px-4 py-2.5 font-medium">Open Issues</th>
                  <th className="px-4 py-2.5 font-medium">Sonar Findings</th>
                  <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono">
                {repositories.map((repo) => (
                  <tr
                    key={repo.id}
                    className={`hover:bg-slate-900/40 ${
                      selectedRepoId === repo.id ? "bg-blue-500/5" : ""
                    }`}
                  >
                    <td className="px-4 py-2.5 text-slate-100">{repo.fullName}</td>
                    <td className="px-4 py-2.5 text-cyan-300">{repo.defaultBranch}</td>
                    <td className="px-4 py-2.5 text-slate-300">
                      {repo.sonarQube?.projectKey ?? "Not linked"}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge
                        label={repo.sonarQube?.qualityGateStatus ?? "NOT_LINKED"}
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
                    <td className="px-4 py-2.5 text-slate-300">{repo.openIssuesCount}</td>
                    <td className="px-4 py-2.5 text-slate-300">{repo.sonarFindingsCount}</td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleInspect(repo)}
                          className="rounded border border-cyan-500/40 bg-cyan-500/10 px-2 py-1 font-sans text-[11px] text-cyan-200 hover:bg-cyan-500/20"
                        >
                          Inspect
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemove(repo)}
                          aria-label={`Disconnect ${repo.fullName}`}
                          className="rounded border border-rose-500/30 bg-rose-500/10 p-1 text-rose-300 hover:bg-rose-500/20"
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

      {/* Repository Inspector Panel */}
      {selectedRepoId && (
        <div className="space-y-4 rounded-xl border border-slate-800/90 bg-[#0b1120] p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-slate-200">
              Repository Inspector {details ? `— ${details.repository.fullName}` : ""}
            </h2>
            {details && (
              <a
                href={details.repository.htmlUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs text-cyan-400 hover:text-cyan-300"
              >
                Open on GitHub
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>

          {detailsLoading && <p className="text-xs text-slate-400">Loading live repository data...</p>}
          {detailsError && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {detailsError}
            </div>
          )}

          {details && (
            <>
              {/* SonarQube Association Editor */}
              <div className="grid grid-cols-1 gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3 md:grid-cols-3">
                <input
                  type="text"
                  value={editSonarKey}
                  onChange={(e) => setEditSonarKey(e.target.value)}
                  placeholder="SonarQube project key (empty to unlink)"
                  className="rounded-lg border border-slate-700/80 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-500 focus:outline-none"
                />
                <input
                  type="text"
                  value={editSonarOrg}
                  onChange={(e) => setEditSonarOrg(e.target.value)}
                  placeholder="SonarQube organization"
                  className="rounded-lg border border-slate-700/80 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-500 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={savingSonar}
                  onClick={() => void handleSaveSonarAssociation()}
                  className="rounded-lg border border-violet-500/40 bg-violet-500/15 px-3 py-1.5 text-xs font-medium text-violet-200 hover:bg-violet-500/25 disabled:opacity-50"
                >
                  {savingSonar ? "Updating..." : "Update SonarQube Link"}
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {/* GitHub Issues */}
                <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-200">
                    <span>Open GitHub Issues ({details.issues.items.length})</span>
                    <span className="font-mono text-[11px] text-slate-500">
                      Branch: {details.repository.defaultBranch}
                    </span>
                  </div>
                  {details.errors.github ? (
                    <p className="mt-2 text-xs text-amber-300">{details.errors.github}</p>
                  ) : details.issues.items.length === 0 ? (
                    <p className="mt-2 text-xs text-slate-500">No open issues returned.</p>
                  ) : (
                    <ul className="mt-2 space-y-1.5 text-xs">
                      {details.issues.items.map((issue) => (
                        <li
                          key={issue.id}
                          className="flex items-center justify-between gap-2 rounded border border-slate-800/80 bg-slate-900/50 px-2.5 py-1.5"
                        >
                          <a
                            href={issue.htmlUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="truncate text-slate-200 hover:text-cyan-300"
                          >
                            #{issue.number} {issue.title}
                          </a>
                          <span className="shrink-0 font-mono text-[10px] text-slate-500">
                            {issue.labels.join(", ") || "open"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* SonarQube Findings & Gate */}
                <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-200">
                    <span>
                      SonarQube Findings ({details.sonarFindings?.items.length ?? 0})
                    </span>
                    <StatusBadge
                      label={details.qualityGate?.status ?? "NOT_LINKED"}
                      tone={
                        details.qualityGate?.status === "OK"
                          ? "green"
                          : details.qualityGate?.status === "ERROR"
                            ? "red"
                            : details.qualityGate?.status === "WARN"
                              ? "amber"
                              : "neutral"
                      }
                    />
                  </div>
                  {details.errors.sonarqube ? (
                    <p className="mt-2 text-xs text-amber-300">{details.errors.sonarqube}</p>
                  ) : !details.sonarFindings ? (
                    <p className="mt-2 text-xs text-slate-500">
                      Link a SonarQube project key above to view findings and quality gate status.
                    </p>
                  ) : details.sonarFindings.items.length === 0 ? (
                    <p className="mt-2 text-xs text-slate-500">No open SonarQube findings returned.</p>
                  ) : (
                    <ul className="mt-2 space-y-1.5 text-xs">
                      {details.sonarFindings.items.map((finding) => (
                        <li
                          key={finding.key}
                          className="rounded border border-slate-800/80 bg-slate-900/50 px-2.5 py-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[11px] text-cyan-300">
                              {finding.rule}
                            </span>
                            <span className="font-mono text-[10px] text-slate-400">
                              {finding.severity} · {finding.type}
                            </span>
                          </div>
                          <p className="mt-0.5 text-slate-300">{finding.message}</p>
                          <p className="mt-0.5 font-mono text-[10px] text-slate-500">
                            {finding.component}
                            {finding.line !== undefined ? `:${finding.line}` : ""}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
