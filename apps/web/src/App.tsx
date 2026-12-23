import { useCallback, useEffect, useState } from "react";
import {
  FileText,
  FolderGit2,
  LayoutDashboard,
  Lock,
  Menu,
  MoonStar,
  RefreshCw,
  Settings,
  SlidersHorizontal,
  X
} from "lucide-react";
import { apiClient } from "./api";
import { ControlCenterSection } from "./components/ControlCenterSection";
import { DashboardSection } from "./components/DashboardSection";
import { MorningReportSection } from "./components/MorningReportSection";
import { RepositoriesSection } from "./components/RepositoriesSection";
import { SettingsSection } from "./components/SettingsSection";
import { StatusBadge } from "./components/StatusBadge";
import type {
  DashboardSnapshot,
  EnvironmentHealthStatus,
  MorningReport,
  NavSection,
  NightShiftsResponse
} from "./types";

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: React.ReactNode;
  badge?: string;
}> = [
  { id: "dashboard", label: "Operations Dashboard", icon: <LayoutDashboard className="h-4 w-4" /> },
  { id: "repositories", label: "Repositories", icon: <FolderGit2 className="h-4 w-4" /> },
  {
    id: "control-center",
    label: "Night Shift Control Center",
    icon: <SlidersHorizontal className="h-4 w-4" />
  },
  { id: "morning-report", label: "Morning Reports", icon: <FileText className="h-4 w-4" /> },
  {
    id: "settings",
    label: "Settings",
    icon: <Settings className="h-4 w-4" />,
    badge: "ENV"
  }
];

function runStateBadge(
  status: string | undefined,
  apiError: string | null
): { label: string; tone: "neutral" | "cyan" | "green" | "amber" | "red" | "blue" } {
  if (apiError) return { label: "API OFFLINE", tone: "red" };
  switch (status) {
    case "running":
      return { label: "RUNNING", tone: "cyan" };
    case "recovering":
      return { label: "RECOVERING", tone: "amber" };
    case "queued":
      return { label: "QUEUED", tone: "blue" };
    case "completed":
      return { label: "COMPLETED", tone: "green" };
    case "failed":
      return { label: "FAILED", tone: "red" };
    case "stopped":
      return { label: "STOPPED", tone: "amber" };
    default:
      return { label: "IDLE", tone: "neutral" };
  }
}

export function App() {
  const [section, setSection] = useState<NavSection>("dashboard");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [health, setHealth] = useState<EnvironmentHealthStatus | null>(null);
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [nightShifts, setNightShifts] = useState<NightShiftsResponse>({
    runs: [],
    agents: [],
    safetyPolicy: {}
  });
  const [reports, setReports] = useState<MorningReport[]>([]);
  const [selectedRepoId, setSelectedRepoId] = useState<string>("");
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setApiError(null);
    try {
      const [healthRes, dashRes, shiftsRes, reportsRes] = await Promise.all([
        apiClient.getHealth(),
        apiClient.getDashboard(),
        apiClient.getNightShifts(),
        apiClient.getReports()
      ]);
      setHealth(healthRes);
      setSnapshot(dashRes);
      setNightShifts(shiftsRes);
      setReports(reportsRes.reports);
      setSelectedRepoId((current) =>
        current && dashRes.repositories.some((r) => r.id === current)
          ? current
          : (dashRes.repositories[0]?.id ?? "")
      );
      setSelectedReportId((current) =>
        current && reportsRes.reports.some((r) => r.id === current)
          ? current
          : (reportsRes.reports[0]?.id ?? null)
      );
    } catch (error) {
      setHealth(null);
      setSnapshot(null);
      setApiError(
        error instanceof Error
          ? error.message
          : "Unable to reach RepoNight backend API (/api/health)."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  function selectSection(next: NavSection) {
    setSection(next);
    setMobileMenuOpen(false);
  }

  function handleOpenReport(reportId: string | undefined) {
    if (reportId && reports.some((r) => r.id === reportId)) {
      setSelectedReportId(reportId);
    }
    selectSection("morning-report");
  }

  const repositories = snapshot?.repositories ?? [];
  const selectedRepo =
    repositories.find((repo) => repo.id === selectedRepoId) ?? repositories[0] ?? null;
  const activeOrLatestRun =
    nightShifts.runs.find(
      (r) => r.status === "running" || r.status === "queued" || r.status === "recovering"
    ) ??
    snapshot?.latestRun ??
    null;
  const topState = runStateBadge(activeOrLatestRun?.status, apiError);

  return (
    <div className="flex min-h-screen bg-[#0B0E14] text-[#F1F5F9]">
      {/* Desktop Sidebar (240px) */}
      <aside className="hidden w-[240px] shrink-0 flex-col border-r border-[#232B3B] bg-[#10141D] lg:flex">
        <div className="flex h-[56px] items-center gap-2.5 border-b border-[#232B3B] px-4">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border border-[#22D3EE]/35 bg-[#0E3A47] text-[#22D3EE]">
            <MoonStar className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-[14px] font-semibold leading-[18px] tracking-[-0.2px] text-[#F1F5F9]">
              RepoNight
            </div>
            <div className="truncate font-mono text-[10px] tracking-[0.04em] text-[#7C8B9E]">
              Omega · Tirion · Sonar
            </div>
          </div>
        </div>

        {/* Compact Repository Selector */}
        <div className="border-b border-[#232B3B] p-3">
          <label
            htmlFor="sidebar-repo-select"
            className="mb-1.5 block font-mono text-[10px] font-medium uppercase tracking-[0.06em] text-[#7C8B9E]"
          >
            Workspace Repo
          </label>
          <select
            id="sidebar-repo-select"
            value={selectedRepo?.id ?? ""}
            onChange={(e) => setSelectedRepoId(e.target.value)}
            disabled={repositories.length === 0}
            className="w-full rounded-[6px] border border-[#232B3B] bg-[#0B0E14] px-2.5 py-1.5 font-mono text-[12px] text-[#E2E8F0] transition-colors duration-100 focus:border-[#22D3EE] focus:outline-none disabled:text-[#7C8B9E]"
          >
            {repositories.length === 0 ? (
              <option value="">{apiError ? "API offline" : "No repositories"}</option>
            ) : (
              repositories.map((repo) => (
                <option key={repo.id} value={repo.id}>
                  {repo.fullName}
                </option>
              ))
            )}
          </select>
        </div>

        <nav className="flex-1 space-y-1 p-2.5" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectSection(item.id)}
                className={`flex w-full items-center justify-between gap-2 rounded-[6px] border px-2.5 py-2 text-left text-[13px] font-medium transition-colors duration-100 ${
                  active
                    ? "border-[#22D3EE]/35 bg-[#0E3A47]/65 text-[#67E8F9]"
                    : "border-transparent text-[#94A3B8] hover:bg-[#1B2230] hover:text-[#F1F5F9]"
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className="shrink-0">{item.icon}</span>
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge && (
                  <span className="shrink-0 rounded-[4px] border border-[#232B3B] bg-[#151A25] px-1.5 py-0.5 font-mono text-[10px] text-[#7C8B9E]">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-[#232B3B] p-3">
          <div className="rounded-[6px] border border-[#232B3B] bg-[#0B0E14] p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[12px] font-medium text-[#E2E8F0]">
                <Lock className="h-3.5 w-3.5 text-[#22D3EE]" />
                Safety Mode
              </span>
              <StatusBadge label="PR ONLY" tone="cyan" />
            </div>
            <p className="mt-1.5 text-[12px] leading-[16px] text-[#7C8B9E]">
              Auto-merge disabled. Isolated branches + passing verification required.
            </p>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-50 flex w-[240px] flex-col border-r border-[#232B3B] bg-[#10141D]">
            <div className="flex h-[56px] items-center justify-between border-b border-[#232B3B] px-4">
              <span className="text-[14px] font-semibold text-[#F1F5F9]">RepoNight</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation"
                className="rounded-[6px] p-1 text-[#94A3B8] hover:bg-[#1B2230] hover:text-[#F1F5F9]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="space-y-1 p-2.5">
              {NAV_ITEMS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectSection(item.id)}
                  className={`flex w-full items-center gap-2.5 rounded-[6px] border px-2.5 py-2 text-left text-[13px] font-medium ${
                    section === item.id
                      ? "border-[#22D3EE]/35 bg-[#0E3A47]/65 text-[#67E8F9]"
                      : "border-transparent text-[#94A3B8] hover:bg-[#1B2230] hover:text-[#F1F5F9]"
                  }`}
                >
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </button>
              ))}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar (56px, flat chrome, no glassmorphism) */}
        <header className="flex h-[56px] shrink-0 items-center justify-between gap-3 border-b border-[#232B3B] bg-[#10141D] px-4 lg:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-[6px] border border-[#232B3B] bg-[#151A25] p-1.5 text-[#E2E8F0] hover:border-[#334155] lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>

            <StatusBadge
              label={
                apiError
                  ? "API OFFLINE"
                  : health
                    ? `API ${health.status.toUpperCase()}`
                    : "API LOADING"
              }
              tone={apiError ? "red" : health?.status === "ok" ? "green" : "amber"}
              dot
            />

            {health && (
              <span className="hidden font-mono text-[12px] text-[#7C8B9E] xl:inline">
                Node {health.nodeVersion} · v{health.version}
              </span>
            )}

            <span className="hidden h-4 w-px bg-[#232B3B] sm:inline-block" />

            <span className="hidden truncate font-mono text-[12px] text-[#E2E8F0] sm:inline">
              {selectedRepo?.fullName ?? (apiError ? "—" : "No repository selected")}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <div className="hidden md:block">
              <StatusBadge label={topState.label} tone={topState.tone} dot />
            </div>
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#232B3B] bg-[#151A25] px-2.5 py-1.5 text-[12px] font-medium text-[#E2E8F0] transition-colors duration-100 hover:border-[#334155] hover:bg-[#1B2230] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1360px] flex-1 p-4 lg:p-6">
          {apiError && (
            <div
              role="alert"
              className="mb-5 flex flex-col gap-1 rounded-[8px] border border-[#F87171]/35 bg-[#331419] px-4 py-3 text-[12px] text-[#FCA5A5] sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <strong className="font-semibold text-[#F1F5F9]">Backend API Unavailable:</strong>{" "}
                {apiError}
              </div>
              <button
                type="button"
                onClick={() => void loadAll()}
                className="shrink-0 self-start rounded-[4px] border border-[#F87171]/40 bg-[#0B0E14]/50 px-2.5 py-1 font-mono text-[12px] text-[#FCA5A5] hover:bg-[#0B0E14]/80 sm:self-auto"
              >
                Retry
              </button>
            </div>
          )}

          {section === "dashboard" && (
            <DashboardSection
              snapshot={snapshot}
              health={health}
              agents={nightShifts.agents}
              runs={nightShifts.runs}
              selectedRepo={selectedRepo}
              loading={loading}
              apiError={apiError}
              onNavigate={selectSection}
              onOpenReport={handleOpenReport}
            />
          )}
          {section === "repositories" && (
            <RepositoriesSection
              repositories={repositories}
              health={health}
              apiError={apiError}
              onRefresh={loadAll}
              onOpenReport={handleOpenReport}
            />
          )}
          {section === "control-center" && (
            <ControlCenterSection
              repositories={repositories}
              selectedRepoId={selectedRepoId}
              runs={nightShifts.runs}
              agents={nightShifts.agents}
              safetyPolicy={nightShifts.safetyPolicy}
              onRefresh={loadAll}
              onOpenReport={handleOpenReport}
            />
          )}
          {section === "morning-report" && (
            <MorningReportSection
              reports={reports}
              selectedReportId={selectedReportId}
              onSelectReport={setSelectedReportId}
              apiError={apiError}
            />
          )}
          {section === "settings" && <SettingsSection health={health} apiError={apiError} />}
        </main>
      </div>
    </div>
  );
}

export default App;
