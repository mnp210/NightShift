import type { AgentDescriptor } from "./types.js";

export const REPONIGHT_VERSION = "0.1.0";

export const SAFETY_POLICY = Object.freeze({
  autoMergeDisabled: true,
  directDefaultBranchModificationForbidden: true,
  isolatedBranchesRequired: true,
  humanReviewRequired: true,
  forbidIssueBodyCommandExecution: true,
  requirePassingTestsBeforePr: true,
  requireSonarQualityGatePass: true
} as const);

export const AGENT_DESCRIPTORS: readonly AgentDescriptor[] = Object.freeze([
  {
    role: "scout",
    name: "Scout Agent",
    order: 1,
    summary: "Fetches open GitHub issues and SonarQube Cloud findings to assemble actionable tasks.",
    workerBacking: "Octokit + SonarQube Cloud API"
  },
  {
    role: "analyst",
    name: "Analyst Agent",
    order: 2,
    summary: "Evaluates severity, complexity, and blast radius to select safe tasks for automation.",
    workerBacking: "OmegaRuntime + Risk Classifier"
  },
  {
    role: "coding",
    name: "Coding Agent",
    order: 3,
    summary: "Invokes Tirion CLI on an isolated Git branch inside a LocalSandbox.",
    workerBacking: "Tirion CLI + Omega CommandSubagentRunner"
  },
  {
    role: "testing",
    name: "Testing Agent",
    order: 4,
    summary: "Executes repository test suites and rejects changes that introduce regressions.",
    workerBacking: "Sandboxed Test Runner"
  },
  {
    role: "quality",
    name: "Quality Agent",
    order: 5,
    summary: "Verifies SonarQube Cloud analysis and quality gate compliance prior to PR creation.",
    workerBacking: "SonarQube Cloud Quality Gate"
  },
  {
    role: "reporter",
    name: "Reporter Agent",
    order: 6,
    summary: "Compiles verified execution facts, PR links, and human follow-ups into the Morning Report.",
    workerBacking: "Omega Memory + Report Generator"
  }
]);
