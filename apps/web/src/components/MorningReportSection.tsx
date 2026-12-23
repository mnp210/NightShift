import { FileText, GitPullRequest, ShieldAlert, Wrench } from "lucide-react";
import type { MorningReport } from "../types";
import { StatusBadge, type BadgeTone } from "./StatusBadge";

interface MorningReportSectionProps {
  reports: MorningReport[];
  selectedReportId?: string | null;
  onSelectReport?: (id: string) => void;
  apiError?: string | null;
}

function formatDuration(durationMs: number | undefined): string {
  if (!durationMs || durationMs < 0) return "—";
  const seconds = Math.round(durationMs / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${seconds % 60}s`;
}

function formatIsoShort(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().slice(0, 19).replace("T", " ")} UTC`;
}

function outcomeTone(outcome: string): BadgeTone {
  switch (outcome) {
    case "fixed":
      return "green";
    case "failed":
      return "red";
    case "needs_human":
      return "amber";
    default:
      return "neutral";
  }
}

export function MorningReportSection({
  reports,
  selectedReportId,
  onSelectReport,
  apiError
}: MorningReportSectionProps) {
  const validReports = reports.filter((item) => Boolean(item?.id || item?.runId));
  const report =
    (selectedReportId
      ? validReports.find((r) => (r.id || r.runId) === selectedReportId)
      : null) ??
    validReports[0] ??
    null;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-[20px] font-semibold leading-[28px] tracking-[-0.4px] text-[#F1F5F9]">
            Morning Report
          </h1>
          <p className="text-[13px] text-[#94A3B8]">
            Verified overnight outcomes, separate metric buckets, tests, and honest gate status.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {validReports.length > 1 && onSelectReport && (
            <select
              id="report-select"
              name="reportSelect"
              value={report?.id ?? report?.runId ?? ""}
              onChange={(e) => onSelectReport(e.target.value)}
              aria-label="Select morning report"
              className="rounded-[6px] border border-[#232B3B] bg-[#10141D] px-2.5 py-1.5 font-mono text-[12px] text-[#E2E8F0] focus:border-[#22D3EE] focus:outline-none"
            >
              {validReports.map((item, idx) => (
                <option key={`${item.id || item.runId}-${idx}`} value={item.id || item.runId}>
                  {item.runId || item.id} ({item.repositoryFullName || "unknown"})
                </option>
              ))}
            </select>
          )}
          <StatusBadge label={`${validReports.length} SAVED`} tone="blue" />
        </div>
      </div>

      {!report ? (
        <div className="rounded-[8px] border border-[#232B3B] bg-[#151A25] px-6 py-12 text-center">
          <FileText className="mx-auto h-7 w-7 text-[#7C8B9E]" />
          <h2 className="mt-3 text-[14px] font-semibold text-[#F1F5F9]">
            {apiError ? "Morning Reports Unavailable" : "No Morning Reports Generated Yet"}
          </h2>
          <p className="mx-auto mt-1 max-w-lg text-[12px] text-[#7C8B9E]">
            {apiError
              ? "Start the backend API (npm run dev:api) to load saved Morning Reports."
              : "Morning Reports are compiled strictly from completed Night Shift executions in reports/."}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Executive Summary */}
          <section className="overflow-hidden rounded-[8px] border border-[#232B3B] bg-[#151A25]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#232B3B] px-4 py-3">
              <div className="flex items-center gap-2.5">
                <span className="text-[14px] font-semibold text-[#F1F5F9]">
                  Executive Summary
                </span>
                <span className="font-mono text-[12px] text-[#67E8F9]">{report.runId}</span>
              </div>
              <StatusBadge
                label={
                  report.issuesFixedCount > 0
                    ? "VERIFIED FIX"
                    : report.humanInterventionRequired.length > 0
                      ? "NEEDS HUMAN REVIEW"
                      : "COMPLETED"
                }
                tone={
                  report.issuesFixedCount > 0
                    ? "green"
                    : report.humanInterventionRequired.length > 0
                      ? "amber"
                      : "cyan"
                }
                dot
              />
            </div>

            <div className="grid grid-cols-2 gap-px bg-[#232B3B] sm:grid-cols-3 lg:grid-cols-5">
              <SummaryCell label="Repository" value={report.repositoryFullName} mono />
              <SummaryCell label="Session Start" value={formatIsoShort(report.startedAt)} mono />
              <SummaryCell
                label="Session End"
                value={formatIsoShort(report.finishedAt ?? report.generatedAt)}
                mono
              />
              <SummaryCell label="Duration" value={formatDuration(report.durationMs)} mono />
              <SummaryCell label="Restarts" value={String(report.restarts ?? 0)} mono />
            </div>
          </section>

          {/* 8-Cell Results Breakdown (strictly separated counts) */}
          <section className="overflow-hidden rounded-[8px] border border-[#232B3B] bg-[#232B3B]">
            <div className="grid grid-cols-2 gap-px sm:grid-cols-4 lg:grid-cols-8">
              <CountCell
                label="Discovered"
                value={report.issuesDiscoveredCount ?? report.tasksInvestigated.length}
              />
              <CountCell label="Selected" value={report.issuesSelectedCount ?? 0} />
              <CountCell label="Deferred" value={report.issuesDeferredCount ?? 0} />
              <CountCell label="Policy-Skipped" value={report.issuesSkippedByPolicyCount ?? 0} />
              <CountCell label="Attempted" value={report.changesAttempted ?? 0} />
              <CountCell
                label="Verified"
                value={report.issuesFixedCount}
                valueClass={report.issuesFixedCount > 0 ? "text-[#34D399]" : "text-[#F1F5F9]"}
              />
              <CountCell
                label="Rejected"
                value={report.issuesRejected ?? 0}
                valueClass={(report.issuesRejected ?? 0) > 0 ? "text-[#F87171]" : "text-[#F1F5F9]"}
              />
              <CountCell
                label="Pending Review"
                value={report.humanInterventionRequired.length}
                valueClass={
                  report.humanInterventionRequired.length > 0
                    ? "text-[#FBBF24]"
                    : "text-[#F1F5F9]"
                }
              />
            </div>
          </section>

          {/* Fix Details + Files Modified */}
          <section className="overflow-hidden rounded-[8px] border border-[#232B3B] bg-[#151A25]">
            <div className="flex items-center justify-between border-b border-[#232B3B] px-4 py-3">
              <h2 className="text-[14px] font-semibold text-[#F1F5F9]">
                Tasks & Fix Details ({report.tasksInvestigated.length})
              </h2>
              <span className="font-mono text-[12px] text-[#7C8B9E]">
                {report.filesModified.length} file(s) modified
              </span>
            </div>

            {report.filesModified.length > 0 && (
              <div className="border-b border-[#232B3B] bg-[#10141D] px-4 py-2.5 text-[12px]">
                <span className="mr-2 text-[#7C8B9E]">Modified files:</span>
                {report.filesModified.map((file) => (
                  <code
                    key={file}
                    className="mr-2 rounded-[4px] border border-[#232B3B] bg-[#0B0E14] px-2 py-0.5 text-[#67E8F9]"
                  >
                    {file}
                  </code>
                ))}
              </div>
            )}

            {report.tasksInvestigated.length === 0 ? (
              <div className="px-4 py-8 text-center text-[12px] text-[#7C8B9E]">
                No tasks were investigated in this run.
              </div>
            ) : (
              <div className="divide-y divide-[#232B3B]">
                {report.tasksInvestigated.map((task, idx) => (
                  <div
                    key={`${task.id}-${idx}`}
                    className="flex flex-col gap-1.5 px-4 py-3 text-[12px] sm:flex-row sm:items-start sm:justify-between"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[#67E8F9]">{task.id}</span>
                        <span className="font-medium text-[#F1F5F9]">{task.title}</span>
                      </div>
                      <p className="mt-1 max-h-24 overflow-y-auto whitespace-pre-wrap break-words text-[#94A3B8]">
                        <span className="font-mono uppercase text-[#7C8B9E]">{task.risk} risk</span>
                        {task.reason ? ` · ${task.reason}` : ""}
                      </p>
                    </div>
                    <StatusBadge
                      label={task.outcome.toUpperCase()}
                      tone={outcomeTone(task.outcome)}
                    />
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Test Results + Honest Quality Gate */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <section className="rounded-[8px] border border-[#232B3B] bg-[#151A25] p-4">
              <h2 className="text-[14px] font-semibold text-[#F1F5F9]">Test Results</h2>
              {report.testsExecuted.length === 0 ? (
                <p className="mt-3 text-[12px] text-[#7C8B9E]">No test commands were executed.</p>
              ) : (
                <div className="mt-3 divide-y divide-[#232B3B] text-[12px]">
                  {report.testsExecuted.map((test, index) => (
                    <div
                      key={`${test.command}-${index}`}
                      className="flex items-center justify-between gap-2 py-2.5"
                    >
                      <span className="truncate font-mono text-[#E2E8F0]">{test.command}</span>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="font-mono text-[#7C8B9E]">
                          {Math.round(test.durationMs / 1000)}s
                        </span>
                        <StatusBadge
                          label={test.passed > 0 ? "PASS" : `FAIL (${test.exitCode})`}
                          tone={test.passed > 0 ? "green" : "red"}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-[8px] border border-[#232B3B] bg-[#151A25] p-4">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[#F1F5F9]">
                <ShieldAlert className="h-4 w-4 text-[#FBBF24]" />
                SonarQube Quality Gate
              </div>
              <div className="mt-3 space-y-2.5 text-[12px]">
                <div className="flex items-center justify-between rounded-[6px] border border-[#232B3B] bg-[#10141D] px-3 py-2">
                  <span className="text-[#94A3B8]">
                    {report.sonarQubeGateBranchScoped === false
                      ? `Main-branch baseline (${report.sonarQubeGateBranch ?? "main"})`
                      : `Branch gate (${report.sonarQubeGateBranch ?? "working branch"})`}
                  </span>
                  <StatusBadge
                    label={report.sonarQubeGateStatus}
                    tone={
                      report.sonarQubeGateStatus === "OK"
                        ? report.sonarQubeGateBranchScoped === false
                          ? "amber"
                          : "green"
                        : "red"
                    }
                  />
                </div>
                {report.sonarQubeGateBranchScoped === false && (
                  <div className="rounded-[6px] border border-[#FBBF24]/30 bg-[#2D210B] px-3 py-2 text-[#FCD34D]">
                    <strong>Feature-branch analysis unavailable:</strong> SonarQube Cloud Free does
                    not analyze feature branches. The main-branch baseline is{" "}
                    <strong>not</strong> proof that the proposed branch passed.
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* Pull Requests + Human Intervention */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <section className="rounded-[8px] border border-[#232B3B] bg-[#151A25] p-4">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[#F1F5F9]">
                <GitPullRequest className="h-4 w-4 text-[#60A5FA]" />
                Pull Requests ({report.pullRequestsCreated.length})
              </div>
              <div className="mt-3 space-y-2 text-[12px]">
                {report.pullRequestsCreated.length === 0 ? (
                  <p className="text-[#7C8B9E]">
                    No pull requests were created. Changes stay isolated for human review.
                  </p>
                ) : (
                  report.pullRequestsCreated.map((pr) => (
                    <div
                      key={pr.number}
                      className="flex items-center justify-between gap-2 rounded-[6px] border border-[#232B3B] bg-[#10141D] px-3 py-2"
                    >
                      <span className="truncate font-mono text-[#E2E8F0]">
                        #{pr.number} {pr.title}
                      </span>
                      <StatusBadge label={pr.state.toUpperCase()} tone="cyan" />
                    </div>
                  ))
                )}
              </div>
            </section>

            <section className="rounded-[8px] border border-[#232B3B] bg-[#151A25] p-4">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[#F1F5F9]">
                <Wrench className="h-4 w-4 text-[#FBBF24]" />
                Human Intervention ({report.humanInterventionRequired.length})
              </div>
              <div className="mt-3 max-h-48 space-y-1.5 overflow-y-auto text-[12px]">
                {report.humanInterventionRequired.length === 0 ? (
                  <p className="text-[#7C8B9E]">None.</p>
                ) : (
                  report.humanInterventionRequired.map((item, idx) => (
                    <div
                      key={`${item.taskId}-${idx}`}
                      className="rounded-[6px] border border-[#FBBF24]/25 bg-[#2D210B]/60 px-3 py-2"
                    >
                      <div className="font-medium text-[#FCD34D]">{item.title}</div>
                      <div className="mt-0.5 text-[#94A3B8]">{item.reason}</div>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>

          {/* Execution Evidence: Tirion Attempts / Failed / Recovered */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <EvidenceCard title="Tirion Attempts">
              {!report.tirionAttempts || report.tirionAttempts.length === 0 ? (
                <p className="text-[#7C8B9E]">No Tirion attempts recorded.</p>
              ) : (
                report.tirionAttempts.map((attempt, idx) => (
                  <div
                    key={idx}
                    className="rounded-[4px] border border-[#232B3B] bg-[#10141D] px-2.5 py-1.5 font-mono text-[11px] text-[#94A3B8]"
                  >
                    #{attempt.attempt} · {attempt.outcome} · exit={attempt.exitCode ?? "null"} ·{" "}
                    {attempt.sessionId ?? "n/a"}
                  </div>
                ))
              )}
            </EvidenceCard>

            <EvidenceCard title="Failed Operations">
              {!report.failedOperations || report.failedOperations.length === 0 ? (
                <p className="text-[#7C8B9E]">None.</p>
              ) : (
                report.failedOperations.map((note, idx) => (
                  <div
                    key={idx}
                    className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words rounded-[4px] border border-[#F87171]/30 bg-[#331419]/60 px-2.5 py-1.5 text-[#FCA5A5]"
                  >
                    [{note.stage}] {note.reason}
                  </div>
                ))
              )}
            </EvidenceCard>

            <EvidenceCard title="Recovered Operations">
              {!report.recoveredOperations || report.recoveredOperations.length === 0 ? (
                <p className="text-[#7C8B9E]">None.</p>
              ) : (
                report.recoveredOperations.map((note, idx) => (
                  <div
                    key={idx}
                    className="rounded-[4px] border border-[#34D399]/30 bg-[#0B2E26]/60 px-2.5 py-1.5 text-[#4EDEA3]"
                  >
                    [{note.stage}] {note.reason}
                  </div>
                ))
              )}
            </EvidenceCard>
          </div>
        </div>
      )}
    </div>
  );
}

function SummaryCell({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0 bg-[#151A25] px-4 py-3">
      <div className="text-[11px] font-medium text-[#7C8B9E]">{label}</div>
      <div title={value} className={`mt-1 truncate text-[12px] text-[#F1F5F9] ${mono ? "font-mono" : ""}`}>
        {value}
      </div>
    </div>
  );
}

function CountCell({
  label,
  value,
  valueClass = "text-[#F1F5F9]"
}: {
  label: string;
  value: number;
  valueClass?: string;
}) {
  return (
    <div className="bg-[#151A25] px-3 py-3">
      <div className="truncate text-[11px] font-medium text-[#7C8B9E]">{label}</div>
      <div className={`mt-1 font-mono text-[20px] font-semibold leading-[26px] ${valueClass}`}>
        {value}
      </div>
    </div>
  );
}

function EvidenceCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-[8px] border border-[#232B3B] bg-[#151A25] p-4 text-[12px]">
      <h3 className="text-[13px] font-semibold text-[#F1F5F9]">{title}</h3>
      <div className="mt-2.5 space-y-1.5">{children}</div>
    </section>
  );
}
