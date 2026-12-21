import path from "node:path";
import type {
  FixDecision,
  RiskLevel,
  SonarIssue,
  VerificationResult,
} from "../types/index.js";

const HIGH_RISK_KEYWORDS = [
  "security",
  "vulnerability",
  "hotspot",
  "auth",
  "authentication",
  "authorization",
  "oauth",
  "jwt",
  "token",
  "secret",
  "password",
  "credential",
  "crypto",
  "cipher",
  "encrypt",
  "decrypt",
  "hash",
  "tls",
  "ssl",
  "certificate",
  "permission",
  "rbac",
  "acl",
  "sql injection",
  "xss",
  "csrf",
  "ssrf",
  "command injection",
  "path traversal",
  "migration",
  "schema",
  "drop table",
  "delete data",
  "deployment",
  "terraform",
  "dockerfile",
  "kubernetes",
  "k8s",
];

const MEDIUM_RISK_KEYWORDS = [
  "refactor",
  "architecture",
  "public api",
  "interface",
  "contract",
  "dependency",
  "package-lock",
  "lockfile",
  "generated",
  "vendor",
  "concurrency",
  "race condition",
  "deadlock",
];

const FORBIDDEN_FILE_PATTERNS = [
  /(^|\/)\.env($|\.)/i,
  /(^|\/)\.github\/workflows\//i,
  /(^|\/)(auth|oauth|jwt|crypto|secret|secrets|credential|credentials|permission|rbac)\b/i,
  /(^|\/)(migration|migrations|schema)\b/i,
  /(^|\/)(dockerfile|docker-compose|terraform|\.tf$)/i,
  /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/i,
  /(^|\/)(dist|build|coverage|vendor|node_modules)\//i,
];

const TEST_FILE_PATTERN = /(^|\/)(tests?|__tests__)\/.*\.(ts|tsx|js|jsx|mjs|cjs)$|\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/i;

export function normalizeRepoPath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}

export function isForbiddenFile(filePath: string): boolean {
  const normalized = normalizeRepoPath(filePath);
  return FORBIDDEN_FILE_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function isTestFile(filePath: string): boolean {
  return TEST_FILE_PATTERN.test(normalizeRepoPath(filePath));
}

export function isSecurityOrHighRiskIssue(issue: SonarIssue): {
  highRisk: boolean;
  reason?: string;
} {
  const typeLower = (issue.type ?? "").toLowerCase();
  if (typeLower === "vulnerability" || typeLower === "security_hotspot") {
    return {
      highRisk: true,
      reason: `Sonar issue type '${issue.type}' requires human security review.`,
    };
  }

  const impactLower = (issue.impact ?? []).map((item) => item.toLowerCase());
  if (impactLower.some((item) => item.includes("security"))) {
    return {
      highRisk: true,
      reason: "Issue has security software-quality impact and cannot be auto-fixed.",
    };
  }

  if (issue.filePath && isForbiddenFile(issue.filePath)) {
    return {
      highRisk: true,
      reason: `Target file '${issue.filePath}' is in a protected or generated path.`,
    };
  }

  const combinedText = [
    issue.rule,
    issue.message,
    issue.filePath ?? "",
    ...(issue.tags ?? []),
    ...(issue.impact ?? []),
  ]
    .join(" ")
    .toLowerCase();

  for (const keyword of HIGH_RISK_KEYWORDS) {
    if (combinedText.includes(keyword)) {
      return {
        highRisk: true,
        reason: `Matched high-risk safety keyword '${keyword}'; skipping unattended editing.`,
      };
    }
  }

  if (issue.rule.toLowerCase().startsWith("typescript:s") && isSecurityRuleCode(issue.rule)) {
    return {
      highRisk: true,
      reason: `Rule '${issue.rule}' is classified as security-sensitive.`,
    };
  }

  return { highRisk: false };
}

function isSecurityRuleCode(rule: string): boolean {
  const securityRules = new Set([
    "typescript:s2068", // hardcoded credentials
    "typescript:s2077", // SQL formatting
    "typescript:s2245", // insecure PRNG
    "typescript:s2612", // file permissions
    "typescript:s3649", // SQL injection
    "typescript:s4426", // weak cryptographic keys
    "typescript:s4502", // CSRF
    "typescript:s4721", // OS command injection
    "typescript:s4830", // cert validation
    "typescript:s5122", // permissive CORS
    "typescript:s5131", // XSS
    "typescript:s5144", // SSRF
    "typescript:s5542", // weak encryption
    "typescript:s5547", // weak cipher
    "typescript:s6096", // zip slip
    "typescript:s6287", // cookie security
    "typescript:s6350", // command injection
  ]);
  return securityRules.has(rule.toLowerCase());
}

export function computePriorityScore(options: {
  severity?: string;
  risk: RiskLevel;
  repeated: boolean;
  hasExistingTests: boolean;
}): number {
  const sev = (options.severity ?? "MINOR").toUpperCase();
  let impactPoints = 1;
  if (sev === "CRITICAL" || sev === "BLOCKER" || sev === "HIGH") {
    impactPoints = 3;
  } else if (sev === "MAJOR" || sev === "MEDIUM") {
    impactPoints = 2;
  }

  const recurrencePoints = options.repeated ? 1 : 0;
  const testabilityPoints = options.hasExistingTests ? 2 : 0;

  let riskPenalty = 0;
  if (options.risk === "MEDIUM") {
    riskPenalty = 3;
  } else if (options.risk === "HIGH") {
    riskPenalty = 100;
  }

  return impactPoints + recurrencePoints + testabilityPoints - riskPenalty;
}

export function evaluateIssuePolicy(
  issue: SonarIssue,
  context: {
    hasExistingTests: boolean;
    requiredChecks: string[];
    repeatedRuleCount?: number;
  },
): FixDecision {
  const securityCheck = isSecurityOrHighRiskIssue(issue);
  if (securityCheck.highRisk) {
    return {
      issueKey: issue.key,
      decision: "SKIP",
      risk: "HIGH",
      reason: securityCheck.reason ?? "High-risk issue skipped by safety policy.",
      expectedFiles: issue.filePath ? [normalizeRepoPath(issue.filePath)] : [],
      requiredChecks: context.requiredChecks,
      priorityScore: computePriorityScore({
        severity: issue.severity,
        risk: "HIGH",
        repeated: (context.repeatedRuleCount ?? 1) > 1,
        hasExistingTests: context.hasExistingTests,
      }),
    };
  }

  const combinedText = `${issue.rule} ${issue.message} ${(issue.tags ?? []).join(" ")}`.toLowerCase();
  const matchedMedium = MEDIUM_RISK_KEYWORDS.find((kw) => combinedText.includes(kw));

  const missingFileLocation = !issue.filePath;
  const isReliabilityWithoutTests =
    (issue.type ?? "").toUpperCase() === "BUG" && !context.hasExistingTests;

  if (matchedMedium || missingFileLocation || isReliabilityWithoutTests || !context.hasExistingTests) {
    const reasonParts: string[] = [];
    if (matchedMedium) reasonParts.push(`matched medium-risk indicator '${matchedMedium}'`);
    if (missingFileLocation) reasonParts.push("missing specific file path");
    if (!context.hasExistingTests) reasonParts.push("no existing automated test command detected");

    return {
      issueKey: issue.key,
      decision: "HUMAN_REVIEW",
      risk: "MEDIUM",
      reason: `Needs human review: ${reasonParts.join("; ")}.`,
      expectedFiles: issue.filePath ? [normalizeRepoPath(issue.filePath)] : [],
      requiredChecks: context.requiredChecks,
      priorityScore: computePriorityScore({
        severity: issue.severity,
        risk: "MEDIUM",
        repeated: (context.repeatedRuleCount ?? 1) > 1,
        hasExistingTests: context.hasExistingTests,
      }),
    };
  }

  const expectedFiles = [normalizeRepoPath(issue.filePath!)];
  const score = computePriorityScore({
    severity: issue.severity,
    risk: "LOW",
    repeated: (context.repeatedRuleCount ?? 1) > 1,
    hasExistingTests: context.hasExistingTests,
  });

  return {
    issueKey: issue.key,
    decision: "AUTO_FIX",
    risk: "LOW",
    reason: `Low-risk local maintainability/code-smell issue in '${expectedFiles[0]}' with local test checks available.`,
    expectedFiles,
    requiredChecks: context.requiredChecks,
    priorityScore: score,
  };
}

/**
 * Deterministic safety guard: even if an LLM planner suggests AUTO_FIX,
 * TypeScript code enforces the hard safety policy and never permits HIGH or MEDIUM risk edits unattended.
 */
export function enforcePlannerSafety(
  issue: SonarIssue,
  proposed: FixDecision,
  policyBaseline: FixDecision,
): FixDecision {
  if (policyBaseline.risk === "HIGH" || policyBaseline.decision === "SKIP") {
    return {
      ...policyBaseline,
      decision: "SKIP",
      risk: "HIGH",
    };
  }

  if (policyBaseline.risk === "MEDIUM" || policyBaseline.decision === "HUMAN_REVIEW") {
    return {
      ...policyBaseline,
      decision: proposed.decision === "SKIP" ? "SKIP" : "HUMAN_REVIEW",
      risk: "MEDIUM",
    };
  }

  // Even on LOW risk, disallow editing forbidden files
  const safeExpectedFiles = (proposed.expectedFiles.length > 0
    ? proposed.expectedFiles
    : policyBaseline.expectedFiles
  )
    .map(normalizeRepoPath)
    .filter((f) => !isForbiddenFile(f));

  if (safeExpectedFiles.length === 0) {
    return {
      issueKey: issue.key,
      decision: "SKIP",
      risk: "HIGH",
      reason: "No safe non-forbidden target files remain after policy filtering.",
      expectedFiles: [],
      requiredChecks: policyBaseline.requiredChecks,
      priorityScore: -100,
    };
  }

  return {
    issueKey: issue.key,
    decision: proposed.decision === "AUTO_FIX" ? "AUTO_FIX" : proposed.decision,
    risk: "LOW",
    reason: proposed.reason || policyBaseline.reason,
    expectedFiles: safeExpectedFiles,
    requiredChecks: policyBaseline.requiredChecks,
    priorityScore: policyBaseline.priorityScore,
  };
}

export function validateChangedFilesAllowlist(
  changedFiles: readonly string[],
  expectedFiles: readonly string[],
): {
  allowed: boolean;
  forbiddenFiles: string[];
  unexpectedFiles: string[];
} {
  const normalizedExpected = new Set(expectedFiles.map(normalizeRepoPath));
  const forbiddenFiles: string[] = [];
  const unexpectedFiles: string[] = [];

  for (const rawFile of changedFiles) {
    const file = normalizeRepoPath(rawFile);
    if (isForbiddenFile(file)) {
      forbiddenFiles.push(file);
      continue;
    }

    const matchesExpected = normalizedExpected.has(file);
    const isCompanionTest =
      isTestFile(file) ||
      Array.from(normalizedExpected).some(
        (exp) => path.basename(exp, path.extname(exp)) === path.basename(file, path.extname(file)),
      );

    if (!matchesExpected && !isCompanionTest) {
      unexpectedFiles.push(file);
    }
  }

  return {
    allowed: forbiddenFiles.length === 0 && unexpectedFiles.length === 0,
    forbiddenFiles,
    unexpectedFiles,
  };
}

export function enforceVerifierAcceptance(input: {
  issueKey: string;
  tirionCompleted: boolean;
  changedFilesCount: number;
  testsPassed: boolean;
  diffClean: boolean;
  allowlistPassed: boolean;
  sonarGate: "PASSED" | "FAILED" | "UNKNOWN";
  branchMatchesPr: boolean;
  extraEvidence?: string[];
}): VerificationResult {
  const evidence: string[] = [...(input.extraEvidence ?? [])];

  if (!input.tirionCompleted) {
    evidence.push("Tirion coding worker did not complete cleanly.");
  }
  if (input.changedFilesCount === 0) {
    evidence.push("No source files were changed in the workspace diff.");
  }
  if (!input.allowlistPassed) {
    evidence.push("Diff includes forbidden or unexpected files outside the issue allowlist.");
  }
  if (!input.diffClean) {
    evidence.push("Git diff hygiene check (`git diff --check`) failed.");
  }
  if (!input.testsPassed) {
    evidence.push("One or more local test/lint/build checks failed.");
  }
  if (!input.branchMatchesPr) {
    evidence.push("SonarQube quality-gate result does not match the target branch/PR.");
  }

  if (
    !input.tirionCompleted ||
    input.changedFilesCount === 0 ||
    !input.allowlistPassed ||
    !input.diffClean ||
    !input.testsPassed
  ) {
    return {
      issueKey: input.issueKey,
      decision: "REJECT",
      testsPassed: input.testsPassed,
      diffClean: input.diffClean && input.allowlistPassed,
      sonarGate: input.sonarGate,
      evidence,
    };
  }

  if (input.sonarGate === "FAILED") {
    evidence.push("SonarQube quality gate returned FAILED.");
    return {
      issueKey: input.issueKey,
      decision: "REJECT",
      testsPassed: input.testsPassed,
      diffClean: true,
      sonarGate: input.sonarGate,
      evidence,
    };
  }

  if (input.sonarGate === "UNKNOWN" || !input.branchMatchesPr) {
    evidence.push("SonarQube quality gate is UNKNOWN or unverified for this branch/PR.");
    return {
      issueKey: input.issueKey,
      decision: "NEEDS_HUMAN",
      testsPassed: input.testsPassed,
      diffClean: true,
      sonarGate: input.sonarGate,
      evidence,
    };
  }

  evidence.push("All local checks passed, diff is clean and within allowlist, and SonarQube quality gate PASSED.");
  return {
    issueKey: input.issueKey,
    decision: "PASS",
    testsPassed: true,
    diffClean: true,
    sonarGate: "PASSED",
    evidence,
  };
}
