import {
  echoModel,
  gatewayModel,
  type ModelProvider,
} from "@future-agi/omega-core";
import {
  agent,
  tool,
  type OmegaAgent,
} from "@future-agi/omega-sdk";
import type { AppConfig } from "../config/index.js";
import {
  enforcePlannerSafety,
  enforceVerifierAcceptance,
  evaluateIssuePolicy,
  validateChangedFilesAllowlist,
} from "../policy/index.js";
import type {
  FixDecision,
  LocalCheckSummary,
  SonarGateResult,
  SonarIssue,
  TirionRunResult,
  VerificationResult,
} from "../types/index.js";
import type { SonarMcpAdapter } from "../integrations/sonar/index.js";

export function createModelProvider(config: Partial<AppConfig>): {
  provider: ModelProvider;
  modelId: string;
} {
  if (config.omegaModelBaseUrl && config.omegaModelApiKey) {
    const providerId = config.omegaModelProviderId || "gateway";
    const provider = gatewayModel({
      id: providerId,
      model: config.omegaModel || "omega-default",
      baseUrl: config.omegaModelBaseUrl,
      apiKey: config.omegaModelApiKey,
    });
    return { provider, modelId: provider.id };
  }
  const provider = echoModel("echo");
  return { provider, modelId: provider.id };
}

export function createCodeJanitorAgents(options: {
  modelId: string;
  sonar: Pick<SonarMcpAdapter, "fetchOpenIssues" | "getQualityGateStatus">;
  branch?: string;
}): {
  scout: OmegaAgent;
  planner: OmegaAgent;
  verifier: OmegaAgent;
} {
  const fetchIssuesTool = tool({
    name: "sonar_fetch_open_issues",
    description: "Read-only SonarQube MCP lookup for OPEN issues on the configured project.",
    inputSchema: {
      branch: "string",
    },
    annotations: { readOnly: true },
    execute: async (input) => {
      const branch = typeof input.branch === "string" && input.branch ? input.branch : options.branch;
      const issues = await options.sonar.fetchOpenIssues({
        branch,
      });
      return { count: issues.length, issues };
    },
  });

  const qualityGateTool = tool({
    name: "sonar_get_quality_gate",
    description: "Read-only SonarQube MCP lookup for branch or PR quality-gate status.",
    inputSchema: {
      branch: "string",
      pullRequest: "string",
    },
    annotations: { readOnly: true },
    execute: async (input) => {
      const branch = typeof input.branch === "string" && input.branch ? input.branch : undefined;
      const pullRequest =
        typeof input.pullRequest === "string" && input.pullRequest ? input.pullRequest : undefined;
      const gate = await options.sonar.getQualityGateStatus({
        branch,
        pullRequest,
      });
      return gate;
    },
  });

  const scout = agent({
    id: "scout",
    name: "Scout Agent",
    model: options.modelId,
    tools: [fetchIssuesTool],
    instructions: [
      "You are the CodeJanitor Scout agent.",
      "Fetch OPEN SonarQube issues (project, rule, file, line, severity, impact) and deduplicate by issue key.",
      "NEVER edit files, change issue status, or decide to merge.",
    ].join("\n"),
  });

  const planner = agent({
    id: "planner",
    name: "Planner Agent",
    model: options.modelId,
    tools: [],
    instructions: [
      "You are the CodeJanitor Planner / Risk agent.",
      "Classify issue risk (LOW, MEDIUM, HIGH), explain likely root cause, and pick at most one LOW-risk issue per cycle.",
      "NEVER approve security, authentication, authorization, cryptography, secrets, or schema migration changes.",
    ].join("\n"),
  });

  const verifier = agent({
    id: "verifier",
    name: "Verifier Agent",
    model: options.modelId,
    tools: [qualityGateTool],
    instructions: [
      "You are the CodeJanitor Verifier agent.",
      "Independently inspect the diff, local test results, and post-fix SonarQube quality-gate result.",
      "NEVER trust claims from Tirion without verified local checks and SonarQube gate evidence.",
    ].join("\n"),
  });

  return { scout, planner, verifier };
}

export function planIssuesDeterministically(options: {
  issues: readonly SonarIssue[];
  hasExistingTests: boolean;
  requiredChecks: readonly string[];
  maxIssuesPerRun: number;
}): {
  decisions: FixDecision[];
  selected: FixDecision | null;
} {
  const ruleCounts = new Map<string, number>();
  for (const issue of options.issues) {
    ruleCounts.set(issue.rule, (ruleCounts.get(issue.rule) ?? 0) + 1);
  }

  const decisions = options.issues.map((issue) => {
    const baseline = evaluateIssuePolicy(issue, {
      hasExistingTests: options.hasExistingTests,
      requiredChecks: [...options.requiredChecks],
      repeatedRuleCount: ruleCounts.get(issue.rule) ?? 1,
    });
    // Enforce deterministic safety guard (model cannot override HIGH/MEDIUM rules)
    return enforcePlannerSafety(issue, baseline, baseline);
  });

  const eligible = decisions
    .filter((d) => d.decision === "AUTO_FIX" && d.risk === "LOW")
    .sort((a, b) => (b.priorityScore ?? 0) - (a.priorityScore ?? 0));

  const selected =
    options.maxIssuesPerRun > 0 && eligible.length > 0 ? eligible[0] : null;

  return { decisions, selected };
}

export function verifyFixDeterministically(options: {
  issueKey: string;
  expectedFiles: readonly string[];
  tirionResult: TirionRunResult | null;
  localChecks: LocalCheckSummary | null;
  sonarGate: SonarGateResult | null;
  branchMatchesPr: boolean;
}): VerificationResult {
  const tirionCompleted = Boolean(options.tirionResult?.ok);
  const changedFiles = options.localChecks?.changedFiles ?? [];
  const allowlist = validateChangedFilesAllowlist(changedFiles, options.expectedFiles);

  const extraEvidence: string[] = [];
  if (options.tirionResult?.sessionId) {
    extraEvidence.push(`Tirion session: ${options.tirionResult.sessionId}`);
  }
  if (options.localChecks) {
    extraEvidence.push(`Changed files: ${options.localChecks.changedFiles.join(", ") || "none"}`);
    for (const cmd of options.localChecks.commands) {
      extraEvidence.push(
        `Check '${cmd.command} ${cmd.args.join(" ")}': ${cmd.passed ? "PASS" : "FAIL"} (exit ${cmd.exitCode})`,
      );
    }
    for (const reason of options.localChecks.reasons) {
      extraEvidence.push(reason);
    }
  }
  if (options.sonarGate) {
    extraEvidence.push(options.sonarGate.rawSummary);
  }

  return enforceVerifierAcceptance({
    issueKey: options.issueKey,
    tirionCompleted,
    changedFilesCount: changedFiles.length,
    testsPassed: Boolean(options.localChecks?.passed),
    diffClean: Boolean(options.localChecks?.diffClean),
    allowlistPassed: allowlist.allowed,
    sonarGate: options.sonarGate?.status ?? "UNKNOWN",
    branchMatchesPr: options.branchMatchesPr,
    extraEvidence,
  });
}
