import {
  ArrowRight,
  CheckCircle2,
  Clock,
  GitBranch,
  ShieldCheck,
  XCircle
} from "lucide-react";
import type {
  AgentActivityEvent,
  AgentDescriptor,
  DashboardSnapshot,
  EnvironmentHealthStatus,
  NavSection,
  NightShiftRun,
  RepositoryConnection
} from "../types";
import { StatusBadge, type BadgeTone } from "./StatusBadge";

interface DashboardSectionProps {
  snapshot: DashboardSnapshot | null;
  health: EnvironmentHealthStatus | null;
  agents: AgentDescriptor[];
  runs: NightShiftRun[];
  selectedRepo: RepositoryConnection | null;
  loading: boolean;
  apiError: string | null;
  onNavigate: (section: NavSection) => void;
  onOpenReport: (reportId: string | undefined) => void;
}

const DEFAULT_AGENT_ORDER: Array<{ role: AgentDescriptor["role"]; label: string }> = [
  { role: "scout", label: "Scout" },
  { role: "analyst", label: "Analyst" },
  { role: "coding", label: "Coding Worker" },
  { role: "testing", label: "Testing Agent" },
  { role: "quality", label: "Quality Agent" },
  { role: "reporter", label: "Reporter" }
];

function formatDuration(startIso?: string, endIso?: string): string {
  if (!startIso) return "—";
  const start = Date.parse(startIso);
  const end = endIso ? Date.parse(endIso) : Date.now();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return "—";
  const totalSeconds = Math.round((end - start) / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m ${secs}s`;
}

function formatTimestamp(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function mapRunTone(status: string | undefined): BadgeTone {
  switch (status) {
    case "completed":
      return "green";
    case "running":
      return "cyan";
    case "recovering":
    case "stopped":
      return "amber";
    case "failed":
      return "red";
    case "queued":
      return "blue";
    default:
      return "neutral";
  }
}

function mapAgentTone(status: string): BadgeTone {
  switch (status) {
    case "succeeded":
      return "green";
    case "running":
      return "cyan";
    case "failed":
      return "red";
    case "skipped":
    case "stopped":
      return "amber";
    case "pending":
      return "blue";
    default:
      return "neutral";
  }
}

export function DashboardSection({
  snapshot,
  health,
  agents,
  runs,
  selectedRepo,
  loading,
  apiError,
  onNavigate,
  onOpenReport
}: DashboardSectionProps) {
  const unavailable = Boolean(apiError) && !snapshot;
  const sortedRuns = [...runs].sort(
    (a, b) => (Date.parse(b.startedAt) || 0) - (Date.parse(a.startedAt) || 0)
  );
  const latestRun =
    sortedRuns.find(
      (r) => r.status === "running" || r.status === "queued" || r.status === "recovering"
    ) ??
    sortedRuns[0] ??
    snapshot?.latestRun ??
    null;
  const latestReport = snapshot?.latestReport ?? null;
  const recentRuns = [...(snapshot?.recentRuns ?? runs)]
    .sort((a, b) => (Date.parse(b.startedAt) || 0) - (Date.parse(a.startedAt) || 0))
    .slice(0, 8);
  const totals = snapshot?.totals;

  const discovered = unavailable ? "—" : String(latestReport?.issuesDiscoveredCount ?? totals?.issuesDiscovered ?? 0);
  const attempted = unavailable ? "—" : String(latestReport?.changesAttempted ?? (latestRun ? latestRun.fixesProposed : 0));
  const verified = unavailable ? "—" : String(latestReport?.issuesFixedCount ?? 0);
  const rejected = unavailable ? "—" : String(latestReport?.issuesRejected ?? 0);
  const testsPassed = unavailable ? "—" : String(totals?.testsPassed ?? 0);
  const testsFailed = unavailable ? "—" : String(totals?.testsFailed ?? 0);
  const pendingReviews = unavailable
    ? "—"
    : String(latestReport?.humanInterventionRequired.length ?? totals?.pendingPullRequests ?? 0);

  const activities: AgentActivityEvent[] = latestRun?.activities ?? [];
  const roleStates = DEFAULT_AGENT_ORDER.map(({ role, label }) => {
    const desc = agents.find((a) => a.role === role);
    const matching = activities.filter((ev) => ev.agent === role);
    const latestEvent = matching[matching.length - 1] ?? null;
    const status = latestEvent?.status ?? "idle";
    return {
      role,
      label: desc?.name ?? label,
      status,
      message: latestEvent?.message ?? (latestRun ? "No activity recorded" : "Awaiting run"),
      timestamp: latestEvent?.timestamp
    };
  });

  const activeAgentLabel =
    roleStates.find((r) => r.status === "running")?.label ??
    roleStates.filter((r) => r.status !== "idle").slice(-1)[0]?.label ??
    "—";

  const timelineEvents = activities.slice(-8);

  return (
    <div className="space-y-5">
      {/* Header Row */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-[20px] font-semibold leading-[28px] tracking-[-0.4px] text-[#F1F5F9]">
            Operations Overview
          </h1>
          <p className="text-[13px] text-[#94A3B8]">
            Your codebase gets a maintenance team while you sleep.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate("repositories")}
            className="rounded-[6px] border border-[#232B3B] bg-[#151A25] px-3 py-1.5 text-[12px] font-medium text-[#E2E8F0] transition-colors duration-100 hover:border-[#334155] hover:bg-[#1B2230]"
          >
            Repositories
          </button>
          <button
            type="button"
            onClick={() => onNavigate("control-center")}
            className="rounded-[6px] bg-[#22D3EE] px-3 py-1.5 text-[12px] font-semibold text-[#042F38] transition-colors duration-100 hover:bg-[#67E8F9]"
          >
            Open Control Center
          </button>
        </div>
      </div>

      {/* Primary Focal Area: Active / Latest Night Shift Summary */}
      <section className="rounded-[8px] border border-[#232B3B] bg-[#151A25]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#232B3B] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="text-[14px] font-semibold text-[#F1F5F9]">
              {latestRun ? "Latest Night Shift" : "No Night Shift Recorded"}
            </span>
            <StatusBadge
              label={unavailable ? "UNAVAILABLE" : latestRun ? latestRun.status.toUpperCase() : "IDLE"}
              tone={unavailable ? "red" : mapRunTone(latestRun?.status)}
              dot
            />
            {latestRun && (
              <span className="hidden truncate font-mono text-[12px] text-[#7C8B9E] sm:inline">
                {latestRun.id}
              </span>
            )}
          </div>
          {latestRun?.reportId && (
            <button
              type="button"
              onClick={() => onOpenReport(latestRun.reportId)}
              className="inline-flex items-center gap-1 text-[12px] font-medium text-[#22D3EE] hover:text-[#67E8F9]"
            >
              View Morning Report
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-px bg-[#232B3B] sm:grid-cols-3 lg:grid-cols-6">
          <SummaryCell
            label="Repository"
            value={latestRun?.repositoryFullName ?? selectedRepo?.fullName ?? "—"}
            mono
          />
          <SummaryCell
            label="Maintenance Branch"
            value={latestRun?.branchName ?? "—"}
            mono
            accent
          />
          <SummaryCell
            label="Start Time"
            value={formatTimestamp(latestRun?.startedAt)}
            mono
          />
          <SummaryCell
            label="Elapsed / Duration"
            value={formatDuration(latestRun?.startedAt, latestRun?.finishedAt)}
            mono
          />
          <SummaryCell
            label="Current Agent"
            value={activeAgentLabel}
          />
          <SummaryCell
            label="Checkpoint"
            value={
              latestRun?.checkpoint
                ? `step ${latestRun.checkpoint.superstep} (${latestRun.checkpoint.phase})`
                : "—"
            }
            mono
          />
        </div>
      </section>

      {/* 7-Cell Performance Metrics Strip */}
      <section className="overflow-hidden rounded-[8px] border border-[#232B3B] bg-[#232B3B]">
        <div className="grid grid-cols-2 gap-px sm:grid-cols-4 lg:grid-cols-7">
          <MetricCell label="Issues Discovered" value={discovered} />
          <MetricCell label="Fixes Attempted" value={attempted} />
          <MetricCell
            label="Fixes Verified"
            value={verified}
            valueClass={verified !== "0" && verified !== "—" ? "text-[#34D399]" : "text-[#F1F5F9]"}
          />
          <MetricCell
            label="Rejected / Blocked"
            value={rejected}
            valueClass={rejected !== "0" && rejected !== "—" ? "text-[#F87171]" : "text-[#F1F5F9]"}
          />
          <MetricCell
            label="Tests Passed"
            value={testsPassed}
            valueClass={testsPassed !== "0" && testsPassed !== "—" ? "text-[#34D399]" : "text-[#F1F5F9]"}
          />
          <MetricCell
            label="Tests Failed"
            value={testsFailed}
            valueClass={testsFailed !== "0" && testsFailed !== "—" ? "text-[#F87171]" : "text-[#F1F5F9]"}
          />
          <MetricCell
            label="Pending Reviews"
            value={pendingReviews}
            valueClass={
              pendingReviews !== "0" && pendingReviews !== "—" ? "text-[#FBBF24]" : "text-[#F1F5F9]"
            }
          />
        </div>
      </section>

      {/* 6-Role Connected Agent Workflow */}
      <section className="rounded-[8px] border border-[#232B3B] bg-[#151A25] p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[14px] font-semibold text-[#F1F5F9]">Agent Pipeline Activity</h2>
          <span className="font-mono text-[12px] text-[#7C8B9E]">6 roles · Omega workflow</span>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {roleStates.map((role, index) => (
            <div
              key={role.role}
              className={`flex flex-col justify-between rounded-[6px] border p-3 ${
                role.status === "running"
                  ? "border-[#22D3EE]/50 bg-[#0E3A47]/25"
                  : role.status === "failed"
                    ? "border-[#F87171]/40 bg-[#331419]/40"
                    : role.status === "succeeded"
                      ? "border-[#34D399]/30 bg-[#0B2E26]/30"
                      : "border-[#232B3B] bg-[#10141D]"
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] text-[#7C8B9E]">0{index + 1}</span>
                  <StatusBadge label={role.status.toUpperCase()} tone={mapAgentTone(role.status)} />
                </div>
                <div className="mt-2 text-[13px] font-semibold text-[#F1F5F9]">{role.label}</div>
                <p className="mt-1 line-clamp-2 text-[12px] leading-[16px] text-[#94A3B8]">
                  {role.message}
                </p>
              </div>
              <div className="mt-2.5 font-mono text-[11px] text-[#7C8B9E]">
                {role.timestamp ? formatTimestamp(role.timestamp).slice(11, 20) : "—"}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Timeline + Repository Health */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section className="rounded-[8px] border border-[#232B3B] bg-[#151A25] lg:col-span-7">
          <div className="flex items-center justify-between border-b border-[#232B3B] px-4 py-3">
            <h2 className="text-[14px] font-semibold text-[#F1F5F9]">Execution Timeline</h2>
            <Clock className="h-4 w-4 text-[#7C8B9E]" />
          </div>
          {loading && !latestRun ? (
            <div className="p-4">
              <div className="h-32 animate-pulse rounded-[6px] border border-[#232B3B] bg-[#1B2230]" />
            </div>
          ) : timelineEvents.length === 0 ? (
            <div className="px-4 py-8 text-center text-[12px] text-[#7C8B9E]">
              {unavailable
                ? "Execution timeline unavailable while the backend API is offline."
                : "No execution events recorded yet. Start a Night Shift from the Control Center."}
            </div>
          ) : (
            <ol className="divide-y divide-[#232B3B]">
              {timelineEvents.map((ev) => (
                <li key={ev.id} className="flex items-start justify-between gap-3 px-4 py-2.5 text-[12px]">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span className="mt-0.5 shrink-0 font-mono text-[#7C8B9E]">
                      {ev.timestamp.slice(11, 19)}
                    </span>
                    <div className="min-w-0">
                      <span className="mr-2 font-mono text-[11px] uppercase text-[#22D3EE]">
                        {ev.agent}
                      </span>
                      <span className="text-[#E2E8F0]">{ev.message}</span>
                    </div>
                  </div>
                  <StatusBadge label={ev.status.toUpperCase()} tone={mapAgentTone(ev.status)} />
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="rounded-[8px] border border-[#232B3B] bg-[#151A25] lg:col-span-5">
          <div className="flex items-center justify-between border-b border-[#232B3B] px-4 py-3">
            <h2 className="text-[14px] font-semibold text-[#F1F5F9]">Repository Health</h2>
            <ShieldCheck className="h-4 w-4 text-[#22D3EE]" />
          </div>
          <div className="divide-y divide-[#232B3B] px-4 text-[12px]">
            <HealthRow
              label="GitHub Connectivity"
              ok={Boolean(health?.credentials.githubConfigured)}
              value={
                unavailable
                  ? "API OFFLINE"
                  : health?.credentials.githubConfigured
                    ? "TOKEN CONFIGURED"
                    : "NOT CONFIGURED"
              }
            />
            <HealthRow
              label="SonarQube Connectivity"
              ok={Boolean(health?.credentials.sonarQubeConfigured)}
              value={
                unavailable
                  ? "API OFFLINE"
                  : health?.credentials.sonarQubeConfigured
                    ? "CONFIGURED"
                    : "NOT CONFIGURED"
              }
            />
            <HealthRow
              label="Quality Gate"
              ok={
                latestRun?.qualityGateStatus === "OK" &&
                latestReport?.sonarQubeGateBranchScoped !== false
              }
              value={
                latestRun?.qualityGateStatus
                  ? latestReport?.sonarQubeGateBranchScoped === false
                    ? `${latestRun.qualityGateStatus} (main baseline only)`
                    : latestRun.qualityGateStatus
                  : "NOT_EVALUATED"
              }
            />
            <div className="flex items-center justify-between gap-2 py-2.5">
              <span className="text-[#94A3B8]">Default Branch</span>
              <span className="flex items-center gap-1 font-mono text-[#E2E8F0]">
                <GitBranch className="h-3.5 w-3.5 text-[#7C8B9E]" />
                {selectedRepo?.defaultBranch ?? "—"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 py-2.5">
              <span className="text-[#94A3B8]">Active Maintenance Branch</span>
              <span className="max-w-[210px] truncate font-mono text-[#67E8F9]">
                {latestRun?.branchName ?? "—"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 py-2.5">
              <span className="text-[#94A3B8]">Tirion CLI</span>
              <span className="truncate font-mono text-[#E2E8F0]">
                {unavailable
                  ? "—"
                  : health?.tools.tirion.available
                    ? (health.tools.tirion.version?.replace(/^tirion\s+/i, "") ?? "Installed")
                    : "Missing"}
              </span>
            </div>
          </div>
        </section>
      </div>

      {/* Recent Executions Table */}
      <section className="overflow-hidden rounded-[8px] border border-[#232B3B] bg-[#151A25]">
        <div className="flex items-center justify-between border-b border-[#232B3B] px-4 py-3">
          <h2 className="text-[14px] font-semibold text-[#F1F5F9]">Recent Executions</h2>
          <button
            type="button"
            onClick={() => onNavigate("morning-report")}
            className="text-[12px] font-medium text-[#22D3EE] hover:text-[#67E8F9]"
          >
            All Morning Reports
          </button>
        </div>

        {recentRuns.length === 0 ? (
          <div className="px-4 py-10 text-center text-[12px] text-[#7C8B9E]">
            {unavailable
              ? "Execution history unavailable while the backend API is offline."
              : "No Night Shift runs recorded yet. Runs appear strictly from genuine Omega executions."}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12px]">
              <thead className="border-b border-[#232B3B] bg-[#10141D] text-[#7C8B9E]">
                <tr>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Run ID</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Repository</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Start Time</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Duration</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Discovered</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Tests (P/F)</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#232B3B] font-mono">
                {recentRuns.map((run) => (
                  <tr
                    key={run.id}
                    onClick={() => onOpenReport(run.reportId)}
                    className="cursor-pointer transition-colors duration-100 hover:bg-[#1B2230]"
                  >
                    <td className="px-4 py-2.5 text-[#67E8F9]">{run.id}</td>
                    <td className="px-4 py-2.5 text-[#F1F5F9]">{run.repositoryFullName}</td>
                    <td className="px-4 py-2.5 text-[#94A3B8]">{formatTimestamp(run.startedAt)}</td>
                    <td className="px-4 py-2.5 text-[#E2E8F0]">
                      {formatDuration(run.startedAt, run.finishedAt)}
                    </td>
                    <td className="px-4 py-2.5 text-[#E2E8F0]">{run.issuesDiscovered}</td>
                    <td className="px-4 py-2.5 text-[#E2E8F0]">
                      {run.testsPassed} / {run.testsFailed}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge
                        label={run.status.toUpperCase()}
                        tone={mapRunTone(run.status)}
                        dot
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function SummaryCell({
  label,
  value,
  mono,
  accent
}: {
  label: string;
  value: string;
  mono?: boolean;
  accent?: boolean;
}) {
  return (
    <div className="min-w-0 bg-[#151A25] px-4 py-3">
      <div className="text-[11px] font-medium text-[#7C8B9E]">{label}</div>
      <div
        title={value}
        className={`mt-1 truncate text-[12px] ${mono ? "font-mono" : "font-medium"} ${
          accent ? "text-[#67E8F9]" : "text-[#F1F5F9]"
        }`}
      >
        {value}
      </div>
    </div>
  );
}

function MetricCell({
  label,
  value,
  valueClass = "text-[#F1F5F9]"
}: {
  label: string;
  value: string;
  valueClass?: string;
}) {
  return (
    <div className="bg-[#151A25] px-4 py-3">
      <div className="text-[11px] font-medium text-[#7C8B9E]">{label}</div>
      <div className={`mt-1 font-mono text-[22px] font-semibold leading-[28px] tracking-[-0.4px] ${valueClass}`}>
        {value}
      </div>
    </div>
  );
}

function HealthRow({ label, ok, value }: { label: string; ok: boolean; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2 py-2.5">
      <span className="flex items-center gap-1.5 text-[#94A3B8]">
        {ok ? (
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#34D399]" />
        ) : (
          <XCircle className="h-3.5 w-3.5 shrink-0 text-[#FBBF24]" />
        )}
        {label}
      </span>
      <span className="truncate font-mono text-[12px] text-[#E2E8F0]">{value}</span>
    </div>
  );
}
