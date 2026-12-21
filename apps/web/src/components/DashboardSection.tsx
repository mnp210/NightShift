import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  GitBranch,
  GitPullRequest,
  ShieldCheck,
  XCircle
} from "lucide-react";
import type { DashboardSnapshot, EnvironmentHealthStatus } from "../types";
import { StatusBadge } from "./StatusBadge";

interface DashboardSectionProps {
  snapshot: DashboardSnapshot | null;
  health: EnvironmentHealthStatus | null;
  onNavigate: (section: "repositories" | "control-center" | "morning-report") => void;
}

export function DashboardSection({ snapshot, health, onNavigate }: DashboardSectionProps) {
  const totals = snapshot?.totals ?? {
    connectedRepositories: 0,
    issuesDiscovered: 0,
    fixesProposed: 0,
    testsPassed: 0,
    testsFailed: 0,
    pendingPullRequests: 0
  };
  const latestRun = snapshot?.latestRun ?? null;
  const recentRuns = snapshot?.recentRuns ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-100">
            Operations Dashboard
          </h1>
          <p className="text-sm text-slate-400">
            Live repository telemetry, Night Shift execution state, and SonarQube quality gate status.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate("repositories")}
            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-500/50 hover:text-cyan-200"
          >
            Manage Repositories
          </button>
          <button
            type="button"
            onClick={() => onNavigate("control-center")}
            className="rounded-lg border border-blue-500/50 bg-blue-600/20 px-3 py-1.5 text-xs font-medium text-blue-200 transition hover:bg-blue-600/30"
          >
            Open Control Center
          </button>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          title="Connected Repositories"
          value={String(totals.connectedRepositories)}
          subtitle="GitHub + SonarQube mapped"
          icon={<GitBranch className="h-4 w-4 text-cyan-400" />}
        />
        <MetricCard
          title="Latest Night Shift"
          value={latestRun ? latestRun.status.toUpperCase() : "NO RUNS"}
          subtitle={latestRun ? latestRun.repositoryFullName : "Awaiting first Night Shift"}
          icon={<Activity className="h-4 w-4 text-blue-400" />}
        />
        <MetricCard
          title="Issues / Proposed Fixes"
          value={`${totals.issuesDiscovered} / ${totals.fixesProposed}`}
          subtitle="Discovered vs. isolated branch fixes"
          icon={<AlertTriangle className="h-4 w-4 text-violet-400" />}
        />
        <MetricCard
          title="Pending Pull Requests"
          value={String(totals.pendingPullRequests)}
          subtitle="Human review required before merge"
          icon={<GitPullRequest className="h-4 w-4 text-cyan-400" />}
        />
      </div>

      {/* Verification & Quality Row */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-800/90 bg-[#0b1120] p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Automated Test Results
            </span>
            <StatusBadge
              label={
                totals.testsPassed + totals.testsFailed === 0
                  ? "NO EXECUTIONS"
                  : `${totals.testsPassed} PASSED`
              }
              tone={totals.testsFailed > 0 ? "amber" : "neutral"}
            />
          </div>
          <div className="mt-4 flex items-baseline gap-6 font-mono">
            <div>
              <div className="text-2xl font-semibold text-emerald-400">{totals.testsPassed}</div>
              <div className="text-xs text-slate-500">Tests Passed</div>
            </div>
            <div>
              <div className="text-2xl font-semibold text-rose-400">{totals.testsFailed}</div>
              <div className="text-xs text-slate-500">Tests Failed</div>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-[#0b1120] p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              SonarQube Quality Gate
            </span>
            <ShieldCheck className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-4 flex items-center justify-between">
            <div className="font-mono text-2xl font-semibold text-slate-200">
              {latestRun?.qualityGateStatus ?? "NOT_EVALUATED"}
            </div>
            <StatusBadge
              label={
                health?.credentials.sonarQubeConfigured ? "TOKEN CONFIGURED" : "TOKEN MISSING"
              }
              tone={health?.credentials.sonarQubeConfigured ? "cyan" : "amber"}
            />
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Host: <span className="font-mono text-slate-400">{health?.credentials.sonarQubeHostUrl ?? "https://sonarcloud.io"}</span>
          </p>
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-[#0b1120] p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Runtime & Toolchain Readiness
            </span>
            <StatusBadge
              label={health?.status === "ok" ? "CORE READY" : "CHECK SETUP"}
              tone={health?.status === "ok" ? "cyan" : "amber"}
            />
          </div>
          <div className="mt-3 space-y-2 text-xs">
            <ProbeRow
              name="Omega Core / SDK / Memory"
              ready={Boolean(
                health?.omega.coreLoaded && health?.omega.sdkLoaded && health?.omega.memoryLoaded
              )}
              detail={health?.omega.coreLoaded ? "Packages loaded" : "Not verified"}
            />
            <ProbeRow
              name="Git CLI"
              ready={Boolean(health?.tools.git.available)}
              detail={health?.tools.git.version ?? health?.tools.git.details ?? "Unknown"}
            />
            <ProbeRow
              name="Tirion CLI (Sonar)"
              ready={Boolean(health?.tools.tirion.available)}
              detail={
                health?.tools.tirion.available
                  ? health.tools.tirion.version ?? "Installed"
                  : "Not installed on PATH"
              }
            />
          </div>
        </div>
      </div>

      {/* Recent Execution History */}
      <div className="rounded-xl border border-slate-800/90 bg-[#0b1120]">
        <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-3">
          <h2 className="text-sm font-medium text-slate-200">Recent Night Shift Executions</h2>
          <button
            type="button"
            onClick={() => onNavigate("morning-report")}
            className="text-xs font-medium text-cyan-400 hover:text-cyan-300"
          >
            View Morning Reports
          </button>
        </div>

        {recentRuns.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <p className="text-sm font-medium text-slate-300">No Night Shift runs recorded yet</p>
            <p className="mt-1 text-xs text-slate-500">
              Execution history populates strictly from genuine Omega workflow runs stored in{" "}
              <code className="text-slate-400">runs/</code>.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800/80 bg-slate-950/40 text-slate-400">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Run ID</th>
                  <th className="px-4 py-2.5 font-medium">Repository</th>
                  <th className="px-4 py-2.5 font-medium">Branch</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Issues / Fixes</th>
                  <th className="px-4 py-2.5 font-medium">Quality Gate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono">
                {recentRuns.map((run) => (
                  <tr key={run.id} className="hover:bg-slate-900/40">
                    <td className="px-4 py-2.5 text-slate-300">{run.id}</td>
                    <td className="px-4 py-2.5 text-slate-200">{run.repositoryFullName}</td>
                    <td className="px-4 py-2.5 text-cyan-300">{run.branchName}</td>
                    <td className="px-4 py-2.5">
                      <StatusBadge label={run.status.toUpperCase()} tone="blue" />
                    </td>
                    <td className="px-4 py-2.5 text-slate-300">
                      {run.issuesDiscovered} / {run.fixesProposed}
                    </td>
                    <td className="px-4 py-2.5 text-slate-300">{run.qualityGateStatus}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function MetricCard({
  title,
  value,
  subtitle,
  icon
}: {
  title: string;
  value: string;
  subtitle: string;
  icon: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-slate-800/90 bg-[#0b1120] p-4">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-slate-400">{title}</span>
        {icon}
      </div>
      <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-100">
        {value}
      </div>
      <div className="mt-1 text-xs text-slate-500">{subtitle}</div>
    </div>
  );
}

function ProbeRow({ name, ready, detail }: { name: string; ready: boolean; detail: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-1.5 text-slate-300">
        {ready ? (
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
        ) : (
          <XCircle className="h-3.5 w-3.5 text-amber-400" />
        )}
        <span>{name}</span>
      </div>
      <span className="truncate font-mono text-[11px] text-slate-400">{detail}</span>
    </div>
  );
}
