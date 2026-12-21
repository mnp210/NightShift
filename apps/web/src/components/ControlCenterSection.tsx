import { useState } from "react";
import { Bot, Lock, Play, RefreshCw, Square } from "lucide-react";
import { apiClient } from "../api";
import type {
  AgentDescriptor,
  MaintenanceTaskKind,
  NightShiftRun,
  RepositoryConnection
} from "../types";
import { StatusBadge } from "./StatusBadge";

interface ControlCenterSectionProps {
  repositories: RepositoryConnection[];
  runs: NightShiftRun[];
  agents: AgentDescriptor[];
  safetyPolicy: Record<string, boolean>;
}

const TASK_OPTIONS: Array<{ id: MaintenanceTaskKind; label: string }> = [
  { id: "bug", label: "SonarQube Bugs" },
  { id: "code_smell", label: "Code Smells" },
  { id: "vulnerability", label: "Security Vulnerabilities" },
  { id: "test_gap", label: "Missing Test Coverage" },
  { id: "github_issue", label: "Open GitHub Issues" }
];

export function ControlCenterSection({
  repositories,
  runs,
  agents,
  safetyPolicy
}: ControlCenterSectionProps) {
  const [selectedRepoId, setSelectedRepoId] = useState(repositories[0]?.id ?? "");
  const [selectedTasks, setSelectedTasks] = useState<MaintenanceTaskKind[]>([
    "bug",
    "code_smell"
  ]);
  const [maxFixes, setMaxFixes] = useState(5);
  const [maxDurationMinutes, setMaxDurationMinutes] = useState(60);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const activeRun =
    runs.find(
      (r) => r.status === "running" || r.status === "queued" || r.status === "recovering"
    ) ?? null;

  function toggleTask(taskId: MaintenanceTaskKind) {
    setSelectedTasks((prev) =>
      prev.includes(taskId) ? prev.filter((item) => item !== taskId) : [...prev, taskId]
    );
  }

  async function handleStart() {
    setBusy(true);
    setActionMessage(null);
    try {
      await apiClient.startNightShift({
        repositoryId: selectedRepoId || "unselected",
        taskTypes: selectedTasks,
        maxFixes,
        maxDurationMinutes
      });
    } catch (error) {
      setActionMessage(error instanceof Error ? error.message : "Unable to start Night Shift.");
    } finally {
      setBusy(false);
    }
  }

  async function handleStop() {
    setBusy(true);
    setActionMessage(null);
    try {
      await apiClient.stopNightShift(activeRun?.id ?? "none");
    } catch (error) {
      setActionMessage(error instanceof Error ? error.message : "Unable to stop Night Shift.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-100">
            Night Shift Control Center
          </h1>
          <p className="text-sm text-slate-400">
            Configure maintenance scope, bounded fix limits, and Omega crash-safe orchestration.
          </p>
        </div>
        <StatusBadge
          label={activeRun ? `ACTIVE: ${activeRun.status.toUpperCase()}` : "ORCHESTRATOR IDLE"}
          tone={activeRun ? "cyan" : "neutral"}
        />
      </div>

      {/* Session Configuration & Controls */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 rounded-xl border border-slate-800/90 bg-[#0b1120] p-4 lg:col-span-2">
          <h2 className="text-sm font-medium text-slate-200">Session Parameters</h2>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">Repository</label>
              <select
                value={selectedRepoId}
                onChange={(e) => setSelectedRepoId(e.target.value)}
                className="w-full rounded-lg border border-slate-700/80 bg-slate-950 px-3 py-2 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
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
              <label className="mb-1 block text-xs font-medium text-slate-400">
                Max Fixes per Session
              </label>
              <input
                type="number"
                min={1}
                max={25}
                value={maxFixes}
                onChange={(e) => setMaxFixes(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700/80 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">
                Session Duration (minutes)
              </label>
              <input
                type="number"
                min={5}
                max={480}
                value={maxDurationMinutes}
                onChange={(e) => setMaxDurationMinutes(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700/80 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <span className="mb-2 block text-xs font-medium text-slate-400">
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
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      active
                        ? "border-cyan-500/60 bg-cyan-500/15 text-cyan-200"
                        : "border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700"
                    }`}
                  >
                    {task.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={handleStart}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-500/50 bg-blue-600/20 px-4 py-2 text-xs font-medium text-blue-200 transition hover:bg-blue-600/30 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              Start Night Shift
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleStop}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-xs font-medium text-rose-200 transition hover:bg-rose-500/20 disabled:opacity-50"
            >
              <Square className="h-3.5 w-3.5" />
              Stop Session
            </button>
          </div>

          {actionMessage && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              {actionMessage}
            </div>
          )}
        </div>

        {/* Recovery & Safety Guardrails */}
        <div className="space-y-4 rounded-xl border border-slate-800/90 bg-[#0b1120] p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-slate-200">Omega Recovery & Safety</h2>
            <RefreshCw className="h-4 w-4 text-violet-400" />
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs">
            <div className="font-medium text-slate-300">Crash-Safe Checkpoint Status</div>
            <div className="mt-1 font-mono text-slate-400">
              {activeRun?.checkpoint
                ? `superstep ${activeRun.checkpoint.superstep} (${activeRun.checkpoint.phase})`
                : "No interrupted workflow checkpoints detected."}
            </div>
          </div>
          <div className="space-y-1.5 text-xs">
            <div className="flex items-center gap-1.5 font-medium text-slate-300">
              <Lock className="h-3.5 w-3.5 text-cyan-400" />
              Enforced Safety Guardrails
            </div>
            <ul className="space-y-1 text-slate-400">
              <li>Auto-merge disabled: {String(safetyPolicy.autoMergeDisabled ?? true)}</li>
              <li>
                Direct default branch edits blocked:{" "}
                {String(safetyPolicy.directDefaultBranchModificationForbidden ?? true)}
              </li>
              <li>
                Isolated Git branches required:{" "}
                {String(safetyPolicy.isolatedBranchesRequired ?? true)}
              </li>
              <li>
                Human review required: {String(safetyPolicy.humanReviewRequired ?? true)}
              </li>
            </ul>
          </div>
        </div>
      </div>

      {/* 6-Agent Pipeline Blueprint */}
      <div className="rounded-xl border border-slate-800/90 bg-[#0b1120] p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium text-slate-200">
            Autonomous Six-Agent Pipeline Blueprint
          </h2>
          <StatusBadge label="SIX AGENTS IMPLEMENTED" tone="purple" />
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {agents.map((agent) => (
            <div
              key={agent.role}
              className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                  <Bot className="h-3.5 w-3.5 text-cyan-400" />
                  <span>
                    {agent.order}. {agent.name}
                  </span>
                </div>
                <StatusBadge label="READY" tone="cyan" />
              </div>
              <p className="mt-2 text-xs text-slate-400">{agent.summary}</p>
              <div className="mt-2 font-mono text-[11px] text-blue-300/90">
                {agent.workerBacking}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
