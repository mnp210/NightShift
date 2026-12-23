import { useEffect, useState } from "react";
import { ArrowRight, CheckCircle2, Lock, Play, Square, Terminal } from "lucide-react";
import { apiClient } from "../api";
import type {
  AgentDescriptor,
  MaintenanceTaskKind,
  NightShiftRun,
  RepositoryConnection
} from "../types";
import { StatusBadge, type BadgeTone } from "./StatusBadge";

interface ControlCenterSectionProps {
  repositories: RepositoryConnection[];
  selectedRepoId?: string;
  runs: NightShiftRun[];
  agents: AgentDescriptor[];
  safetyPolicy: Record<string, boolean>;
  onRefresh: () => Promise<void>;
  onOpenReport: (reportId: string | undefined) => void;
}

const TASK_OPTIONS: Array<{ id: MaintenanceTaskKind; label: string }> = [
  { id: "bug", label: "SonarQube Bugs" },
  { id: "code_smell", label: "Code Smells" },
  { id: "vulnerability", label: "Vulnerabilities (human review)" },
  { id: "test_gap", label: "Missing Test Coverage" },
  { id: "github_issue", label: "Open GitHub Issues" }
];

function logTone(status: string): BadgeTone {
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

export function ControlCenterSection({
  repositories,
  selectedRepoId: initialRepoId,
  runs,
  agents,
  safetyPolicy,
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
  const [maxDurationMinutes, setMaxDurationMinutes] = useState(360);
  const [actionFeedback, setActionFeedback] = useState<{
    kind: "info" | "error";
    text: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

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
      setActionFeedback({ kind: "info", text: `Started Night Shift run ${res.runId}.` });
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
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-[20px] font-semibold leading-[28px] tracking-[-0.4px] text-[#F1F5F9]">
            Night Shift Control Center
          </h1>
          <p className="text-[13px] text-[#94A3B8]">
            Configure bounded maintenance runs, monitor execution stages, and enforce safety rules.
          </p>
        </div>
        <StatusBadge
          label={activeRun ? `ACTIVE · ${activeRun.status.toUpperCase()}` : "ORCHESTRATOR READY"}
          tone={activeRun ? "cyan" : "neutral"}
          dot
        />
      </div>

      {/* Main Split: Config + Status */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Configuration Panel */}
        <section className="space-y-4 rounded-[8px] border border-[#232B3B] bg-[#151A25] p-4 lg:col-span-7">
          <h2 className="text-[14px] font-semibold text-[#F1F5F9]">Run Configuration</h2>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label
                htmlFor="cc-repo"
                className="mb-1 block text-[12px] font-medium text-[#94A3B8]"
              >
                GitHub Repository
              </label>
              <select
                id="cc-repo"
                value={selectedRepoId}
                onChange={(e) => setSelectedRepoId(e.target.value)}
                className="w-full rounded-[6px] border border-[#232B3B] bg-[#0B0E14] px-2.5 py-2 font-mono text-[12px] text-[#F1F5F9] focus:border-[#22D3EE] focus:outline-none"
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

            <div>
              <label
                htmlFor="cc-max-fixes"
                className="mb-1 block text-[12px] font-medium text-[#94A3B8]"
              >
                Max Fixes / Cycle
              </label>
              <input
                id="cc-max-fixes"
                type="number"
                min={1}
                max={25}
                value={maxFixes}
                onChange={(e) => setMaxFixes(Number(e.target.value))}
                className="w-full rounded-[6px] border border-[#232B3B] bg-[#0B0E14] px-2.5 py-2 font-mono text-[12px] text-[#F1F5F9] focus:border-[#22D3EE] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="cc-duration"
                className="mb-1 block text-[12px] font-medium text-[#94A3B8]"
              >
                Duration (minutes)
              </label>
              <input
                id="cc-duration"
                type="number"
                min={5}
                max={480}
                value={maxDurationMinutes}
                onChange={(e) => setMaxDurationMinutes(Number(e.target.value))}
                className="w-full rounded-[6px] border border-[#232B3B] bg-[#0B0E14] px-2.5 py-2 font-mono text-[12px] text-[#F1F5F9] focus:border-[#22D3EE] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <span className="mb-2 block text-[12px] font-medium text-[#94A3B8]">
              Maintenance Task Scope
            </span>
            <div className="flex flex-wrap gap-2">
              {TASK_OPTIONS.map((task) => {
                const active = selectedTasks.includes(task.id);
                return (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => toggleTask(task.id)}
                    className={`rounded-[6px] border px-2.5 py-1.5 text-[12px] font-medium transition-colors duration-100 ${
                      active
                        ? "border-[#22D3EE]/45 bg-[#0E3A47] text-[#67E8F9]"
                        : "border-[#232B3B] bg-[#10141D] text-[#94A3B8] hover:border-[#334155] hover:text-[#E2E8F0]"
                    }`}
                  >
                    {task.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Safety Checklist */}
          <div className="rounded-[6px] border border-[#232B3B] bg-[#10141D] p-3">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#E2E8F0]">
              <Lock className="h-3.5 w-3.5 text-[#22D3EE]" />
              Autonomous Guardrails (Enforced)
            </div>
            <ul className="mt-2 grid grid-cols-1 gap-1.5 text-[12px] text-[#94A3B8] sm:grid-cols-2">
              <GuardrailItem
                text="Never modify default branch"
                enabled={safetyPolicy.directDefaultBranchModificationForbidden ?? true}
              />
              <GuardrailItem
                text="Never auto-merge PRs"
                enabled={safetyPolicy.autoMergeDisabled ?? true}
              />
              <GuardrailItem
                text="Isolated maintenance branches"
                enabled={safetyPolicy.isolatedBranchesRequired ?? true}
              />
              <GuardrailItem
                text="Human review for high-risk"
                enabled={safetyPolicy.humanReviewRequired ?? true}
              />
              <GuardrailItem text="Preserve atomic checkpoints" enabled />
            </ul>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={busy || Boolean(activeRun)}
              onClick={() => void handleStart()}
              className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#22D3EE] px-4 py-2 text-[12px] font-semibold text-[#042F38] transition-colors duration-100 hover:bg-[#67E8F9] disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              Start Night Shift
            </button>
            <button
              type="button"
              disabled={busy || !activeRun}
              onClick={() => void handleStop()}
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#F87171]/35 bg-[#331419] px-3 py-2 text-[12px] font-medium text-[#FCA5A5] transition-colors duration-100 hover:bg-[#331419]/80 disabled:opacity-40"
            >
              <Square className="h-3.5 w-3.5" />
              Stop
            </button>
            <span className="rounded-[6px] border border-[#232B3B] bg-[#10141D] px-2.5 py-1.5 font-mono text-[11px] text-[#7C8B9E]">
              Resume: CLI daemon only (--daemon-id)
            </span>
          </div>

          {actionFeedback && (
            <div
              className={`rounded-[6px] border px-3 py-2 text-[12px] ${
                actionFeedback.kind === "info"
                  ? "border-[#22D3EE]/35 bg-[#0E3A47]/60 text-[#67E8F9]"
                  : "border-[#FBBF24]/35 bg-[#2D210B] text-[#FCD34D]"
              }`}
            >
              {actionFeedback.text}
            </div>
          )}
        </section>

        {/* Active / Latest Execution Panel */}
        <section className="space-y-4 rounded-[8px] border border-[#232B3B] bg-[#151A25] p-4 lg:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[14px] font-semibold text-[#F1F5F9]">Execution Status</h2>
            <StatusBadge
              label={focusRun ? focusRun.status.toUpperCase() : "NO RUNS"}
              tone={
                focusRun?.status === "completed"
                  ? "green"
                  : focusRun?.status === "running"
                    ? "cyan"
                    : focusRun?.status === "failed"
                      ? "red"
                      : "neutral"
              }
              dot
            />
          </div>

          {!focusRun ? (
            <div className="rounded-[6px] border border-[#232B3B] bg-[#10141D] p-6 text-center text-[12px] text-[#7C8B9E]">
              No Night Shift executions recorded yet.
            </div>
          ) : (
            <div className="space-y-2.5 text-[12px]">
              <StatusRow label="Run ID" value={focusRun.id} mono accent />
              <StatusRow label="Repository" value={focusRun.repositoryFullName} mono />
              <StatusRow label="Branch" value={focusRun.branchName} mono />
              <StatusRow
                label="Issues / Proposed"
                value={`${focusRun.issuesDiscovered} / ${focusRun.fixesProposed}`}
                mono
              />
              <StatusRow
                label="Tests (Pass / Fail)"
                value={`${focusRun.testsPassed} / ${focusRun.testsFailed}`}
                mono
              />
              <StatusRow label="Quality Gate" value={focusRun.qualityGateStatus} mono />
              <StatusRow
                label="Checkpoint"
                value={
                  focusRun.checkpoint
                    ? `step ${focusRun.checkpoint.superstep} (${focusRun.checkpoint.phase})`
                    : "None"
                }
                mono
              />
              {focusRun.reportId && (
                <button
                  type="button"
                  onClick={() => onOpenReport(focusRun.reportId)}
                  className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-[6px] border border-[#232B3B] bg-[#10141D] px-3 py-2 text-[12px] font-medium text-[#22D3EE] hover:border-[#334155] hover:bg-[#1B2230]"
                >
                  View Execution Details
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}

          <div className="border-t border-[#232B3B] pt-3">
            <div className="mb-2 text-[12px] font-semibold text-[#E2E8F0]">
              Configured Roles ({agents.length || 6})
            </div>
            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              {agents.map((agent) => (
                <div
                  key={agent.role}
                  className="truncate rounded-[4px] border border-[#232B3B] bg-[#10141D] px-2 py-1 text-[#94A3B8]"
                  title={agent.workerBacking}
                >
                  {agent.order}. {agent.name}
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Structured Scrollable Execution Event Log */}
      <section className="overflow-hidden rounded-[8px] border border-[#232B3B] bg-[#151A25]">
        <div className="flex items-center justify-between border-b border-[#232B3B] px-4 py-3">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-[#F1F5F9]">
            <Terminal className="h-4 w-4 text-[#22D3EE]" />
            <span>Execution Event Log</span>
          </div>
          <span className="font-mono text-[12px] text-[#7C8B9E]">
            {logEvents.length} recent event(s)
          </span>
        </div>

        {logEvents.length === 0 ? (
          <div className="px-4 py-8 text-center text-[12px] text-[#7C8B9E]">
            No events recorded for the current session.
          </div>
        ) : (
          <div className="max-h-72 overflow-y-auto">
            <table className="w-full text-left text-[12px]">
              <thead className="sticky top-0 border-b border-[#232B3B] bg-[#10141D] text-[#7C8B9E]">
                <tr>
                  <th className="px-4 py-2 font-medium">Timestamp</th>
                  <th className="px-3 py-2 font-medium">Agent</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-4 py-2 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#232B3B]">
                {logEvents.map((ev) => (
                  <tr key={ev.id} className="hover:bg-[#1B2230]">
                    <td className="whitespace-nowrap px-4 py-2 font-mono text-[#7C8B9E]">
                      {ev.timestamp.replace("T", " ").slice(0, 19)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 font-mono uppercase text-[#67E8F9]">
                      {ev.agent}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      <StatusBadge label={ev.status.toUpperCase()} tone={logTone(ev.status)} />
                    </td>
                    <td className="px-4 py-2 text-[#E2E8F0]">{ev.message}</td>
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

function GuardrailItem({ text, enabled }: { text: string; enabled: boolean }) {
  return (
    <li className="flex items-center gap-1.5">
      <CheckCircle2
        className={`h-3.5 w-3.5 shrink-0 ${enabled ? "text-[#34D399]" : "text-[#7C8B9E]"}`}
      />
      <span>{text}</span>
    </li>
  );
}

function StatusRow({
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
    <div className="flex items-center justify-between gap-3 border-b border-[#232B3B] pb-2 last:border-b-0 last:pb-0">
      <span className="shrink-0 text-[#94A3B8]">{label}</span>
      <span
        title={value}
        className={`truncate ${mono ? "font-mono" : ""} ${accent ? "text-[#67E8F9]" : "text-[#F1F5F9]"}`}
      >
        {value}
      </span>
    </div>
  );
}
