import { FileText, GitPullRequest, ShieldCheck, Wrench } from "lucide-react";
import type { MorningReport } from "../types";
import { StatusBadge } from "./StatusBadge";

interface MorningReportSectionProps {
  reports: MorningReport[];
}

function formatDuration(durationMs: number | undefined): string {
  if (!durationMs || durationMs < 0) return "unknown";
  const seconds = Math.round(durationMs / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${seconds % 60}s`;
}

export function MorningReportSection({ reports }: MorningReportSectionProps) {
  const latest = reports[0] ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-100">Morning Report</h1>
          <p className="text-sm text-slate-400">
            Honest overnight audit log: run timeline, agent outcomes, tests, SonarQube gate results,
            failures, recovery events, and human follow-ups.
          </p>
        </div>
        <StatusBadge label={`${reports.length} SAVED REPORTS`} tone="blue" />
      </div>

      {!latest ? (
        <div className="rounded-xl border border-slate-800/90 bg-[#0b1120] px-6 py-12 text-center">
          <FileText className="mx-auto h-8 w-8 text-slate-500" />
          <h2 className="mt-3 text-sm font-medium text-slate-200">
            No Morning Reports Generated Yet
          </h2>
          <p className="mx-auto mt-1 max-w-lg text-xs text-slate-500">
            Morning Reports are compiled strictly from completed Night Shift executions in{" "}
            <code className="text-slate-400">reports/</code>. Run{" "}
            <code className="text-slate-400">npm run run -- --repo owner/name</code> to produce the
            first report.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-800/90 bg-[#0b1120] p-4 text-xs text-slate-400">
            <div className="flex flex-wrap gap-x-6 gap-y-1 font-mono">
              <span>
                Run: <span className="text-slate-200">{latest.runId}</span>
              </span>
              <span>
                Started: <span className="text-slate-200">{latest.startedAt ?? "unknown"}</span>
              </span>
              <span>
                Finished: <span className="text-slate-200">{latest.finishedAt ?? latest.generatedAt}</span>
              </span>
              <span>
                Duration: <span className="text-slate-200">{formatDuration(latest.durationMs)}</span>
              </span>
              <span>
                Restarts: <span className="text-slate-200">{latest.restarts ?? 0}</span>
              </span>
            </div>
            <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1">
              <span>
                Repositories inspected:{" "}
                <span className="text-slate-200">
                  {(latest.repositoriesInspected ?? [latest.repositoryFullName]).join(", ")}
                </span>
              </span>
              <span>
                Accepted / rejected:{" "}
                <span className="text-slate-200">
                  {latest.issuesAccepted ?? 0} / {latest.issuesRejected ?? 0}
                </span>
              </span>
              <span>
                Changes attempted: <span className="text-slate-200">{latest.changesAttempted ?? 0}</span>
              </span>
              {latest.logsPath && (
                <span>
                  Log: <span className="font-mono text-slate-300">{latest.logsPath}</span>
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-800/90 bg-[#0b1120] p-4">
              <div className="text-xs text-slate-400">Tasks Investigated</div>
              <div className="mt-1 font-mono text-2xl font-semibold text-slate-100">
                {latest.tasksInvestigated.length}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800/90 bg-[#0b1120] p-4">
              <div className="text-xs text-slate-400">Issues Fixed</div>
              <div className="mt-1 font-mono text-2xl font-semibold text-emerald-400">
                {latest.issuesFixedCount}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800/90 bg-[#0b1120] p-4">
              <div className="text-xs text-slate-400">Files Modified</div>
              <div className="mt-1 font-mono text-2xl font-semibold text-cyan-300">
                {latest.filesModified.length}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800/90 bg-[#0b1120] p-4">
              <div className="text-xs text-slate-400">SonarQube Gate</div>
              <div className="mt-1 flex items-center gap-2 font-mono text-xl font-semibold text-slate-100">
                <ShieldCheck className="h-5 w-5 text-cyan-400" />
                {latest.sonarQubeGateStatus}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-800/90 bg-[#0b1120] p-4">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-200">
                <GitPullRequest className="h-4 w-4 text-blue-400" />
                Pull Requests Prepared ({latest.pullRequestsCreated.length})
              </div>
              <div className="mt-3 space-y-2 text-xs">
                {latest.pullRequestsCreated.length === 0 ? (
                  <div className="text-slate-500">No pull requests were created.</div>
                ) : (
                  latest.pullRequestsCreated.map((pr) => (
                    <div
                      key={pr.number}
                      className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2"
                    >
                      <span className="font-mono text-slate-200">
                        #{pr.number} {pr.title}
                      </span>
                      <StatusBadge label={pr.state.toUpperCase()} tone="cyan" />
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-800/90 bg-[#0b1120] p-4">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-200">
                <Wrench className="h-4 w-4 text-amber-400" />
                Human Intervention Required ({latest.humanInterventionRequired.length})
              </div>
              <div className="mt-3 space-y-2 text-xs text-slate-400">
                {latest.humanInterventionRequired.length === 0 ? (
                  <div className="text-slate-500">None.</div>
                ) : (
                  latest.humanInterventionRequired.map((item) => (
                    <div
                      key={item.taskId}
                      className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2"
                    >
                      <div className="font-medium text-amber-200">{item.title}</div>
                      <div className="mt-0.5 text-slate-400">{item.reason}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="rounded-xl border border-slate-800/90 bg-[#0b1120] p-4 text-xs">
              <div className="text-sm font-medium text-slate-200">Tasks Investigated</div>
              <div className="mt-2 space-y-1.5">
                {latest.tasksInvestigated.length === 0 ? (
                  <div className="text-slate-500">None.</div>
                ) : (
                  latest.tasksInvestigated.map((task) => (
                    <div key={task.id} className="rounded border border-slate-800 bg-slate-950/60 px-2 py-1.5">
                      <div className="flex justify-between gap-2">
                        <span className="truncate text-slate-300">{task.title}</span>
                        <span className="font-mono uppercase text-slate-400">{task.outcome}</span>
                      </div>
                      <div className="mt-0.5 text-slate-500">
                        {task.risk} risk · {task.reason ?? task.reason}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-800/90 bg-[#0b1120] p-4 text-xs">
              <div className="text-sm font-medium text-slate-200">Tests Executed</div>
              <div className="mt-2 space-y-1.5">
                {latest.testsExecuted.length === 0 ? (
                  <div className="text-slate-500">No test commands executed.</div>
                ) : (
                  latest.testsExecuted.map((test, index) => (
                    <div key={`${test.command}-${index}`} className="flex justify-between gap-2 rounded border border-slate-800 bg-slate-950/60 px-2 py-1.5">
                      <span className="truncate font-mono text-slate-300">{test.command}</span>
                      <span className={test.passed > 0 ? "text-emerald-400" : "text-rose-400"}>
                        {test.passed > 0 ? "PASS" : "FAIL"} (exit {test.exitCode})
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-800/90 bg-[#0b1120] p-4 text-xs">
              <div className="text-sm font-medium text-slate-200">Tirion Attempts</div>
              <div className="mt-2 space-y-1.5">
                {!latest.tirionAttempts || latest.tirionAttempts.length === 0 ? (
                  <div className="text-slate-500">No Tirion attempts recorded.</div>
                ) : (
                  latest.tirionAttempts.map((attempt, index) => (
                    <div key={index} className="rounded border border-slate-800 bg-slate-950/60 px-2 py-1.5 text-slate-400">
                      Attempt {attempt.attempt}: {attempt.outcome} · ok={String(attempt.ok)} · exit={attempt.exitCode ?? "null"} · session={attempt.sessionId ?? "n/a"}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-800/90 bg-[#0b1120] p-4 text-xs">
              <div className="text-sm font-medium text-slate-200">Failed Operations</div>
              <div className="mt-2 space-y-1.5">
                {!latest.failedOperations || latest.failedOperations.length === 0 ? (
                  <div className="text-slate-500">None.</div>
                ) : (
                  latest.failedOperations.map((note, index) => (
                    <div key={index} className="rounded border border-rose-500/30 bg-rose-500/5 px-2 py-1.5 text-rose-200">
                      [{note.stage}] {note.reason}
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-800/90 bg-[#0b1120] p-4 text-xs">
              <div className="text-sm font-medium text-slate-200">Recovered Operations</div>
              <div className="mt-2 space-y-1.5">
                {!latest.recoveredOperations || latest.recoveredOperations.length === 0 ? (
                  <div className="text-slate-500">None.</div>
                ) : (
                  latest.recoveredOperations.map((note, index) => (
                    <div key={index} className="rounded border border-emerald-500/30 bg-emerald-500/5 px-2 py-1.5 text-emerald-200">
                      [{note.stage}] {note.reason}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-800/90 bg-[#0b1120] p-4 text-xs">
            <div className="text-sm font-medium text-slate-200">Final Recommendations</div>
            <ul className="mt-2 list-inside list-disc space-y-1 text-slate-400">
              {(latest.recommendations ?? ["No recommendations recorded."]).map((rec, index) => (
                <li key={index}>{rec}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
