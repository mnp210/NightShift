import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  Circle,
  GitBranch,
  Loader2,
  Minus,
  ShieldCheck,
  X,
  XCircle
} from "lucide-react";
import type {
  AgentActivityEvent,
  AgentDescriptor,
  DashboardSnapshot,
  EnvironmentHealthStatus,
  MorningReport,
  NavSection,
  NightShiftRun,
  RepositoryConnection,
  RuntimeSettingsResponse
} from "../types";
import {
  BandHeading,
  DiagnosticDisclosure,
  ProgressBar,
  SignalTag,
  type SignalTone
} from "./ui";
import { splitDiagnosticText } from "./diagnostics";

interface DashboardSectionProps {
  snapshot: DashboardSnapshot | null;
  health: EnvironmentHealthStatus | null;
  agents: AgentDescriptor[];
  runs: NightShiftRun[];
  reports: MorningReport[];
  selectedRepo: RepositoryConnection | null;
  runtimeSettings?: RuntimeSettingsResponse | null;
  loading: boolean;
  apiError: string | null;
  onNavigate: (section: NavSection) => void;
  onOpenReport: (reportId: string | undefined) => void;
}

const PIPELINE_STEPS: Array<{ role: AgentDescriptor["role"]; label: string; job: string }> = [
  { role: "scout", label: "Scout", job: "Discover issues" },
  { role: "analyst", label: "Analyst", job: "Assess risk" },
  { role: "coding", label: "Coding", job: "Tirion patch" },
  { role: "testing", label: "Testing", job: "Verify suite" },
  { role: "quality", label: "Quality", job: "Gate check" },
  { role: "reporter", label: "Reporter", job: "Audit report" }
];

const TOTAL_STEPS = 9;

function formatRemaining(deadlineAt: string | undefined): string {
  if (!deadlineAt) return "—";
  const ms = Date.parse(deadlineAt) - Date.now();
  if (!Number.isFinite(ms)) return "—";
  const clamped = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}m ${String(secs).padStart(2, "0")}s`;
}

function isLiveStatus(status: string | undefined): boolean {
  return status === "running" || status === "queued" || status === "recovering";
}

function runTone(status: string | undefined): SignalTone {
  switch (status) {
    case "completed":
      return "ok";
    case "running":
      return "accent";
    case "recovering":
    case "stopped":
    case "timed_out":
      return "warn";
    case "failed":
      return "fail";
    case "queued":
      return "info";
    default:
      return "neutral";
  }
}

function agentTone(status: string): SignalTone {
  switch (status) {
    case "succeeded":
      return "ok";
    case "running":
      return "accent";
    case "failed":
      return "fail";
    case "skipped":
    case "stopped":
      return "warn";
    case "pending":
      return "info";
    default:
      return "neutral";
  }
}

function formatDuration(startIso?: string, endIso?: string): string {
  if (!startIso) return "—";
  const start = Date.parse(startIso);
  const end = endIso ? Date.parse(endIso) : Date.now();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return "—";
  const secs = Math.round((end - start) / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  return mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m ${secs % 60}s`;
}

function formatUtc(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export function DashboardSection({
  snapshot,
  health,
  agents,
  runs,
  reports,
  selectedRepo,
  runtimeSettings,
  loading,
  apiError,
  onNavigate,
  onOpenReport
}: DashboardSectionProps) {
  const unavailable = Boolean(apiError) && !snapshot;
  const sortedRuns = [...(runs.length > 0 ? runs : (snapshot?.recentRuns ?? []))].sort(
    (a, b) => (Date.parse(b.startedAt) || 0) - (Date.parse(a.startedAt) || 0)
  );
  const activeRun = sortedRuns.find((r) => isLiveStatus(r.status)) ?? null;
  const focusRun = activeRun ?? sortedRuns[0] ?? snapshot?.latestRun ?? null;
  const focusIsLive = Boolean(focusRun && isLiveStatus(focusRun.status));

  // Strict run-to-report pairing: never mix counts across different executions.
  const matchedReport = focusRun
    ? (reports.find((r) => r.runId === focusRun.id || r.id === focusRun.reportId) ?? null)
    : null;

  const discovered = unavailable
    ? "—"
    : String(matchedReport?.issuesDiscoveredCount ?? focusRun?.issuesDiscovered ?? 0);
  const attempted = unavailable
    ? "—"
    : String(matchedReport?.changesAttempted ?? focusRun?.fixesProposed ?? 0);
  const verified = unavailable ? "—" : String(matchedReport?.issuesFixedCount ?? 0);
  const rejected = unavailable ? "—" : String(matchedReport?.issuesRejected ?? 0);
  const testsPassed = unavailable ? 0 : (focusRun?.testsPassed ?? 0);
  const testsFailed = unavailable ? 0 : (focusRun?.testsFailed ?? 0);
  const totalTests = testsPassed + testsFailed;
  const pendingReview = unavailable
    ? "—"
    : String(matchedReport?.humanInterventionRequired.length ?? focusRun?.pendingPullRequests ?? 0);

  const completedSteps = focusRun?.checkpoint?.completedNodeIds.length ?? 0;
  const activities: AgentActivityEvent[] = focusRun?.activities ?? [];

  const stages = PIPELINE_STEPS.map(({ role, label, job }) => {
    const desc = agents.find((a) => a.role === role);
    const matches = activities.filter((ev) => ev.agent === role);
    const last = matches[matches.length - 1] ?? null;
    const status = last?.status ?? "idle";
    return {
      role,
      label,
      fullName: desc?.name ?? label,
      job,
      status,
      message: last?.message ?? (focusRun ? job : "Standby"),
      timestamp: last?.timestamp
    };
  });

  const lastOrCurrentAgent =
    stages.find((s) => s.status === "running")?.fullName ??
    stages.filter((s) => s.status !== "idle").slice(-1)[0]?.fullName ??
    (activities[activities.length - 1]?.agent.toUpperCase() || "—");

  const timeline = activities.slice(-10).reverse();
  const recentRuns = sortedRuns.slice(0, 7);

  const heroLabel = unavailable
    ? "TELEMETRY UNAVAILABLE"
    : !focusRun
      ? "NO ACTIVE RUN"
      : focusIsLive
        ? "ACTIVE RUN"
        : focusRun.status === "completed"
          ? "LATEST COMPLETED RUN"
          : "LATEST RUN · HISTORICAL";

  const stripeColor = unavailable
    ? "bg-[#E35D56]"
    : focusIsLive
      ? "bg-[#E8A23B]"
      : focusRun?.status === "failed"
        ? "bg-[#E35D56]"
        : focusRun?.status === "completed"
          ? "bg-[#2FB886]"
          : "bg-[#3A3A44]";

  const omegaReady = Boolean(
    health?.omega.coreLoaded && health?.omega.sdkLoaded && health?.omega.memoryLoaded
  );

  return (
    <div className="space-y-9">
      {/* Top Editorial Header */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.1em] text-[#E8A23B]">
            Night Watch Operations
          </p>
          <h1 className="mt-1 font-display text-[26px] font-semibold leading-[32px] tracking-[-0.03em] text-[#F4F4F1]">
            Your codebase gets a maintenance team while you sleep.
          </h1>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate("repositories")}
            className="rounded-[4px] border border-[#27272D] bg-[#16161A] px-3 py-1.5 text-[12px] font-medium text-[#F4F4F1] transition-colors duration-100 hover:border-[#3A3A44] hover:bg-[#1D1D22]"
          >
            Repositories
          </button>
          <button
            type="button"
            onClick={() => onNavigate("control-center")}
            className="rounded-[4px] bg-[#E8A23B] px-3.5 py-1.5 text-[12px] font-semibold text-[#1A1205] transition-colors duration-100 hover:bg-[#F0B45A]"
          >
            Open Control Center
          </button>
        </div>
      </header>

      {/* Primary Focus: Latest Night Shift Hero Band (dot-grid architectural ground) */}
      <section
        aria-label="Latest Night Shift execution"
        className="rn-hero-ground relative overflow-hidden rounded-[6px] border border-[#27272D]"
      >
        <div aria-hidden="true" className={`h-[2px] w-full ${stripeColor}`} />

        <div className="p-5 lg:p-6">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-[#B0B0B8]">
                  {heroLabel}
                </span>
                <SignalTag
                  label={
                    unavailable ? "OFFLINE" : focusRun ? focusRun.status.toUpperCase() : "IDLE"
                  }
                  tone={unavailable ? "fail" : runTone(focusRun?.status)}
                  dot
                  pulse={focusIsLive}
                />
                {focusRun && (
                  <span className="font-mono text-[11px] text-[#83838F]">{focusRun.id}</span>
                )}
              </div>

              <div className="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-1.5">
                <h2 className="font-display text-[22px] font-semibold leading-[28px] tracking-[-0.02em] text-[#F4F4F1]">
                  {focusRun?.repositoryFullName ?? selectedRepo?.fullName ?? "No repository selected"}
                </h2>
                {focusRun && (
                  <span className="inline-flex items-center gap-1.5 font-mono text-[12px] text-[#E8A23B]">
                    <GitBranch className="h-3.5 w-3.5" />
                    {focusRun.branchName}
                  </span>
                )}
              </div>

              {focusRun?.errorMessage && (
                <div className="mt-3 max-w-3xl rounded-[4px] border border-[#E35D56]/35 bg-[#2B1413]/70 px-3 py-2">
                  <DiagnosticDisclosure
                    tone="fail"
                    label="Show storage / runtime error"
                    summary={splitDiagnosticText(focusRun.errorMessage, 115).summary}
                    detail={focusRun.errorMessage}
                  />
                </div>
              )}
            </div>

            <div className="flex shrink-0 flex-col items-start gap-3 sm:flex-row sm:items-center lg:flex-col lg:items-end">
              {focusRun && (
                <div>
                  <div className="mb-1 font-mono text-[10px] uppercase tracking-[0.08em] text-[#83838F] lg:text-right">
                    Workflow Steps
                  </div>
                  <ProgressBar
                    completed={completedSteps}
                    total={TOTAL_STEPS}
                    tone={
                      focusIsLive
                        ? "accent"
                        : focusRun.status === "failed"
                          ? "fail"
                          : focusRun.status === "completed"
                            ? "ok"
                            : "neutral"
                    }
                  />
                </div>
              )}

              {focusRun?.reportId && (
                <button
                  type="button"
                  onClick={() => onOpenReport(focusRun.reportId)}
                  className="inline-flex items-center gap-1 font-mono text-[12px] font-medium text-[#E8A23B] hover:text-[#F0B45A]"
                >
                  Open Report
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <dl className="mt-6 grid grid-cols-2 gap-x-8 gap-y-3 border-t border-[#27272D] pt-4 sm:grid-cols-4">
            <HeroStat
              label={focusIsLive ? "Current Agent" : "Last Executed Agent"}
              value={lastOrCurrentAgent}
            />
            <HeroStat label="Started" value={formatUtc(focusRun?.startedAt)} mono />
            <HeroStat
              label={focusIsLive ? "Elapsed" : "Duration"}
              value={formatDuration(focusRun?.startedAt, focusRun?.finishedAt)}
              mono
            />
            <HeroStat
              label={focusIsLive && focusRun?.deadlineAt ? "Remaining" : "Checkpoint"}
              value={
                focusIsLive && focusRun?.deadlineAt
                  ? formatRemaining(focusRun.deadlineAt)
                  : focusRun?.checkpoint
                    ? `step ${focusRun.checkpoint.superstep} · ${focusRun.checkpoint.phase}`
                    : "None persisted"
              }
              mono
            />
          </dl>
        </div>
      </section>

      {/* Connected Agent Orchestration Pipeline (Taste diagram-style horizontal flow) */}
      <section aria-label="Agent orchestration pipeline">
        <BandHeading
          title="Agent Orchestration"
          meta="Scout → Analyst → Coding → Testing → Quality → Reporter"
        />

        <div className="border-y border-[#27272D] py-6">
          <ol className="flex flex-col gap-5 lg:flex-row lg:items-start lg:gap-0">
            {stages.map((stage, idx) => {
              const active = stage.status === "running";
              const failed = stage.status === "failed";
              const ok = stage.status === "succeeded";
              const blocked = stage.status === "skipped" || stage.status === "stopped";
              return (
                <li
                  key={stage.role}
                  className="flex min-w-0 flex-1 items-start gap-3 lg:flex-col lg:gap-3"
                >
                  <div className="flex w-auto shrink-0 items-center lg:w-full">
                    <span
                      className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full border ${
                        active
                          ? "border-[#E8A23B] bg-[#291F0F] text-[#E8A23B]"
                          : ok
                            ? "border-[#2FB886]/60 bg-[#0D241C] text-[#2FB886]"
                            : failed
                              ? "border-[#E35D56]/70 bg-[#2B1413] text-[#E35D56]"
                              : blocked
                                ? "border-[#D9A641]/60 bg-[#261E0F] text-[#D9A641]"
                                : "border-[#3A3A44] bg-[#16161A] text-[#83838F]"
                      }`}
                    >
                      {active && (
                        <span
                          aria-hidden="true"
                          className="rn-live-dot absolute inset-[-3px] rounded-full border border-[#E8A23B]/60"
                        />
                      )}
                      {ok ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : active ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : failed ? (
                        <X className="h-3.5 w-3.5" />
                      ) : blocked ? (
                        <Minus className="h-3.5 w-3.5" />
                      ) : (
                        <Circle className="h-2.5 w-2.5" />
                      )}
                    </span>

                    {idx < stages.length - 1 && (
                      <div aria-hidden="true" className="hidden flex-1 items-center px-2 lg:flex">
                        <span
                          className={`h-px flex-1 ${
                            ok
                              ? "bg-[#2FB886]/50"
                              : active
                                ? "bg-[#E8A23B]/60"
                                : failed
                                  ? "bg-[#E35D56]/45"
                                  : "bg-[#27272D]"
                          }`}
                        />
                        <span
                          className={`ml-0.5 text-[10px] leading-none ${
                            ok
                              ? "text-[#2FB886]/70"
                              : active
                                ? "text-[#E8A23B]"
                                : "text-[#3A3A44]"
                          }`}
                        >
                          ▸
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1 lg:pr-4">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[10px] text-[#83838F]">0{idx + 1}</span>
                      <span className="font-display text-[13px] font-semibold text-[#F4F4F1]">
                        {stage.label}
                      </span>
                      <span
                        className={`font-mono text-[10px] uppercase tracking-[0.04em] ${
                          ok
                            ? "text-[#5AD4A5]"
                            : active
                              ? "text-[#E8A23B]"
                              : failed
                                ? "text-[#F2938E]"
                                : blocked
                                  ? "text-[#ECC66E]"
                                  : "text-[#83838F]"
                        }`}
                      >
                        {stage.status}
                      </span>
                    </div>
                    <p
                      title={stage.message}
                      className="mt-1 line-clamp-2 text-[12px] leading-[16px] text-[#B0B0B8]"
                    >
                      {stage.message}
                    </p>
                    {stage.timestamp && (
                      <div className="mt-1 font-mono text-[10px] text-[#83838F]">
                        {stage.timestamp.slice(11, 19)} UTC
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      </section>

      {/* Open Asymmetric Metrics Ledger (zero boxy KPI card soup) */}
      <section aria-label="Execution metrics">
        <BandHeading
          title="Verification & Outcome Metrics"
          meta={
            focusRun
              ? matchedReport
                ? `Scoped to ${focusRun.id}`
                : `Run counters (${focusRun.id}; no matching report)`
              : "No execution data"
          }
        />

        <div className="grid grid-cols-2 gap-x-6 gap-y-6 border-b border-[#27272D] pb-6 sm:grid-cols-3 lg:grid-cols-12">
          <div className="lg:col-span-2">
            <div className="font-mono text-[11px] text-[#83838F]">Issues Discovered</div>
            <div className="mt-1 font-mono text-[32px] font-semibold leading-[36px] tracking-[-0.03em] text-[#F4F4F1]">
              {discovered}
            </div>
          </div>

          <div className="lg:col-span-2 lg:border-l lg:border-[#27272D] lg:pl-6">
            <div className="font-mono text-[11px] text-[#83838F]">Fixes Verified</div>
            <div
              className={`mt-1 font-mono text-[32px] font-semibold leading-[36px] tracking-[-0.03em] ${
                verified !== "0" && verified !== "—" ? "text-[#2FB886]" : "text-[#F4F4F1]"
              }`}
            >
              {verified}
            </div>
          </div>

          <div className="lg:col-span-2 lg:border-l lg:border-[#27272D] lg:pl-6">
            <div className="font-mono text-[11px] text-[#83838F]">Rejected / Blocked</div>
            <div
              className={`mt-1 font-mono text-[32px] font-semibold leading-[36px] tracking-[-0.03em] ${
                rejected !== "0" && rejected !== "—" ? "text-[#E35D56]" : "text-[#F4F4F1]"
              }`}
            >
              {rejected}
            </div>
          </div>

          <div className="col-span-2 sm:col-span-3 lg:col-span-3 lg:border-l lg:border-[#27272D] lg:pl-6">
            <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-[#83838F]">
              <span className="truncate">Test Suite (Pass / Fail)</span>
              <span className="shrink-0 whitespace-nowrap text-[#F4F4F1]">
                {unavailable ? "—" : `${testsPassed} / ${testsFailed}`}
              </span>
            </div>
            <div className="mt-3 flex h-[6px] w-full overflow-hidden rounded-[2px] bg-[#1D1D22]">
              {totalTests > 0 && (
                <>
                  <div
                    className="h-full bg-[#2FB886]"
                    style={{ width: `${Math.round((testsPassed / totalTests) * 100)}%` }}
                  />
                  <div
                    className="h-full bg-[#E35D56]"
                    style={{ width: `${Math.round((testsFailed / totalTests) * 100)}%` }}
                  />
                </>
              )}
            </div>
            <div className="mt-2 flex items-center gap-4 font-mono text-[11px] text-[#83838F]">
              <span>
                <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-[#2FB886]" />
                {unavailable ? "—" : testsPassed} passed
              </span>
              <span>
                <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-[#E35D56]" />
                {unavailable ? "—" : testsFailed} failed
              </span>
            </div>
          </div>

          <div className="col-span-2 flex items-center gap-8 sm:col-span-3 lg:col-span-3 lg:flex-col lg:items-start lg:justify-center lg:gap-2 lg:border-l lg:border-[#27272D] lg:pl-6">
            <div className="flex items-baseline gap-2">
              <span className="font-mono text-[18px] font-semibold text-[#F4F4F1]">{attempted}</span>
              <span className="text-[12px] text-[#83838F]">Fixes Attempted</span>
            </div>
            <div className="flex items-baseline gap-2">
              <span
                className={`font-mono text-[18px] font-semibold ${
                  pendingReview !== "0" && pendingReview !== "—"
                    ? "text-[#D9A641]"
                    : "text-[#F4F4F1]"
                }`}
              >
                {pendingReview}
              </span>
              <span className="text-[12px] text-[#83838F]">Pending Human Review</span>
            </div>
          </div>
        </div>
      </section>

      {/* Event Timeline + Split Runtime / Historical Health */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        <section className="lg:col-span-7">
          <BandHeading
            title="Execution Activity"
            meta={`${timeline.length} event(s)`}
          />
          {loading && !focusRun ? (
            <div className="h-32 animate-pulse rounded-[6px] bg-[#16161A]" />
          ) : timeline.length === 0 ? (
            <div className="rounded-[6px] border border-[#27272D] bg-[#111114] px-5 py-10 text-center text-[12px] text-[#83838F]">
              {unavailable
                ? "Execution timeline unavailable while the backend API is offline."
                : "No execution events recorded yet."}
            </div>
          ) : (
            <ol className="divide-y divide-[#27272D] border-t border-[#27272D]">
              {timeline.map((ev) => {
                const { summary, hasDetails } = splitDiagnosticText(ev.message, 108);
                return (
                  <li key={ev.id} className="py-3 text-[12px]">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-start gap-3">
                        <span className="mt-0.5 shrink-0 font-mono text-[11px] text-[#83838F]">
                          {ev.timestamp.slice(11, 19)}
                        </span>
                        <div className="min-w-0">
                          <span className="mr-2 font-mono text-[11px] font-medium uppercase text-[#E8A23B]">
                            {ev.agent}
                          </span>
                          {hasDetails ? (
                            <DiagnosticDisclosure
                              summary={summary}
                              detail={ev.message}
                              tone={ev.status === "failed" ? "fail" : "neutral"}
                            />
                          ) : (
                            <span className="text-[#F4F4F1]">{summary}</span>
                          )}
                        </div>
                      </div>
                      <SignalTag label={ev.status.toUpperCase()} tone={agentTone(ev.status)} />
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        <section className="lg:col-span-5">
          <BandHeading
            title="Runtime & Repository Health"
            action={<ShieldCheck className="h-4 w-4 text-[#E8A23B]" />}
          />

          <div className="divide-y divide-[#27272D] border-t border-[#27272D] text-[12px]">
            <div className="py-3.5">
              <div className="mb-2.5 font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-[#E8A23B]">
                Current Host Runtime
              </div>
              <div className="space-y-2">
                <HealthRow
                  label="Backend API"
                  ok={!unavailable && health?.status === "ok"}
                  value={unavailable ? "OFFLINE" : health ? health.status.toUpperCase() : "LOADING"}
                />
                <HealthRow
                  label="GitHub"
                  ok={Boolean(health?.credentials.githubConfigured)}
                  value={
                    unavailable
                      ? "—"
                      : health?.credentials.githubConfigured
                        ? "Token configured"
                        : "Not configured"
                  }
                />
                <HealthRow
                  label="SonarQube Auth"
                  ok={Boolean(health?.credentials.sonarQubeStatus?.tokenConfigured)}
                  value={
                    unavailable
                      ? "—"
                      : health?.credentials.sonarQubeStatus?.tokenConfigured
                        ? "Token configured (local)"
                        : health?.credentials.sonarQubeConfigured
                          ? "Token missing (public read only)"
                          : "Token missing"
                  }
                />
                <HealthRow
                  label="SonarQube Public Read"
                  ok={
                    health?.credentials.sonarQubeStatus?.publicReadAccess === "available" ||
                    Boolean(health?.credentials.sonarQubePublicReadOnly)
                  }
                  value={
                    unavailable
                      ? "—"
                      : health?.credentials.sonarQubeStatus?.publicReadAccess === "available" ||
                          health?.credentials.sonarQubePublicReadOnly
                        ? "Available (anonymous)"
                        : "Disabled"
                  }
                />
                <HealthRow
                  label="SonarQube Analysis"
                  ok={health?.credentials.sonarQubeStatus?.analysisCapability === "branch_and_main"}
                  value={
                    unavailable
                      ? "—"
                      : health?.credentials.sonarQubeStatus?.analysisCapability === "branch_and_main"
                        ? "Branch + main"
                        : "Main only (CI SONAR_TOKEN)"
                  }
                />
                <HealthRow
                  label="Omega Engine"
                  ok={omegaReady}
                  value={unavailable ? "—" : omegaReady ? "Loaded" : "Degraded"}
                />
                <HealthRow
                  label="Tirion CLI"
                  ok={Boolean(health?.tools.tirion.available)}
                  value={
                    unavailable
                      ? "—"
                      : health?.tools.tirion.available
                        ? (health.tools.tirion.version?.replace(/^tirion\s+/i, "") ?? "Installed")
                        : "Missing"
                  }
                />
                <HealthRow
                  label="AI Provider"
                  ok={Boolean(health?.credentials.llmProviderConfigured)}
                  value={
                    unavailable
                      ? "—"
                      : runtimeSettings
                        ? `${runtimeSettings.effectiveProvider} · ${runtimeSettings.effectiveModel}`
                        : health?.credentials.llmProvider
                          ? `${health.credentials.llmProvider} · model not exposed`
                          : "Not configured"
                  }
                />
              </div>
            </div>

            <div className="py-3.5">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-[#83838F]">
                  {focusIsLive ? "Active Run Snapshot" : "Historical Run Snapshot"}
                </span>
                {focusRun && (
                  <span className="font-mono text-[10px] text-[#83838F]">{focusRun.id}</span>
                )}
              </div>
              <div className="space-y-2">
                <HealthRow
                  label="Quality Gate"
                  ok={
                    focusRun?.qualityGateStatus === "OK" &&
                    matchedReport?.sonarQubeGateBranchScoped !== false
                  }
                  value={
                    focusRun?.qualityGateStatus
                      ? matchedReport?.sonarQubeGateBranchScoped === false
                        ? `${focusRun.qualityGateStatus} (main baseline only)`
                        : focusRun.qualityGateStatus
                      : "NOT_EVALUATED"
                  }
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#B0B0B8]">Default Branch</span>
                  <span className="font-mono text-[11px] text-[#F4F4F1]">
                    {selectedRepo?.defaultBranch ?? "—"}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="shrink-0 text-[#B0B0B8]">Run Branch</span>
                  <span
                    title={focusRun?.branchName}
                    className="min-w-0 truncate text-right font-mono text-[11px] text-[#E8A23B]"
                  >
                    {focusRun?.branchName ?? "—"}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Historical Executions Table */}
      <section>
        <BandHeading
          title="Recent Executions"
          meta="Newest first · click row for audit report"
          action={
            <button
              type="button"
              onClick={() => onNavigate("morning-report")}
              className="font-mono text-[11px] font-medium text-[#E8A23B] hover:text-[#F0B45A]"
            >
              All reports →
            </button>
          }
        />

        <div className="overflow-x-auto border-y border-[#27272D]">
          {recentRuns.length === 0 ? (
            <div className="px-4 py-10 text-center text-[12px] text-[#83838F]">
              {unavailable
                ? "Execution history unavailable while the backend API is offline."
                : "No Night Shift runs recorded yet."}
            </div>
          ) : (
            <table className="w-full text-left text-[12px]">
              <thead className="border-b border-[#27272D] font-mono text-[11px] text-[#83838F]">
                <tr>
                  <th className="whitespace-nowrap py-2.5 pr-4 font-medium">Run ID</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Repository</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Started</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Duration</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Discovered</th>
                  <th className="whitespace-nowrap px-4 py-2.5 font-medium">Checks (P/F)</th>
                  <th className="whitespace-nowrap py-2.5 pl-4 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#27272D] font-mono">
                {recentRuns.map((run) => (
                  <tr
                    key={run.id}
                    onClick={() => onOpenReport(run.reportId ?? run.id)}
                    className="cursor-pointer transition-colors duration-100 hover:bg-[#16161A]"
                  >
                    <td className="whitespace-nowrap py-2.5 pr-4 text-[#E8A23B]">{run.id}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-[#F4F4F1]">
                      {run.repositoryFullName}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-[#83838F]">
                      {formatUtc(run.startedAt)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-[#B0B0B8]">
                      {formatDuration(run.startedAt, run.finishedAt)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-[#F4F4F1]">
                      {run.issuesDiscovered}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-[#B0B0B8]">
                      {run.testsPassed} / {run.testsFailed}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pl-4 text-right">
                      <SignalTag
                        label={run.status.toUpperCase()}
                        tone={runTone(run.status)}
                        dot
                        pulse={isLiveStatus(run.status)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}

function HeroStat({
  label,
  value,
  mono
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className="font-mono text-[10px] uppercase tracking-[0.06em] text-[#83838F]">{label}</dt>
      <dd
        title={value}
        className={`mt-1 truncate text-[12px] text-[#F4F4F1] ${mono ? "font-mono" : "font-medium"}`}
      >
        {value}
      </dd>
    </div>
  );
}

function HealthRow({ label, ok, value }: { label: string; ok: boolean; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="flex items-center gap-1.5 text-[#B0B0B8]">
        {ok ? (
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#2FB886]" />
        ) : (
          <XCircle className="h-3.5 w-3.5 shrink-0 text-[#D9A641]" />
        )}
        {label}
      </span>
      <span className="truncate font-mono text-[11px] text-[#F4F4F1]">{value}</span>
    </div>
  );
}
