import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ConfigValidationError, loadConfig } from "../src/config/index.js";
import { JsonlLogger, redactSecrets } from "../src/logging/index.js";
import { renderMorningReport } from "../src/reports/index.js";
import { createInitialCheckpoint } from "../src/state/index.js";

test("Config test: missing required env vars throws clear error without leaking secrets", () => {
  assert.throws(
    () =>
      loadConfig(
        {
          SONARQUBE_TOKEN: "super-secret-token-value",
          SONARQUBE_ORG: "",
          SONARQUBE_PROJECT_KEY: "",
          TARGET_REPO_PATH: "",
        },
        process.cwd(),
        { loadDotenv: false },
      ),
    (err: unknown) => {
      assert.ok(err instanceof ConfigValidationError);
      assert.deepEqual(err.missingKeys, [
        "SONARQUBE_ORG",
        "SONARQUBE_PROJECT_KEY",
        "TARGET_REPO_PATH",
      ]);
      assert.ok(!err.message.includes("super-secret-token-value"));
      return true;
    },
  );
});

test("JSONL logger writes valid lines and redacts secrets", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cj-log-"));
  try {
    const secret = "tok_live_987654321";
    const logger = new JsonlLogger(tmpDir, "run-test-001", [secret]);
    logger.log("scout", "issues_fetched", {
      count: 3,
      note: `Authorization Bearer ${secret}`,
      sonarQubeToken: secret,
    });

    const events = logger.readAll();
    assert.equal(events.length, 1);
    assert.equal(events[0].runId, "run-test-001");
    assert.equal(events[0].agent, "scout");
    assert.equal(events[0].sonarQubeToken, "[REDACTED]");
    assert.ok(!JSON.stringify(events[0]).includes(secret));
    assert.equal(redactSecrets(`Bearer ${secret}`, [secret]), "Bearer [REDACTED]");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Morning report template includes summary, recovery, and human-attention sections", () => {
  const cp = createInitialCheckpoint("run-report-1", "2026-12-17T22:00:00+05:30");
  cp.status = "COMPLETED";
  cp.issueKey = "AY-123";
  cp.branch = "codejanitor/fix/AY-123";
  cp.restarts = 1;
  cp.resumedFromStep = "tirion_fix";
  cp.completedSteps = ["start", "scan", "plan", "branch_created", "tirion_fix", "verify_local"];
  cp.selectedDecision = {
    issueKey: "AY-123",
    decision: "AUTO_FIX",
    risk: "LOW",
    reason: "Unused variable in src/utils.ts",
    expectedFiles: ["src/utils.ts"],
    requiredChecks: ["test"],
  };
  cp.localChecks = {
    passed: true,
    diffClean: true,
    changedFiles: ["src/utils.ts"],
    forbiddenFiles: [],
    unexpectedFiles: [],
    commands: [{ command: "npm", args: ["test"], exitCode: 0, passed: true, outputSummary: "ok" }],
    reasons: [],
  };
  cp.sonarGate = { status: "PASSED", conditions: [], rawSummary: "PASSED" };
  cp.prInfo = {
    number: 42,
    url: "https://github.com/org/repo/pull/42",
    isDraft: false,
    headBranch: "codejanitor/fix/AY-123",
    baseBranch: "main",
    createdNow: true,
  };
  cp.verification = {
    issueKey: "AY-123",
    decision: "PASS",
    testsPassed: true,
    diffClean: true,
    sonarGate: "PASSED",
    evidence: ["All checks passed"],
  };

  const md = renderMorningReport({
    checkpoint: cp,
    events: [],
    sonarProjectKey: "org_demo",
    repoPath: "C:/dev/demo",
  });

  assert.match(md, /# CodeJanitor morning report/);
  assert.match(md, /- Fixed and verified: 1/);
  assert.match(md, /https:\/\/github\.com\/org\/repo\/pull\/42/);
  assert.match(md, /- Restarts: 1/);
  assert.match(md, /- Resumed step: tirion_fix/);
});
