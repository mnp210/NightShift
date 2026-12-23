import path from "node:path";
import {
  AUTHORIZED_SOURCE_EXTENSIONS,
  getAuthorizedCompanionTestFiles,
  isAuthorizedCompanionTestFile,
  normalizeRepoPath,
  validateAuthorizedRepoPath,
  validateRepoRelativePath
} from "@reponight/shared";

export {
  AUTHORIZED_SOURCE_EXTENSIONS,
  getAuthorizedCompanionTestFiles,
  isAuthorizedCompanionTestFile,
  normalizeRepoPath,
  validateAuthorizedRepoPath,
  validateRepoRelativePath
} from "@reponight/shared";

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
  "authn",
  "authz",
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
  "hmac",
  "bcrypt",
  "argon2",
  "scrypt",
  "pbkdf2",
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
  /(^|\/)codejanitor\//i,
  /(^|\/)(auth|oauth|jwt|crypto|secret|secrets|credential|credentials|permission|rbac)\b/i,
  /(^|\/)(migration|migrations|schema)\b/i,
  /(^|\/)(dockerfile|docker-compose|terraform|\.tf$)/i,
  /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/i,
  /(^|\/)(dist|build|coverage|vendor|node_modules)\//i
];

const TEST_FILE_PATTERN =
  /(^|\/)(tests?|__tests__)\/.*\.(ts|tsx|js|jsx|mjs|cjs)$|\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/i;

const SECURITY_RULES = new Set([
  "githubactions:s7637",
  "tssecurity:s5145",
  "typescript:s2068",
  "typescript:s2077",
  "typescript:s2245",
  "typescript:s2612",
  "typescript:s3649",
  "typescript:s4036",
  "typescript:s4426",
  "typescript:s4502",
  "typescript:s4721",
  "typescript:s4830",
  "typescript:s5122",
  "typescript:s5131",
  "typescript:s5144",
  "typescript:s5443",
  "typescript:s5542",
  "typescript:s5547",
  "typescript:s6096",
  "typescript:s6287",
  "typescript:s6350"
]);

function isAuthorizedExtension(filePath: string): boolean {
  const ext = path.posix.extname(filePath).toLowerCase();
  return (AUTHORIZED_SOURCE_EXTENSIONS as readonly string[]).includes(ext);
}

export function isForbiddenFile(filePath: string): boolean {
  const normalized = normalizeRepoPath(filePath);
  return FORBIDDEN_FILE_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function isTestFile(filePath: string): boolean {
  return TEST_FILE_PATTERN.test(normalizeRepoPath(filePath));
}

/**
 * Companion tests are authorized only through the deterministic mapping in
 * shared repo-path authorization. Arbitrary test files are not accepted.
 */
export function isCompanionTestFile(
  changedFile: string,
  expectedFiles: readonly string[]
): boolean {
  return isAuthorizedCompanionTestFile(changedFile, expectedFiles);
}

export interface ChangedFilesAllowlistResult {
  allowed: boolean;
  forbiddenFiles: string[];
  unexpectedFiles: string[];
  invalidFiles: string[];
  reasons: string[];
}

export function validateChangedFilesAllowlist(
  changedFiles: readonly string[],
  expectedFiles: readonly string[],
  options: { repoRoot?: string } = {}
): ChangedFilesAllowlistResult {
  const forbiddenFiles: string[] = [];
  const unexpectedFiles: string[] = [];
  const invalidFiles: string[] = [];
  const reasons: string[] = [];
  const normalizedExpected = new Set<string>();

  for (const rawExpected of expectedFiles) {
    const relative = validateRepoRelativePath(rawExpected);
    if (!relative.valid) {
      invalidFiles.push(rawExpected);
      reasons.push(`Invalid expected file '${rawExpected}': ${relative.reason}`);
      continue;
    }
    if (!isAuthorizedExtension(relative.normalized)) {
      invalidFiles.push(rawExpected);
      reasons.push(`Invalid expected file '${rawExpected}': unsupported file type`);
      continue;
    }
    if (options.repoRoot) {
      const strict = validateAuthorizedRepoPath({
        repoRoot: options.repoRoot,
        filePath: relative.normalized
      });
      if (!strict.valid) {
        invalidFiles.push(rawExpected);
        reasons.push(`Invalid expected file '${rawExpected}': ${strict.reason}`);
        continue;
      }
    }
    normalizedExpected.add(relative.normalized);
  }

  const companionTestFiles = new Set(getAuthorizedCompanionTestFiles([...normalizedExpected]));

  for (const rawFile of changedFiles) {
    const relative = validateRepoRelativePath(rawFile);
    if (!relative.valid) {
      invalidFiles.push(rawFile);
      reasons.push(`Invalid changed file '${rawFile}': ${relative.reason}`);
      continue;
    }
    if (!isAuthorizedExtension(relative.normalized)) {
      invalidFiles.push(rawFile);
      reasons.push(`Invalid changed file '${rawFile}': unsupported file type`);
      continue;
    }
    if (options.repoRoot) {
      const strict = validateAuthorizedRepoPath({
        repoRoot: options.repoRoot,
        filePath: relative.normalized
      });
      if (!strict.valid) {
        invalidFiles.push(rawFile);
        reasons.push(`Invalid changed file '${rawFile}': ${strict.reason}`);
        continue;
      }
    }
    if (isForbiddenFile(relative.normalized)) {
      forbiddenFiles.push(relative.normalized);
      continue;
    }
    if (!normalizedExpected.has(relative.normalized) && !companionTestFiles.has(relative.normalized)) {
      unexpectedFiles.push(relative.normalized);
    }
  }

  if (forbiddenFiles.length > 0) {
    reasons.push(`Forbidden files touched: ${forbiddenFiles.join(", ")}`);
  }
  if (unexpectedFiles.length > 0) {
    reasons.push(`Unexpected files touched: ${unexpectedFiles.join(", ")}`);
  }

  return {
    allowed:
      forbiddenFiles.length === 0 &&
      unexpectedFiles.length === 0 &&
      invalidFiles.length === 0,
    forbiddenFiles,
    unexpectedFiles,
    invalidFiles,
    reasons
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
  context: {
    hasExistingTests: boolean;
    requiredChecks: string[];
    repeatedRuleCount?: number;
    repoPath?: string;
  }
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

  let normalizedTarget: string | undefined;
  let targetPathError: string | undefined;
  if (issue.filePath) {
    const relative = validateRepoRelativePath(issue.filePath);
    if (!relative.valid) {
      targetPathError = relative.reason ?? "invalid path";
    } else if (!isAuthorizedExtension(relative.normalized)) {
      const ext = path.posix.extname(relative.normalized) || "(none)";
      targetPathError = `file type '${ext}' is not an authorized source type`;
    } else if (context.repoPath) {
      const strict = validateAuthorizedRepoPath({
        repoRoot: context.repoPath,
        filePath: relative.normalized
      });
      if (!strict.valid) {
        targetPathError = strict.reason ?? "path authorization failed";
      } else {
        normalizedTarget = strict.normalized;
      }
    } else {
      normalizedTarget = relative.normalized;
    }
  }

  const highKeyword = HIGH_RISK_KEYWORDS.find((keyword) => combined.includes(keyword));
  const typeLower = (issue.type ?? "").toLowerCase();
  const severityUpper = (issue.severity ?? "").toUpperCase();
  const isCriticalSeverity = severityUpper === "CRITICAL" || severityUpper === "BLOCKER";
  const isMajorSeverity = severityUpper === "MAJOR";
  const isSecurityType = typeLower === "vulnerability" || typeLower === "security_hotspot";
  const ruleLower = (issue.rule ?? "").toLowerCase();
  const isSecurityRule = Boolean(
    ruleLower && (SECURITY_RULES.has(ruleLower) || ruleLower.startsWith("tssecurity:"))
  );
  const forbiddenTarget = normalizedTarget ? isForbiddenFile(normalizedTarget) : false;

  if (targetPathError) {
    return {
      taskId: issue.id,
      title: issue.title,
      source: issue.source,
      risk: "high",
      decision: "SKIP",
      automated: false,
      reason: `High risk: target path rejected (${targetPathError}). Never edited unattended.`,
      expectedFiles: [],
      requiredChecks: context.requiredChecks,
      priorityScore: computePriorityScore({
        severity: issue.severity,
        risk: "high",
        repeated: (context.repeatedRuleCount ?? 1) > 1,
        hasExistingTests: context.hasExistingTests
      })
    };
  }

  if (highKeyword || isSecurityType || isSecurityRule || forbiddenTarget || isCriticalSeverity) {
    const reasonParts: string[] = [];
    if (isCriticalSeverity) reasonParts.push(`severity '${severityUpper}' always requires human approval`);
    if (highKeyword) reasonParts.push(`matched high-risk keyword '${highKeyword}'`);
    if (isSecurityType) reasonParts.push(`type '${issue.type}' requires human security review`);
    if (isSecurityRule) reasonParts.push(`rule '${issue.rule}' is security-sensitive`);
    if (forbiddenTarget) reasonParts.push(`target file '${normalizedTarget ?? issue.filePath}' is protected or generated`);
    return {
      taskId: issue.id,
      title: issue.title,
      source: issue.source,
      risk: "high",
      decision: "SKIP",
      automated: false,
      reason: `High risk: ${reasonParts.join("; ")}. Never edited unattended.`,
      expectedFiles: normalizedTarget ? [normalizedTarget] : [],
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
  const missingFile = !normalizedTarget;
  const githubIssue = issue.source === "github";

  if (mediumKeyword || isMajorSeverity || missingFile || githubIssue || !context.hasExistingTests) {
    const reasons: string[] = [];
    if (isMajorSeverity) reasons.push("severity 'MAJOR' is at least medium risk and requires human review");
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
      expectedFiles: normalizedTarget ? [normalizedTarget] : [],
      requiredChecks: context.requiredChecks,
      priorityScore: computePriorityScore({
        severity: issue.severity,
        risk: "medium",
        repeated: (context.repeatedRuleCount ?? 1) > 1,
        hasExistingTests: context.hasExistingTests
      })
    };
  }

  const expectedFiles = [normalizedTarget!];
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
