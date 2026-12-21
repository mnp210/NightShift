import fs from "node:fs";
import path from "node:path";
import type { CheckpointState, LogEvent } from "../types/index.js";

export function renderMorningReport(options: {
  checkpoint: CheckpointState;
  events: readonly LogEvent[];
  sonarProjectKey: string;
  repoPath: string;
}): string {
  const cp = options.checkpoint;
  const decisions = cp.decisions ?? [];
  const eligibleCount = decisions.filter((d) => d.decision === "AUTO_FIX").length;
  const skippedSafetyCount = decisions.filter((d) => d.decision === "SKIP").length;
  const humanReviewCount = decisions.filter((d) => d.decision === "HUMAN_REVIEW").length;

  const fixedAndVerified = cp.verification?.decision === "PASS" ? 1 : 0;
  const rejectedOrBlocked =
    cp.verification && cp.verification.decision !== "PASS"
      ? 1
      : cp.status === "FAILED" || cp.status === "BLOCKED"
        ? 1
        : 0;

  const lines: string[] = [
    "# CodeJanitor morning report",
    "",
    `- Run ID: ${cp.runId}`,
    `- Started / ended: ${cp.startedAt} / ${cp.updatedAt}`,
    `- Repository / branch: ${options.repoPath} (${cp.branch ?? "no branch created"})`,
    `- SonarQube project: ${options.sonarProjectKey}`,
    `- Final status: ${cp.status}`,
    "",
    "## Summary",
    `- Issues inspected: ${cp.issues?.length ?? 0}`,
    `- Eligible: ${eligibleCount}`,
    `- Fixed and verified: ${fixedAndVerified}`,
    `- Rejected / blocked: ${rejectedOrBlocked}`,
    `- Skipped for safety: ${skippedSafetyCount}`,
    `- Deferred for human review: ${humanReviewCount}`,
    "",
    "## Verified changes",
  ];

  if (cp.verification?.decision === "PASS" && cp.selectedDecision) {
    const checksRun =
      cp.localChecks?.commands
        .map((c) => `${c.command} ${c.args.join(" ")} (exit ${c.exitCode})`)
        .join(", ") || "none";
    lines.push(
      `- Issue key: ${cp.issueKey}`,
      `- Root cause / rationale: ${cp.selectedDecision.reason}`,
      `- Files changed: ${cp.localChecks?.changedFiles.join(", ") || "none"}`,
      `- Tests run: ${checksRun}`,
      `- SonarQube quality-gate status: ${cp.sonarGate?.status ?? "UNKNOWN"}`,
      `- Pull request: ${cp.prInfo ? `${cp.prInfo.url} (${cp.prInfo.isDraft ? "DRAFT" : "READY"})` : "not created"}`,
    );
  } else {
    lines.push("- No verified automatic changes were finalized in this run.");
  }

  const checkpointSavedCount = options.events.filter(
    (e) => e.event === "checkpoint_saved" || e.event.endsWith("_completed"),
  ).length;

  lines.push(
    "",
    "## Recovery and reliability",
    `- Checkpoints saved: ${Math.max(checkpointSavedCount, cp.completedSteps.length)}`,
    `- Completed steps: ${cp.completedSteps.join(", ") || "none"}`,
    `- Restarts: ${cp.restarts}`,
    `- Resumed step: ${cp.resumedFromStep ?? "none (fresh run)"}`,
    "",
    "## Needs human attention",
  );

  const attentionItems: string[] = [];
  if (cp.error) {
    attentionItems.push(`Run error/block: ${cp.error}`);
  }
  if (cp.verification && cp.verification.decision !== "PASS") {
    attentionItems.push(
      `Issue ${cp.verification.issueKey} verification is ${cp.verification.decision}: ${cp.verification.evidence.join(" | ")}`,
    );
  }
  if (cp.prInfo && cp.prInfo.isDraft) {
    attentionItems.push(`Draft PR remains open for review: ${cp.prInfo.url}`);
  }
  for (const decision of decisions) {
    if (decision.decision !== "AUTO_FIX") {
      attentionItems.push(`[${decision.risk}] ${decision.issueKey} (${decision.decision}): ${decision.reason}`);
    }
  }

  if (attentionItems.length === 0) {
    lines.push("- None.");
  } else {
    for (const item of attentionItems) {
      lines.push(`- ${item}`);
    }
  }

  return `${lines.join("\n")}\n`;
}

export function writeMorningReport(options: {
  reportsDir: string;
  checkpoint: CheckpointState;
  events: readonly LogEvent[];
  sonarProjectKey: string;
  repoPath: string;
}): string {
  fs.mkdirSync(options.reportsDir, { recursive: true });
  const reportPath = path.join(options.reportsDir, `${options.checkpoint.runId}.md`);
  const content = renderMorningReport(options);
  fs.writeFileSync(reportPath, content, "utf8");
  return reportPath;
}
