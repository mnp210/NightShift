import { FileText, GitPullRequest, ShieldAlert, Wrench } from "lucide-react";
import type { MorningReport } from "../types";
import {
  BandHeading,
  DiagnosticDisclosure,
  SignalTag,
  type SignalTone
} from "./ui";
import { splitDiagnosticText } from "./diagnostics";

interface MorningReportSectionProps {
  reports: MorningReport[];
  selectedReportId?: string | null;
  onSelectReport?: (id: string) => void;
  apiError?: string | null;
}

function formatDuration(durationMs: number | undefined): string {
  if (!durationMs || durationMs < 0) return "—";
  const secs = Math.round(durationMs / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  return `${mins}m ${secs % 60}s`;
}

function formatUtc(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().slice(0, 19).replace("T", " ")} UTC`;
}

function outcomeTone(outcome: string): SignalTone {
  switch (outcome) {
    case "fixed":
      return "ok";
    case "failed":
      return "fail";
    case "needs_human":
      return "warn";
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

  const hasFailures =
    (report?.failedOperations?.length ?? 0) > 0 || (report?.failedTasks.length ?? 0) > 0;
  const finalLabel = !report
    ? "NONE"
    : hasFailures
      ? "FAILED"
      : report.issuesFixedCount > 0
        ? "VERIFIED FIX"
        : report.humanInterventionRequired.length > 0
          ? "NEEDS HUMAN REVIEW"
          : "COMPLETED";
  const finalTone: SignalTone = hasFailures
    ? "fail"
    : report && report.issuesFixedCount > 0
      ? "ok"
      : report && report.humanInterventionRequired.length > 0
        ? "warn"
        : "ok";

  return (
    <div className="space-y-8">
      {/* Header */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.1em] text-[#E8A23B]">
            Engineering Audit Record
          </p>
          <h1 className="mt-1 font-display text-[24px] font-semibold leading-[30px] tracking-[-0.03em] text-[#F4F4F1]">
            Morning Report
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {validReports.length > 1 && onSelectReport && (
            <select
              id="report-select"
              name="reportSelect"
              value={report?.id ?? report?.runId ?? ""}
              onChange={(e) => onSelectReport(e.target.value)}
              aria-label="Select morning report"
              className="rounded-[4px] border border-[#27272D] bg-[#111114] px-2.5 py-1.5 font-mono text-[11px] text-[#F4F4F1] focus:border-[#E8A23B] focus:outline-none"
            >
              {validReports.map((item, idx) => (
                <option key={`${item.id || item.runId}-${idx}`} value={item.id || item.runId}>
                  {item.runId || item.id} ({item.repositoryFullName || "unknown"})
                </option>
              ))}
            </select>
          )}
          <SignalTag label={`${validReports.length} SAVED`} tone="neutral" />
        </div>
      </header>

      {!report ? (
        <div className="rounded-[6px] border border-[#27272D] bg-[#111114] px-6 py-16 text-center">
          <FileText className="mx-auto h-7 w-7 text-[#83838F]" />
          <h2 className="mt-3 font-display text-[15px] font-semibold text-[#F4F4F1]">
            {apiError ? "Morning Reports Unavailable" : "No Morning Reports Generated Yet"}
          </h2>
          <p className="mx-auto mt-1 max-w-lg text-[12px] text-[#83838F]">
            {apiError
              ? "Start the backend API to load saved engineering audit reports."
              : "Reports are generated strictly from completed or failed Night Shift runs."}
          </p>
        </div>
      ) : (
        <div className="space-y-8">
          {/* Executive Summary Band */}
          <section className="overflow-hidden rounded-[6px] border border-[#27272D] bg-[#111114]">
            <div
              aria-hidden="true"
              className={`h-[2px] w-full ${
                hasFailures
                  ? "bg-[#E35D56]"
                  : report.issuesFixedCount > 0
                    ? "bg-[#2FB886]"
                    : report.humanInterventionRequired.length > 0
                      ? "bg-[#D9A641]"
                      : "bg-[#2FB886]"
              }`}
            />
            <div className="p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-[#83838F]">
                      HISTORICAL EXECUTION
                    </span>
                    <span className="font-mono text-[12px] text-[#E8A23B]">{report.runId}</span>
                  </div>
                  <h2 className="mt-1 font-display text-[20px] font-semibold text-[#F4F4F1]">
                    {report.repositoryFullName}
                  </h2>
                </div>
                <SignalTag label={finalLabel} tone={finalTone} dot />
              </div>

              <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-[#27272D] pt-4 sm:grid-cols-4">
                <AuditMeta label="Started" value={formatUtc(report.startedAt)} />
                <AuditMeta
                  label="Finished"
                  value={formatUtc(report.finishedAt ?? report.generatedAt)}
                />
                <AuditMeta label="Duration" value={formatDuration(report.durationMs)} />
                <AuditMeta label="Restarts / Recoveries" value={String(report.restarts ?? 0)} />
              </dl>
            </div>
          </section>

          {/* Issue Analysis Ledger (two distinct groups, no 8 boxy cards) */}
          <section className="grid grid-cols-1 gap-8 border-y border-[#27272D] py-6 lg:grid-cols-2">
            <div>
              <div className="mb-3 font-mono text-[10px] uppercase tracking-[0.08em] text-[#83838F]">
                Discovery & Policy Triage
              </div>
              <div className="grid grid-cols-4 gap-4">
                <AuditNumber
                  label="Discovered"
                  value={report.issuesDiscoveredCount ?? report.tasksInvestigated.length}
                />
                <AuditNumber label="Selected" value={report.issuesSelectedCount ?? 0} />
                <AuditNumber label="Deferred" value={report.issuesDeferredCount ?? 0} />
                <AuditNumber label="Policy-Skipped" value={report.issuesSkippedByPolicyCount ?? 0} />
              </div>
            </div>

            <div className="lg:border-l lg:border-[#27272D] lg:pl-8">
              <div className="mb-3 font-mono text-[10px] uppercase tracking-[0.08em] text-[#83838F]">
                Execution Outcomes
              </div>
              <div className="grid grid-cols-4 gap-4">
                <AuditNumber label="Attempted" value={report.changesAttempted ?? 0} />
                <AuditNumber
                  label="Accepted"
                  value={report.issuesAccepted ?? report.issuesFixedCount}
                  tone={
                    (report.issuesAccepted ?? report.issuesFixedCount) > 0
                      ? "text-[#2FB886]"
                      : "text-[#F4F4F1]"
                  }
                />
                <AuditNumber
                  label="Rejected"
                  value={report.issuesRejected ?? 0}
                  tone={(report.issuesRejected ?? 0) > 0 ? "text-[#E35D56]" : "text-[#F4F4F1]"}
                />
                <AuditNumber
                  label="Human Review"
                  value={report.humanInterventionRequired.length}
                  tone={
                    report.humanInterventionRequired.length > 0
                      ? "text-[#D9A641]"
                      : "text-[#F4F4F1]"
                  }
                />
              </div>
            </div>
          </section>

          {/* Verification + Honest SonarQube Verdict */}
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
            <section>
              <BandHeading title="Verification Checks" meta="local repository suite" />
              {report.testsExecuted.length === 0 ? (
                <p className="border-t border-[#27272D] pt-4 text-[12px] text-[#83838F]">
                  No test, typecheck, lint, or build commands were executed.
                </p>
              ) : (
                <div className="divide-y divide-[#27272D] border-y border-[#27272D] text-[12px]">
                  {report.testsExecuted.map((test, index) => (
                    <div
                      key={`${test.command}-${index}`}
                      className="flex items-center justify-between gap-2 py-2.5"
                    >
                      <span className="truncate font-mono text-[#F4F4F1]">{test.command}</span>
                      <div className="flex shrink-0 items-center gap-3">
                        <span className="font-mono text-[11px] text-[#83838F]">
                          {Math.round(test.durationMs / 1000)}s
                        </span>
                        <SignalTag
                          label={test.passed > 0 ? "PASS" : `FAIL (${test.exitCode})`}
                          tone={test.passed > 0 ? "ok" : "fail"}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section>
              <BandHeading
                title="SonarQube Quality Gate"
                action={<ShieldAlert className="h-4 w-4 text-[#D9A641]" />}
              />
              <div className="space-y-3 border-t border-[#27272D] pt-4 text-[12px]">
                <div className="flex items-center justify-between">
                  <span className="text-[#B0B0B8]">
                    {report.sonarQubeGateBranchScoped === false
                      ? `Main-branch baseline (${report.sonarQubeGateBranch ?? "main"})`
                      : `Branch gate (${report.sonarQubeGateBranch ?? "working branch"})`}
                  </span>
                  <SignalTag
                    label={report.sonarQubeGateStatus}
                    tone={
                      report.sonarQubeGateStatus === "OK"
                        ? report.sonarQubeGateBranchScoped === false
                          ? "warn"
                          : "ok"
                        : report.sonarQubeGateStatus === "NOT_CONFIGURED" ||
                            report.sonarQubeGateStatus === "NONE" ||
                            report.sonarQubeGateStatus === "WARN"
                          ? "warn"
                          : "fail"
                    }
                  />
                </div>
                {report.sonarQubeGateBranchScoped === false && (
                  <p className="rounded-[4px] border border-[#D9A641]/30 bg-[#261E0F] px-3 py-2.5 leading-[18px] text-[#ECC66E]">
                    <strong>Branch-scoped verification unavailable:</strong> SonarQube Cloud Free
                    analyzes <code>main</code> only. Local test success is{" "}
                    <strong>not</strong> independent SonarQube verification.
                  </p>
                )}
              </div>
            </section>
          </div>

          {/* Fix Details / Task Audit Trail */}
          <section>
            <BandHeading
              title={`Fix Details & Task Audit (${report.tasksInvestigated.length})`}
              meta={`${report.filesModified.length} file(s) modified`}
            />

            {report.filesModified.length > 0 && (
              <div className="mb-3 flex flex-wrap items-center gap-2 text-[12px]">
                <span className="font-mono text-[11px] text-[#83838F]">Modified files:</span>
                {report.filesModified.map((file) => (
                  <code
                    key={file}
                    className="rounded-[4px] border border-[#27272D] bg-[#16161A] px-2 py-0.5 text-[11px] text-[#E8A23B]"
                  >
                    {file}
                  </code>
                ))}
              </div>
            )}

            <div className="divide-y divide-[#27272D] border-y border-[#27272D]">
              {report.tasksInvestigated.length === 0 ? (
                <div className="py-10 text-center text-[12px] text-[#83838F]">
                  No tasks were investigated in this run.
                </div>
              ) : (
                report.tasksInvestigated.map((task, idx) => {
                  const info = task.reason ? splitDiagnosticText(task.reason, 130) : null;
                  return (
                    <div
                      key={`${task.id}-${idx}`}
                      className="flex flex-col gap-2 py-3.5 text-[12px] sm:flex-row sm:items-start sm:justify-between"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] text-[#E8A23B]">{task.id}</span>
                          <span className="font-medium text-[#F4F4F1]">{task.title}</span>
                          <span className="font-mono text-[10px] uppercase text-[#83838F]">
                            {task.risk} risk
                          </span>
                        </div>
                        {info && (
                          <div className="mt-1">
                            {info.hasDetails && task.reason ? (
                              <DiagnosticDisclosure
                                summary={info.summary}
                                detail={task.reason}
                                label="Expand details"
                                tone={task.outcome === "failed" ? "fail" : "neutral"}
                              />
                            ) : (
                              <p className="text-[#B0B0B8]">{info.summary}</p>
                            )}
                          </div>
                        )}
                      </div>
                      <SignalTag
                        label={task.outcome.toUpperCase()}
                        tone={outcomeTone(task.outcome)}
                      />
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* Publishing + Human Review */}
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
            <section>
              <BandHeading
                title="Publishing & Pull Requests"
                meta={`${report.pullRequestsCreated.length} created`}
                action={<GitPullRequest className="h-4 w-4 text-[#5C9BE0]" />}
              />
              <div className="border-t border-[#27272D] pt-3 text-[12px]">
                {report.pullRequestsCreated.length === 0 ? (
                  <p className="text-[#83838F]">
                    No pull requests created. Changes remain on isolated branches awaiting review.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {report.pullRequestsCreated.map((pr) => (
                      <div
                        key={pr.number}
                        className="flex items-center justify-between gap-2 border-b border-[#27272D] pb-2"
                      >
                        <a
                          href={pr.url}
                          target="_blank"
                          rel="noreferrer"
                          className="truncate font-mono text-[#E8A23B] hover:underline"
                        >
                          #{pr.number} {pr.title}
                        </a>
                        <SignalTag label={pr.state.toUpperCase()} tone="info" />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            <section>
              <BandHeading
                title="Human Intervention"
                meta={`${report.humanInterventionRequired.length} item(s)`}
                action={<Wrench className="h-4 w-4 text-[#D9A641]" />}
              />
              <div className="max-h-52 space-y-2 overflow-y-auto border-t border-[#27272D] pt-3 text-[12px]">
                {report.humanInterventionRequired.length === 0 ? (
                  <p className="text-[#83838F]">None required.</p>
                ) : (
                  report.humanInterventionRequired.map((item, idx) => (
                    <div
                      key={`${item.taskId}-${idx}`}
                      className="rounded-[4px] border border-[#D9A641]/25 bg-[#261E0F]/50 px-3 py-2"
                    >
                      <div className="font-medium text-[#ECC66E]">{item.title}</div>
                      <div className="mt-0.5 text-[#B0B0B8]">{item.reason}</div>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>

          {/* Diagnostic Evidence */}
          <div className="grid grid-cols-1 gap-6 border-t border-[#27272D] pt-6 lg:grid-cols-3">
            <EvidenceColumn title="Tirion Attempts">
              {!report.tirionAttempts || report.tirionAttempts.length === 0 ? (
                <p className="text-[#83838F]">No Tirion attempts recorded.</p>
              ) : (
                report.tirionAttempts.map((attempt, idx) => (
                  <div
                    key={idx}
                    className="rounded-[4px] border border-[#27272D] bg-[#111114] px-2.5 py-2 font-mono text-[11px] text-[#B0B0B8]"
                  >
                    #{attempt.attempt} · {attempt.outcome} · exit={attempt.exitCode ?? "null"} ·{" "}
                    {attempt.sessionId ?? "n/a"}
                  </div>
                ))
              )}
            </EvidenceColumn>

            <EvidenceColumn title="Failed Operations">
              {!report.failedOperations || report.failedOperations.length === 0 ? (
                <p className="text-[#83838F]">None.</p>
              ) : (
                report.failedOperations.map((note, idx) => {
                  const info = splitDiagnosticText(note.reason, 120);
                  return (
                    <div
                      key={idx}
                      className="rounded-[4px] border border-[#E35D56]/35 bg-[#2B1413]/60 px-3 py-2"
                    >
                      <div className="mb-1 font-mono text-[10px] uppercase text-[#E35D56]">
                        {note.stage}
                      </div>
                      {info.hasDetails ? (
                        <DiagnosticDisclosure
                          summary={info.summary}
                          detail={note.reason}
                          label="Expand stderr"
                          tone="fail"
                        />
                      ) : (
                        <p className="text-[#F2938E]">{info.summary}</p>
                      )}
                    </div>
                  );
                })
              )}
            </EvidenceColumn>

            <EvidenceColumn title="Recovered Operations">
              {!report.recoveredOperations || report.recoveredOperations.length === 0 ? (
                <p className="text-[#83838F]">None.</p>
              ) : (
                report.recoveredOperations.map((note, idx) => (
                  <div
                    key={idx}
                    className="rounded-[4px] border border-[#2FB886]/30 bg-[#0D241C]/60 px-3 py-2 text-[#5AD4A5]"
                  >
                    [{note.stage}] {note.reason}
                  </div>
                ))
              )}
            </EvidenceColumn>
          </div>
        </div>
      )}
    </div>
  );
}

function AuditMeta({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="font-mono text-[10px] uppercase tracking-[0.06em] text-[#83838F]">{label}</dt>
      <dd title={value} className="mt-1 truncate font-mono text-[12px] text-[#F4F4F1]">
        {value}
      </dd>
    </div>
  );
}

function AuditNumber({
  label,
  value,
  tone = "text-[#F4F4F1]"
}: {
  label: string;
  value: number;
  tone?: string;
}) {
  return (
    <div>
      <div className="truncate font-mono text-[11px] text-[#83838F]">{label}</div>
      <div className={`mt-1 font-mono text-[26px] font-semibold leading-[30px] ${tone}`}>
        {value}
      </div>
    </div>
  );
}

function EvidenceColumn({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="text-[12px]">
      <h3 className="font-display text-[13px] font-semibold text-[#F4F4F1]">{title}</h3>
      <div className="mt-2.5 space-y-2">{children}</div>
    </section>
  );
}
