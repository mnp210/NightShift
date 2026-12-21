import test from "node:test";
import assert from "node:assert/strict";
import {
  computePriorityScore,
  enforcePlannerSafety,
  enforceVerifierAcceptance,
  evaluateIssuePolicy,
  validateChangedFilesAllowlist,
} from "../src/policy/index.js";
import type { SonarIssue } from "../src/types/index.js";

test("Risk policy: low-risk maintainability issue is eligible, security/auth is skipped", () => {
  const lowIssue: SonarIssue = {
    key: "AY-LOW",
    projectKey: "demo",
    rule: "typescript:S1481",
    message: "Remove unused local variable 'count'.",
    filePath: "src/format.ts",
    line: 14,
    severity: "MINOR",
    impact: ["MAINTAINABILITY:LOW"],
    status: "OPEN",
    type: "CODE_SMELL",
  };

  const securityIssue: SonarIssue = {
    key: "AY-SEC",
    projectKey: "demo",
    rule: "typescript:S2068",
    message: "Refactor this code to not use hardcoded password credentials.",
    filePath: "src/auth/login.ts",
    line: 22,
    severity: "CRITICAL",
    impact: ["SECURITY:HIGH"],
    status: "OPEN",
    type: "VULNERABILITY",
  };

  const lowDecision = evaluateIssuePolicy(lowIssue, {
    hasExistingTests: true,
    requiredChecks: ["test"],
  });
  assert.equal(lowDecision.decision, "AUTO_FIX");
  assert.equal(lowDecision.risk, "LOW");

  const secDecision = evaluateIssuePolicy(securityIssue, {
    hasExistingTests: true,
    requiredChecks: ["test"],
  });
  assert.equal(secDecision.decision, "SKIP");
  assert.equal(secDecision.risk, "HIGH");

  // Even if a model suggests AUTO_FIX for the security issue, TypeScript enforcement blocks it
  const enforced = enforcePlannerSafety(
    securityIssue,
    {
      issueKey: "AY-SEC",
      decision: "AUTO_FIX",
      risk: "LOW",
      reason: "Model hallucinated safe fix",
      expectedFiles: ["src/auth/login.ts"],
      requiredChecks: ["test"],
    },
    secDecision,
  );
  assert.equal(enforced.decision, "SKIP");
  assert.equal(enforced.risk, "HIGH");
});

test("Priority formula ranks higher testability/impact above medium-risk issues", () => {
  const lowWithTests = computePriorityScore({
    severity: "MAJOR",
    risk: "LOW",
    repeated: true,
    hasExistingTests: true,
  });
  const medium = computePriorityScore({
    severity: "CRITICAL",
    risk: "MEDIUM",
    repeated: true,
    hasExistingTests: true,
  });
  assert.ok(lowWithTests > medium);
});

test("Changed-file allowlist rejects forbidden and unexpected files", () => {
  const badEnv = validateChangedFilesAllowlist(["src/format.ts", ".env"], ["src/format.ts"]);
  assert.equal(badEnv.allowed, false);
  assert.deepEqual(badEnv.forbiddenFiles, [".env"]);

  const unexpected = validateChangedFilesAllowlist(
    ["src/format.ts", "src/unrelated.ts"],
    ["src/format.ts"],
  );
  assert.equal(unexpected.allowed, false);
  assert.deepEqual(unexpected.unexpectedFiles, ["src/unrelated.ts"]);

  const goodWithTest = validateChangedFilesAllowlist(
    ["src/format.ts", "tests/format.test.ts"],
    ["src/format.ts"],
  );
  assert.equal(goodWithTest.allowed, true);
});

test("Verifier acceptance enforces PASS, REJECT, and NEEDS_HUMAN strictly", () => {
  const failedTests = enforceVerifierAcceptance({
    issueKey: "AY-1",
    tirionCompleted: true,
    changedFilesCount: 1,
    testsPassed: false,
    diffClean: true,
    allowlistPassed: true,
    sonarGate: "PASSED",
    branchMatchesPr: true,
  });
  assert.equal(failedTests.decision, "REJECT");

  const unknownGate = enforceVerifierAcceptance({
    issueKey: "AY-1",
    tirionCompleted: true,
    changedFilesCount: 1,
    testsPassed: true,
    diffClean: true,
    allowlistPassed: true,
    sonarGate: "UNKNOWN",
    branchMatchesPr: true,
  });
  assert.equal(unknownGate.decision, "NEEDS_HUMAN");

  const failedGate = enforceVerifierAcceptance({
    issueKey: "AY-1",
    tirionCompleted: true,
    changedFilesCount: 1,
    testsPassed: true,
    diffClean: true,
    allowlistPassed: true,
    sonarGate: "FAILED",
    branchMatchesPr: true,
  });
  assert.equal(failedGate.decision, "REJECT");

  const passed = enforceVerifierAcceptance({
    issueKey: "AY-1",
    tirionCompleted: true,
    changedFilesCount: 1,
    testsPassed: true,
    diffClean: true,
    allowlistPassed: true,
    sonarGate: "PASSED",
    branchMatchesPr: true,
  });
  assert.equal(passed.decision, "PASS");
});
