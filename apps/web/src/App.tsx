import { useCallback, useEffect, useState } from "react";
import {
  FileText,
  FolderGit2,
  LayoutDashboard,
  Lock,
  Menu,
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
import { RepoNightMark, SignalTag, type SignalTone } from "./components/ui";
import type {
  DashboardSnapshot,
  EnvironmentHealthStatus,
  MorningReport,
  NavSection,
  NightShiftsResponse,
  RuntimeSettingsResponse
} from "./types";

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: React.ReactNode;
  code: string;
}> = [
  { id: "dashboard", label: "Operations", icon: <LayoutDashboard className="h-[15px] w-[15px]" />, code: "01" },
  { id: "repositories", label: "Repositories", icon: <FolderGit2 className="h-[15px] w-[15px]" />, code: "02" },
  { id: "control-center", label: "Control Center", icon: <SlidersHorizontal className="h-[15px] w-[15px]" />, code: "03" },
  { id: "morning-report", label: "Morning Reports", icon: <FileText className="h-[15px] w-[15px]" />, code: "04" },
  { id: "settings", label: "Settings", icon: <Settings className="h-[15px] w-[15px]" />, code: "05" }
];

function globalRuntimeStatus(
  activeRunStatus: string | undefined,
  apiError: string | null
): { label: string; tone: SignalTone; pulse: boolean } {
  if (apiError) return { label: "API OFFLINE", tone: "fail", pulse: false };
  switch (activeRunStatus) {
    case "running":
      return { label: "ACTIVE RUN", tone: "accent", pulse: true };
    case "recovering":
      return { label: "RECOVERING", tone: "warn", pulse: true };
    case "queued":
      return { label: "QUEUED", tone: "info", pulse: false };
    default:
      return { label: "WATCH IDLE", tone: "neutral", pulse: false };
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
  const [runtimeSettings, setRuntimeSettings] = useState<RuntimeSettingsResponse | null>(null);
  const [selectedRepoId, setSelectedRepoId] = useState<string>("");
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setApiError(null);
    try {
      const [healthRes, dashRes, shiftsRes, reportsRes, settingsRes] = await Promise.all([
        apiClient.getHealth(),
        apiClient.getDashboard(),
        apiClient.getNightShifts(),
        apiClient.getReports(),
        apiClient.getSettings()
      ]);
      const validReports = reportsRes.reports.filter((item) => Boolean(item?.id || item?.runId));
      setHealth(healthRes);
      setSnapshot(dashRes);
      setNightShifts(shiftsRes);
      setReports(validReports);
      setRuntimeSettings(settingsRes);
      setSelectedRepoId((current) =>
        current && dashRes.repositories.some((r) => r.id === current)
          ? current
          : (dashRes.repositories[0]?.id ?? "")
      );
      setSelectedReportId((current) =>
        current && validReports.some((r) => (r.id || r.runId) === current)
          ? current
          : (validReports[0]?.id ?? validReports[0]?.runId ?? null)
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
    if (reportId && reports.some((r) => r.id === reportId || r.runId === reportId)) {
      setSelectedReportId(reportId);
    }
    selectSection("morning-report");
  }

  const repositories = snapshot?.repositories ?? [];
  const selectedRepo =
    repositories.find((repo) => repo.id === selectedRepoId) ?? repositories[0] ?? null;

  const activeRun =
    nightShifts.runs.find(
      (r) => r.status === "running" || r.status === "queued" || r.status === "recovering"
    ) ?? null;
  const topState = globalRuntimeStatus(activeRun?.status, apiError);

  const pendingReviewCount = reports[0]?.humanInterventionRequired?.length ?? 0;

  return (
    <div className="flex min-h-screen bg-[#0C0C0E] text-[#F4F4F1]">
      {/* Desktop Sidebar Rail (240px, sticky viewport height) */}
      <aside className="sticky top-0 hidden h-screen w-[240px] shrink-0 flex-col border-r border-[#27272D] bg-[#111114] lg:flex">
        <div className="flex h-[48px] items-center gap-2.5 border-b border-[#27272D] px-4">
          <RepoNightMark className="h-6 w-6 shrink-0" />
          <div className="flex items-baseline gap-1.5 min-w-0">
            <span className="font-display text-[15px] font-semibold tracking-[-0.02em] text-[#F4F4F1]">
              RepoNight
            </span>
            <span className="font-mono text-[10px] text-[#83838F]">3.0</span>
          </div>
        </div>

        {/* Workspace Switcher */}
        <div className="border-b border-[#27272D] px-3 py-3">
          <label
            htmlFor="sidebar-repo-select"
            className="mb-1.5 block font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-[#83838F]"
          >
            Workspace
          </label>
          <select
            id="sidebar-repo-select"
            name="workspaceRepo"
            value={selectedRepo?.id ?? ""}
            onChange={(e) => setSelectedRepoId(e.target.value)}
            disabled={repositories.length === 0}
            title={selectedRepo?.fullName}
            className="w-full rounded-[4px] border border-[#27272D] bg-[#0C0C0E] px-2 py-1.5 font-mono text-[11px] text-[#F4F4F1] transition-colors duration-100 hover:border-[#3A3A44] focus:border-[#E8A23B] focus:outline-none disabled:text-[#83838F]"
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

        {/* Primary Navigation */}
        <nav className="flex-1 space-y-0.5 px-2 py-3" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const active = section === item.id;
            const showCount = item.id === "morning-report" && pendingReviewCount > 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectSection(item.id)}
                aria-current={active ? "page" : undefined}
                className={`relative flex w-full items-center justify-between gap-2 rounded-[4px] px-2.5 py-2 text-left text-[13px] font-medium transition-colors duration-100 ${
                  active
                    ? "bg-[#1D1D22] text-[#F4F4F1]"
                    : "text-[#B0B0B8] hover:bg-[#16161A] hover:text-[#F4F4F1]"
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-y-1.5 left-0 w-[2px] rounded-r bg-[#E8A23B]"
                  />
                )}
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className={`shrink-0 ${active ? "text-[#E8A23B]" : "text-[#83838F]"}`}>
                    {item.icon}
                  </span>
                  <span className="truncate">{item.label}</span>
                </span>
                {showCount ? (
                  <span className="shrink-0 rounded-[4px] border border-[#D9A641]/35 bg-[#261E0F] px-1.5 py-0.5 font-mono text-[10px] text-[#ECC66E] tabular-nums">
                    {pendingReviewCount}
                  </span>
                ) : (
                  <span className="shrink-0 font-mono text-[10px] text-[#83838F]/70">
                    {item.code}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Quiet Safety Footer */}
        <div className="border-t border-[#27272D] px-3.5 py-3">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-mono text-[11px] text-[#B0B0B8]">
              <Lock className="h-3.5 w-3.5 text-[#E8A23B]" />
              PR ONLY
            </span>
            <span className="font-mono text-[10px] text-[#83838F]">NO MERGE</span>
          </div>
          <p className="mt-1 text-[11px] leading-[15px] text-[#83838F]">
            Isolated branches. Human approval required.
          </p>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div className="fixed inset-0 bg-black/75" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative z-50 flex w-[224px] flex-col border-r border-[#27272D] bg-[#111114]">
            <div className="flex h-[48px] items-center justify-between border-b border-[#27272D] px-4">
              <div className="flex items-center gap-2">
                <RepoNightMark className="h-5 w-5" />
                <span className="font-display text-[14px] font-semibold text-[#F4F4F1]">RepoNight</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation"
                className="rounded-[4px] p-1 text-[#B0B0B8] hover:bg-[#1D1D22]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="space-y-0.5 p-2">
              {NAV_ITEMS.map((item) => {
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectSection(item.id)}
                    className={`relative flex w-full items-center gap-2.5 rounded-[4px] px-2.5 py-2 text-left text-[13px] font-medium ${
                      active ? "bg-[#1D1D22] text-[#F4F4F1]" : "text-[#B0B0B8]"
                    }`}
                  >
                    {active && (
                      <span className="absolute inset-y-1.5 left-0 w-[2px] rounded-r bg-[#E8A23B]" />
                    )}
                    <span className={active ? "text-[#E8A23B]" : "text-[#83838F]"}>{item.icon}</span>
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Slim 48px Command Bar */}
        <header className="flex h-[48px] shrink-0 items-center justify-between gap-3 border-b border-[#27272D] bg-[#111114] px-4 lg:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-[4px] border border-[#27272D] bg-[#16161A] p-1.5 text-[#F4F4F1] lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>

            <SignalTag
              label={
                apiError
                  ? "API OFFLINE"
                  : health
                    ? `API ${health.status.toUpperCase()}`
                    : "CONNECTING"
              }
              tone={apiError ? "fail" : health?.status === "ok" ? "ok" : "warn"}
              dot
            />

            <span className="hidden h-3.5 w-px bg-[#27272D] sm:inline-block" />

            <span className="hidden truncate font-mono text-[12px] text-[#B0B0B8] sm:inline">
              {selectedRepo?.fullName ?? (apiError ? "—" : "No repository connected")}
            </span>

            {health && (
              <span className="hidden font-mono text-[11px] text-[#83838F] xl:inline">
                Node {health.nodeVersion} · v{health.version}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <div className="hidden md:block">
              <SignalTag
                label={topState.label}
                tone={topState.tone}
                dot
                pulse={topState.pulse}
              />
            </div>
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#27272D] bg-[#16161A] px-2.5 py-1 text-[12px] font-medium text-[#F4F4F1] transition-colors duration-100 hover:border-[#3A3A44] hover:bg-[#1D1D22] disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 lg:px-8">
          {apiError && (
            <div
              role="alert"
              className="mb-6 flex flex-col gap-2 rounded-[6px] border border-[#E35D56]/40 bg-[#2B1413] px-4 py-3 text-[12px] text-[#F2938E] sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <strong className="font-semibold text-[#F4F4F1]">Backend API Unavailable:</strong>{" "}
                {apiError}
              </div>
              <button
                type="button"
                onClick={() => void loadAll()}
                className="shrink-0 self-start rounded-[4px] border border-[#E35D56]/40 bg-[#0C0C0E]/50 px-2.5 py-1 font-mono text-[11px] text-[#F2938E] hover:bg-[#0C0C0E]/80 sm:self-auto"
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
              reports={reports}
              selectedRepo={selectedRepo}
              runtimeSettings={runtimeSettings}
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
              runtimeSettings={runtimeSettings}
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
          {section === "settings" && (
            <SettingsSection
              health={health}
              apiError={apiError}
              runtimeSettings={runtimeSettings}
              onSettingsUpdated={setRuntimeSettings}
            />
          )}
        </main>
      </div>
    </div>
  );
}

export default App;
