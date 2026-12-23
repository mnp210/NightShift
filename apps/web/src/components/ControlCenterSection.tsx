import { useEffect, useState } from "react";
import { ArrowUpRight, CheckCircle2, Lock, Play, Square, Terminal } from "lucide-react";
import { apiClient } from "../api";
import type {
  AgentDescriptor,
  MaintenanceTaskKind,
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

interface ControlCenterSectionProps {
  repositories: RepositoryConnection[];
  selectedRepoId?: string;
  runs: NightShiftRun[];
  agents: AgentDescriptor[];
  safetyPolicy: Record<string, boolean>;
  runtimeSettings?: RuntimeSettingsResponse | null;
  onRefresh: () => Promise<void>;
  onOpenReport: (reportId: string | undefined) => void;
}

const TASK_OPTIONS: Array<{ id: MaintenanceTaskKind; label: string }> = [
  { id: "bug", label: "SonarQube Bugs" },
  { id: "code_smell", label: "Code Smells" },
  { id: "vulnerability", label: "Vulnerabilities (review only)" },
  { id: "test_gap", label: "Missing Test Coverage" },
  { id: "github_issue", label: "Open GitHub Issues" }
];

const TOTAL_STEPS = 9;

function logTone(status: string): SignalTone {
  switch (status) {
    case "succeeded":
      return "ok";
    case "running":
      return "accent";
    case "failed":
      return "fail";
    case "skipped":
    case "stopped":
    case "timed_out":
      return "warn";
    case "pending":
      return "info";
    default:
      return "neutral";
  }
}

export function ControlCenterSection({
  repositories,
  selectedRepoId: initialRepoId,
  runs,
  safetyPolicy,
  runtimeSettings,
  onRefresh,
  onOpenReport
}: ControlCenterSectionProps) {
  const [selectedRepoId, setSelectedRepoId] = useState(
    initialRepoId || repositories[0]?.id || ""
  );
  const [selectedTasks, setSelectedTasks] = useState<MaintenanceTaskKind[]>([
    "bug",
    "code_smell"
  ]);
  const [maxFixes, setMaxFixes] = useState(1);
  const [maxDurationMinutes, setMaxDurationMinutes] = useState(
    runtimeSettings?.runDurationMinutes ?? 8
  );
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [actionFeedback, setActionFeedback] = useState<{
    kind: "info" | "error";
    text: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (runtimeSettings?.runDurationMinutes) {
      setMaxDurationMinutes(runtimeSettings.runDurationMinutes);
    }
  }, [runtimeSettings?.runDurationMinutes]);

  useEffect(() => {
    if (!selectedRepoId && (initialRepoId || repositories[0]?.id)) {
      setSelectedRepoId(initialRepoId || repositories[0]?.id || "");
    }
  }, [initialRepoId, repositories, selectedRepoId]);

  const sortedRuns = [...runs].sort(
    (a, b) => (Date.parse(b.startedAt) || 0) - (Date.parse(a.startedAt) || 0)
  );
  const activeRun =
    sortedRuns.find(
      (r) => r.status === "running" || r.status === "queued" || r.status === "recovering"
    ) ?? null;
  const focusRun = activeRun ?? sortedRuns[0] ?? null;
  const completedSteps = focusRun?.checkpoint?.completedNodeIds.length ?? 0;

  useEffect(() => {
    if (!activeRun) return;
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [activeRun]);

  function formatTimer(ms: number): string {
    const secs = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}m ${String(s).padStart(2, "0")}s`;
  }

  const elapsedMs = focusRun?.startedAt
    ? (focusRun.finishedAt ? Date.parse(focusRun.finishedAt) : nowTick) - Date.parse(focusRun.startedAt)
    : 0;
  const remainingMs =
    activeRun && activeRun.deadlineAt ? Date.parse(activeRun.deadlineAt) - nowTick : null;

  function toggleTask(taskId: MaintenanceTaskKind) {
    setSelectedTasks((prev) =>
      prev.includes(taskId) ? prev.filter((item) => item !== taskId) : [...prev, taskId]
    );
  }

  async function handleStart() {
    if (!selectedRepoId) {
      setActionFeedback({ kind: "error", text: "Connect and select a repository first." });
      return;
    }
    setBusy(true);
    setActionFeedback(null);
    try {
      const res = await apiClient.startNightShift({
        repositoryId: selectedRepoId,
        taskTypes: selectedTasks,
        maxFixes,
        maxDurationMinutes
      });
      setActionFeedback({
        kind: "info",
        text: `Started Night Shift run ${res.runId} with a ${maxDurationMinutes}-minute deadline.`
      });
      await onRefresh();
    } catch (error) {
      setActionFeedback({
        kind: "error",
        text: error instanceof Error ? error.message : "Unable to start Night Shift."
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleStop() {
    if (!activeRun) return;
    setBusy(true);
    setActionFeedback(null);
    try {
      await apiClient.stopNightShift(activeRun.id);
      setActionFeedback({ kind: "info", text: `Stop requested for ${activeRun.id}.` });
      await onRefresh();
    } catch (error) {
      setActionFeedback({
        kind: "error",
        text: error instanceof Error ? error.message : "Unable to stop Night Shift."
      });
    } finally {
      setBusy(false);
    }
  }

  const logEvents = [...(focusRun?.activities ?? [])].slice(-40).reverse();

  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.1em] text-[#E8A23B]">
            Automation Console
          </p>
          <h1 className="mt-1 font-display text-[24px] font-semibold leading-[30px] tracking-[-0.03em] text-[#F4F4F1]">
            Night Shift Control Center
          </h1>
          <p className="mt-1 text-[13px] text-[#B0B0B8]">
            Configure bounded maintenance cycles, enforce safety guardrails, and inspect console telemetry.
          </p>
        </div>
        <SignalTag
          label={activeRun ? `ACTIVE · ${activeRun.status.toUpperCase()}` : "ORCHESTRATOR READY"}
          tone={activeRun ? "accent" : "neutral"}
          dot
          pulse={Boolean(activeRun)}
        />
      </header>

      {/* Split: Configuration vs Execution Telemetry */}
      <div className="grid grid-cols-1 gap-8 border-y border-[#27272D] py-6 lg:grid-cols-12">
        {/* Left: Run Configuration */}
        <section className="flex flex-col justify-between space-y-6 lg:col-span-7">
          <div className="space-y-5">
            <BandHeading title="Configuration" meta="bounded execution" />

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
              <div className="sm:col-span-6">
                <label
                  htmlFor="cc-repo"
                  className="mb-1.5 block font-mono text-[11px] text-[#83838F]"
                >
                  Target Repository
                </label>
                <select
                  id="cc-repo"
                  name="targetRepository"
                  value={selectedRepoId}
                  onChange={(e) => setSelectedRepoId(e.target.value)}
                  className="w-full rounded-[4px] border border-[#27272D] bg-[#111114] px-2.5 py-2 font-mono text-[12px] text-[#F4F4F1] focus:border-[#E8A23B] focus:outline-none"
                >
                  {repositories.length === 0 ? (
                    <option value="">No repositories connected</option>
                  ) : (
                    repositories.map((repo) => (
                      <option key={repo.id} value={repo.id}>
                        {repo.fullName}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="sm:col-span-3">
                <label
                  htmlFor="cc-max-fixes"
                  className="mb-1.5 block font-mono text-[11px] text-[#83838F]"
                >
                  Max Fixes / Cycle
                </label>
                <input
                  id="cc-max-fixes"
                  name="maxFixes"
                  type="number"
                  min={1}
                  max={25}
                  value={maxFixes}
                  onChange={(e) => setMaxFixes(Number(e.target.value))}
                  className="w-full rounded-[4px] border border-[#27272D] bg-[#111114] px-2.5 py-2 font-mono text-[12px] text-[#F4F4F1] focus:border-[#E8A23B] focus:outline-none"
                />
              </div>

              <div className="sm:col-span-3">
                <label
                  htmlFor="cc-duration"
                  className="mb-1.5 block font-mono text-[11px] text-[#83838F]"
                >
                  Duration (5–10m)
                </label>
                <input
                  id="cc-duration"
                  name="durationMinutes"
                  type="number"
                  min={5}
                  max={10}
                  value={maxDurationMinutes}
                  onChange={(e) => setMaxDurationMinutes(Number(e.target.value))}
                  className="w-full rounded-[4px] border border-[#27272D] bg-[#111114] px-2.5 py-2 font-mono text-[12px] text-[#F4F4F1] focus:border-[#E8A23B] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <span className="mb-2 block font-mono text-[11px] text-[#83838F]">
                Maintenance Task Scope
              </span>
              <div className="flex flex-wrap gap-2">
                {TASK_OPTIONS.map((task) => {
                  const active = selectedTasks.includes(task.id);
                  return (
                    <button
                      key={task.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleTask(task.id)}
                      className={`rounded-[4px] border px-2.5 py-1.5 text-[12px] font-medium transition-colors duration-100 ${
                        active
                          ? "border-[#E8A23B]/50 bg-[#291F0F] text-[#F0B45A]"
                          : "border-[#27272D] bg-[#111114] text-[#B0B0B8] hover:border-[#3A3A44] hover:text-[#F4F4F1]"
                      }`}
                    >
                      {task.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="border-t border-[#27272D] pt-4">
              <div className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.06em] text-[#B0B0B8]">
                <Lock className="h-3.5 w-3.5 text-[#E8A23B]" />
                Safety & Publishing Policy
              </div>
              <ul className="mt-2.5 grid grid-cols-1 gap-2 text-[12px] text-[#B0B0B8] sm:grid-cols-2">
                <PolicyLine
                  text="Default branch protected"
                  enabled={safetyPolicy.directDefaultBranchModificationForbidden ?? true}
                />
                <PolicyLine
                  text="Auto-merge disabled (draft PRs only)"
                  enabled={safetyPolicy.autoMergeDisabled ?? true}
                />
                <PolicyLine
                  text="Isolated maintenance branches"
                  enabled={safetyPolicy.isolatedBranchesRequired ?? true}
                />
                <PolicyLine
                  text="CRITICAL & security require human approval"
                  enabled={safetyPolicy.humanReviewRequired ?? true}
                />
                <PolicyLine text="Atomic step checkpoints" enabled />
                <PolicyLine text="Fail-closed SonarQube quality gate" enabled />
              </ul>
            </div>

            {actionFeedback && (
              <div
                className={`rounded-[4px] border px-3 py-2 text-[12px] ${
                  actionFeedback.kind === "info"
                    ? "border-[#E8A23B]/35 bg-[#291F0F] text-[#F0B45A]"
                    : "border-[#E35D56]/35 bg-[#2B1413] text-[#F2938E]"
                }`}
              >
                {actionFeedback.text}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#27272D] pt-4">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={busy || Boolean(activeRun)}
                onClick={() => void handleStart()}
                className="inline-flex items-center gap-1.5 rounded-[4px] bg-[#E8A23B] px-4 py-2 text-[12px] font-semibold text-[#1A1205] transition-colors duration-100 hover:bg-[#F0B45A] disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                Start Night Shift
              </button>
              <button
                type="button"
                disabled={busy || !activeRun}
                onClick={() => void handleStop()}
                className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#E35D56]/40 bg-[#2B1413] px-3 py-2 text-[12px] font-medium text-[#F2938E] hover:bg-[#2B1413]/80 disabled:opacity-40"
              >
                <Square className="h-3.5 w-3.5" />
                Stop
              </button>
            </div>
            <span className="font-mono text-[11px] text-[#83838F]">
              Resume: CLI daemon only (--daemon-id)
            </span>
          </div>
        </section>

        {/* Right: Execution Telemetry */}
        <section className="flex flex-col justify-between lg:col-span-5 lg:border-l lg:border-[#27272D] lg:pl-8">
          <div>
            <BandHeading
              title="Execution Telemetry"
              meta={
                activeRun
                  ? "ACTIVE RUN"
                  : focusRun
                    ? focusRun.status === "completed"
                      ? "LATEST COMPLETED RUN"
                      : "LATEST RUN · HISTORICAL"
                    : "IDLE"
              }
              action={
                focusRun ? (
                  <SignalTag
                    label={focusRun.status.toUpperCase()}
                    tone={logTone(focusRun.status)}
                    dot
                    pulse={Boolean(activeRun)}
                  />
                ) : null
              }
            />

            {!focusRun ? (
              <div className="py-12 text-center text-[12px] text-[#83838F]">
                No Night Shift runs recorded yet.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] text-[#83838F]">Step Progress</span>
                  <ProgressBar
                    completed={completedSteps}
                    total={TOTAL_STEPS}
                    tone={
                      activeRun
                        ? "accent"
                        : focusRun.status === "failed"
                          ? "fail"
                          : "ok"
                    }
                  />
                </div>

                <dl className="divide-y divide-[#27272D] border-t border-[#27272D] text-[12px]">
                  <TelemetryRow label="Run ID" value={focusRun.id} accent />
                  <TelemetryRow label="Repository" value={focusRun.repositoryFullName} />
                  <TelemetryRow label="Branch" value={focusRun.branchName} />
                  <TelemetryRow
                    label="AI Provider / Model"
                    value={
                      runtimeSettings
                        ? `${runtimeSettings.effectiveProvider} · ${runtimeSettings.effectiveModel}`
                        : "ollama · default"
                    }
                  />
                  <TelemetryRow
                    label={activeRun ? "Elapsed / Remaining" : "Duration"}
                    value={
                      activeRun && remainingMs !== null
                        ? `${formatTimer(elapsedMs)} / ${formatTimer(remainingMs)}`
                        : formatTimer(elapsedMs)
                    }
                  />
                  <TelemetryRow
                    label="Discovered / Proposed"
                    value={`${focusRun.issuesDiscovered} / ${focusRun.fixesProposed}`}
                  />
                  <TelemetryRow
                    label="Checks (Pass / Fail)"
                    value={`${focusRun.testsPassed} / ${focusRun.testsFailed}`}
                  />
                  <TelemetryRow label="Quality Gate" value={focusRun.qualityGateStatus} />
                  <TelemetryRow
                    label="Checkpoint"
                    value={
                      focusRun.checkpoint
                        ? `step ${focusRun.checkpoint.superstep} (${focusRun.checkpoint.phase})`
                        : "None"
                    }
                  />
                </dl>
              </div>
            )}
          </div>

          {focusRun?.reportId && (
            <button
              type="button"
              onClick={() => onOpenReport(focusRun.reportId)}
              className="mt-5 inline-flex items-center justify-center gap-1.5 rounded-[4px] border border-[#27272D] bg-[#16161A] px-3 py-2 font-mono text-[12px] text-[#E8A23B] hover:border-[#3A3A44] hover:bg-[#1D1D22]"
            >
              Open Morning Report
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          )}
        </section>
      </div>

      {/* Console Event Stream */}
      <section>
        <BandHeading
          title="Console Event Log"
          meta={focusRun ? `${focusRun.id} · ${logEvents.length} event(s)` : "0 events"}
          action={<Terminal className="h-4 w-4 text-[#E8A23B]" />}
        />

        <div className="overflow-hidden rounded-[6px] border border-[#27272D] bg-[#111114]">
          {logEvents.length === 0 ? (
            <div className="px-4 py-10 text-center text-[12px] text-[#83838F]">
              No console events recorded for this run.
            </div>
          ) : (
            <div className="max-h-80 overflow-y-auto">
              <table className="w-full text-left text-[12px]">
                <thead className="sticky top-0 border-b border-[#27272D] bg-[#16161A] font-mono text-[11px] text-[#83838F]">
                  <tr>
                    <th className="px-4 py-2 font-medium">Timestamp</th>
                    <th className="px-3 py-2 font-medium">Agent</th>
                    <th className="px-3 py-2 font-medium">State</th>
                    <th className="px-4 py-2 font-medium">Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#27272D]">
                  {logEvents.map((ev) => {
                    const { summary, hasDetails } = splitDiagnosticText(ev.message, 118);
                    return (
                      <tr key={ev.id} className="align-top hover:bg-[#16161A]">
                        <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] text-[#83838F]">
                          {ev.timestamp.replace("T", " ").slice(0, 19)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] uppercase text-[#E8A23B]">
                          {ev.agent}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <SignalTag label={ev.status.toUpperCase()} tone={logTone(ev.status)} />
                        </td>
                        <td className="px-4 py-2.5">
                          {hasDetails ? (
                            <DiagnosticDisclosure
                              summary={summary}
                              detail={ev.message}
                              label="Expand output"
                              tone={ev.status === "failed" ? "fail" : "neutral"}
                            />
                          ) : (
                            <span className="text-[#F4F4F1]">{summary}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function PolicyLine({ text, enabled }: { text: string; enabled: boolean }) {
  return (
    <li className="flex items-center gap-2">
      <CheckCircle2
        className={`h-3.5 w-3.5 shrink-0 ${enabled ? "text-[#2FB886]" : "text-[#83838F]"}`}
      />
      <span>{text}</span>
    </li>
  );
}

function TelemetryRow({
  label,
  value,
  accent
}: {
  label: string;
  value: string;
  accent?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <dt className="shrink-0 text-[#83838F]">{label}</dt>
      <dd
        title={value}
        className={`truncate font-mono text-[12px] ${accent ? "text-[#E8A23B]" : "text-[#F4F4F1]"}`}
      >
        {value}
      </dd>
    </div>
  );
}
