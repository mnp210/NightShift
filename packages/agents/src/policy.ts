import path from "node:path";

export type PolicyRisk = "low" | "medium" | "high";
export type PolicyDecision = "AUTO_FIX" | "HUMAN_REVIEW" | "SKIP";

export interface PolicyIssue {
  id: string;
  source: "github" | "sonarqube";
  title: string;
  message: string;
  filePath?: string;
  line?: number;
  rule?: string;
  severity?: string;
  type?: string;
  tags?: string[];
  labels?: string[];
}

export interface IssueDecision {
  taskId: string;
  title: string;
  source: "github" | "sonarqube";
  risk: PolicyRisk;
  decision: PolicyDecision;
  automated: boolean;
  reason: string;
  expectedFiles: string[];
  requiredChecks: string[];
  priorityScore: number;
}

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
  "k8s"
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
  "deadlock"
];

const FORBIDDEN_FILE_PATTERNS = [
  /(^|\/)\.env($|\.)/i,
  /(^|\/)\.github\/workflows\//i,
  /(^|\/)(auth|oauth|jwt|crypto|secret|secrets|credential|credentials|permission|rbac)\b/i,
  /(^|\/)(migration|migrations|schema)\b/i,
  /(^|\/)(dockerfile|docker-compose|terraform|\.tf$)/i,
  /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/i,
  /(^|\/)(dist|build|coverage|vendor|node_modules)\//i
];

const TEST_FILE_PATTERN =
  /(^|\/)(tests?|__tests__)\/.*\.(ts|tsx|js|jsx|mjs|cjs)$|\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/i;

const SECURITY_RULES = new Set([
  "typescript:s2068",
  "typescript:s2077",
  "typescript:s2245",
  "typescript:s2612",
  "typescript:s3649",
  "typescript:s4426",
  "typescript:s4502",
  "typescript:s4721",
  "typescript:s4830",
  "typescript:s5122",
  "typescript:s5131",
  "typescript:s5144",
  "typescript:s5542",
  "typescript:s5547",
  "typescript:s6096",
  "typescript:s6287",
  "typescript:s6350"
]);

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

export function isCompanionTestFile(changedFile: string, expectedFiles: readonly string[]): boolean {
  const normalized = normalizeRepoPath(changedFile);
  if (isTestFile(normalized)) {
    return true;
  }
  return expectedFiles.some(
    (expected) =>
      path.basename(expected, path.extname(expected)) ===
      path.basename(normalized, path.extname(normalized))
  );
}

export function validateChangedFilesAllowlist(
  changedFiles: readonly string[],
  expectedFiles: readonly string[]
): { allowed: boolean; forbiddenFiles: string[]; unexpectedFiles: string[] } {
  const normalizedExpected = new Set(expectedFiles.map(normalizeRepoPath));
  const forbiddenFiles: string[] = [];
  const unexpectedFiles: string[] = [];
  for (const rawFile of changedFiles) {
    const file = normalizeRepoPath(rawFile);
    if (isForbiddenFile(file)) {
      forbiddenFiles.push(file);
      continue;
    }
    if (!normalizedExpected.has(file) && !isCompanionTestFile(file, expectedFiles)) {
      unexpectedFiles.push(file);
    }
  }
  return {
    allowed: forbiddenFiles.length === 0 && unexpectedFiles.length === 0,
    forbiddenFiles,
    unexpectedFiles
  };
}

function computePriorityScore(options: {
  severity?: string;
  risk: PolicyRisk;
  repeated: boolean;
  hasExistingTests: boolean;
}): number {
  const sev = (options.severity ?? "MINOR").toUpperCase();
  let impactPoints = 1;
  if (sev === "CRITICAL" || sev === "BLOCKER" || sev === "HIGH") impactPoints = 3;
  else if (sev === "MAJOR" || sev === "MEDIUM") impactPoints = 2;
  const recurrencePoints = options.repeated ? 1 : 0;
  const testabilityPoints = options.hasExistingTests ? 2 : 0;
  const riskPenalty = options.risk === "medium" ? 3 : options.risk === "high" ? 100 : 0;
  return impactPoints + recurrencePoints + testabilityPoints - riskPenalty;
}

export function evaluateIssuePolicy(
  issue: PolicyIssue,
  context: { hasExistingTests: boolean; requiredChecks: string[]; repeatedRuleCount?: number }
): IssueDecision {
  const combined = [
    issue.title,
    issue.message,
    issue.rule ?? "",
    issue.filePath ?? "",
    ...(issue.tags ?? []),
    ...(issue.labels ?? [])
  ]
    .join(" ")
    .toLowerCase();

  const highKeyword = HIGH_RISK_KEYWORDS.find((keyword) => combined.includes(keyword));
  const typeLower = (issue.type ?? "").toLowerCase();
  const isSecurityType = typeLower === "vulnerability" || typeLower === "security_hotspot";
  const isSecurityRule = issue.rule ? SECURITY_RULES.has(issue.rule.toLowerCase()) : false;
  const forbiddenTarget = issue.filePath ? isForbiddenFile(issue.filePath) : false;

  if (highKeyword || isSecurityType || isSecurityRule || forbiddenTarget) {
    const reasonParts: string[] = [];
    if (highKeyword) reasonParts.push(`matched high-risk keyword '${highKeyword}'`);
    if (isSecurityType) reasonParts.push(`type '${issue.type}' requires human security review`);
    if (isSecurityRule) reasonParts.push(`rule '${issue.rule}' is security-sensitive`);
    if (forbiddenTarget) reasonParts.push(`target file '${issue.filePath}' is protected or generated`);
    return {
      taskId: issue.id,
      title: issue.title,
      source: issue.source,
      risk: "high",
      decision: "SKIP",
      automated: false,
      reason: `High risk: ${reasonParts.join("; ")}. Never edited unattended.`,
      expectedFiles: issue.filePath ? [normalizeRepoPath(issue.filePath)] : [],
      requiredChecks: context.requiredChecks,
      priorityScore: computePriorityScore({
        severity: issue.severity,
        risk: "high",
        repeated: (context.repeatedRuleCount ?? 1) > 1,
        hasExistingTests: context.hasExistingTests
      })
    };
  }

  const mediumKeyword = MEDIUM_RISK_KEYWORDS.find((keyword) => combined.includes(keyword));
  const missingFile = !issue.filePath;
  const githubIssue = issue.source === "github";

  if (mediumKeyword || missingFile || githubIssue || !context.hasExistingTests) {
    const reasons: string[] = [];
    if (mediumKeyword) reasons.push(`matched medium-risk indicator '${mediumKeyword}'`);
    if (missingFile) reasons.push("missing specific file path");
    if (githubIssue) reasons.push("GitHub issue body is untrusted and not mapped to a bounded file");
    if (!context.hasExistingTests) reasons.push("no existing automated test command detected");
    return {
      taskId: issue.id,
      title: issue.title,
      source: issue.source,
      risk: "medium",
      decision: "HUMAN_REVIEW",
      automated: false,
      reason: `Medium risk, blocked from unattended edits: ${reasons.join("; ")}.`,
      expectedFiles: issue.filePath ? [normalizeRepoPath(issue.filePath)] : [],
      requiredChecks: context.requiredChecks,
      priorityScore: computePriorityScore({
        severity: issue.severity,
        risk: "medium",
        repeated: (context.repeatedRuleCount ?? 1) > 1,
        hasExistingTests: context.hasExistingTests
      })
    };
  }

  const expectedFiles = [normalizeRepoPath(issue.filePath!)];
  return {
    taskId: issue.id,
    title: issue.title,
    source: issue.source,
    risk: "low",
    decision: "AUTO_FIX",
    automated: true,
    reason: `Low-risk local maintainability issue in '${expectedFiles[0]}' with local test checks available.`,
    expectedFiles,
    requiredChecks: context.requiredChecks,
    priorityScore: computePriorityScore({
      severity: issue.severity,
      risk: "low",
      repeated: (context.repeatedRuleCount ?? 1) > 1,
      hasExistingTests: context.hasExistingTests
    })
  };
}
