import { useCallback, useEffect, useState } from "react";
import {
  FileText,
  FolderGit2,
  LayoutDashboard,
  Menu,
  MoonStar,
  RefreshCw,
  SlidersHorizontal,
  X
} from "lucide-react";
import { apiClient } from "./api";
import { ControlCenterSection } from "./components/ControlCenterSection";
import { DashboardSection } from "./components/DashboardSection";
import { MorningReportSection } from "./components/MorningReportSection";
import { RepositoriesSection } from "./components/RepositoriesSection";
import { StatusBadge } from "./components/StatusBadge";
import type {
  DashboardSnapshot,
  EnvironmentHealthStatus,
  MorningReport,
  NavSection,
  NightShiftsResponse
} from "./types";

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: React.ReactNode }> = [
  { id: "dashboard", label: "Dashboard", icon: <LayoutDashboard className="h-4 w-4" /> },
  { id: "repositories", label: "Repositories", icon: <FolderGit2 className="h-4 w-4" /> },
  {
    id: "control-center",
    label: "Control Center",
    icon: <SlidersHorizontal className="h-4 w-4" />
  },
  { id: "morning-report", label: "Morning Report", icon: <FileText className="h-4 w-4" /> }
];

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
    } catch (error) {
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

  return (
    <div className="flex min-h-screen bg-[#060913] text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-800/80 bg-[#080d1a] lg:flex">
        <div className="flex h-14 items-center gap-2.5 border-b border-slate-800/80 px-5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-cyan-500/40 bg-cyan-500/10 text-cyan-300">
            <MoonStar className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight text-slate-100">RepoNight</div>
            <div className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
              Omega + Tirion + Sonar
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {NAV_ITEMS.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectSection(item.id)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium transition ${
                  active
                    ? "border border-blue-500/40 bg-blue-500/15 text-cyan-200"
                    : "border border-transparent text-slate-400 hover:bg-slate-900/70 hover:text-slate-200"
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-800/80 p-4 text-xs">
          <div className="flex items-center justify-between text-slate-400">
            <span>Safety Mode</span>
            <StatusBadge label="PR REVIEW ONLY" tone="purple" />
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
            Never auto-merges or edits default branches. Isolated branches + passing tests +
            SonarQube quality gate required.
          </p>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-50 flex w-64 flex-col border-r border-slate-800 bg-[#080d1a]">
            <div className="flex h-14 items-center justify-between border-b border-slate-800 px-4">
              <span className="text-sm font-semibold text-slate-100">RepoNight</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-md p-1 text-slate-400 hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="space-y-1 p-3">
              {NAV_ITEMS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectSection(item.id)}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium ${
                    section === item.id
                      ? "bg-blue-500/15 text-cyan-200"
                      : "text-slate-400 hover:bg-slate-900"
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-between border-b border-slate-800/80 bg-[#080d1a]/80 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-md border border-slate-800 p-1.5 text-slate-300 lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 font-mono text-xs text-slate-400">
              <span>API</span>
              <StatusBadge
                label={apiError ? "OFFLINE" : health ? health.status.toUpperCase() : "LOADING"}
                tone={apiError ? "red" : health?.status === "ok" ? "cyan" : "amber"}
              />
              {health && (
                <span className="hidden text-slate-500 sm:inline">
                  Node {health.nodeVersion} · v{health.version}
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:border-cyan-500/50 hover:text-cyan-200 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">
          {apiError && (
            <div className="mb-6 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
              <strong>Backend API Unavailable:</strong> {apiError} — start the API server with{" "}
              <code>npm run dev:api</code> to load live telemetry.
            </div>
          )}

          {section === "dashboard" && (
            <DashboardSection snapshot={snapshot} health={health} onNavigate={setSection} />
          )}
          {section === "repositories" && (
            <RepositoriesSection
              repositories={snapshot?.repositories ?? []}
              health={health}
              onRefresh={loadAll}
            />
          )}
          {section === "control-center" && (
            <ControlCenterSection
              repositories={snapshot?.repositories ?? []}
              runs={nightShifts.runs}
              agents={nightShifts.agents}
              safetyPolicy={nightShifts.safetyPolicy}
            />
          )}
          {section === "morning-report" && <MorningReportSection reports={reports} />}
        </main>
      </div>
    </div>
  );
}

export default App;
