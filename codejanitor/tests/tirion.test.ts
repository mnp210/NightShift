import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import path from "node:path";
import type { ChildProcess } from "node:child_process";
import {
  TirionWorker,
  assertAllowlistedWorkspace,
  buildTirionArgs,
  parseTirionResultJson,
} from "../src/integrations/tirion/index.js";
import type { FixDecision, SonarIssue } from "../src/types/index.js";

function createMockSpawn(
  script: Array<{ exitCode: number | null; stdout: string; stderr?: string }>,
) {
  const calls: Array<{ command: string; args: readonly string[]; cwd: string }> = [];
  let index = 0;

  const spawnFn = (
    command: string,
    args: readonly string[],
    options: { cwd: string; shell: false },
  ) => {
    assert.equal(options.shell, false);
    calls.push({ command, args, cwd: options.cwd });
    const entry = script[Math.min(index, script.length - 1)];
    index++;

    const proc = new EventEmitter() as unknown as ChildProcess;
    proc.stdout = new EventEmitter() as ChildProcess["stdout"];
    proc.stderr = new EventEmitter() as ChildProcess["stderr"];
    proc.kill = () => true;

    queueMicrotask(() => {
      if (entry.stdout) {
        proc.stdout?.emit("data", Buffer.from(entry.stdout));
      }
      if (entry.stderr) {
        proc.stderr?.emit("data", Buffer.from(entry.stderr));
      }
      proc.emit("close", entry.exitCode);
    });

    return proc;
  };

  return { spawnFn, calls };
}

test("Tirion worker enforces workspace allowlist and builds headless argument array", () => {
  const repo = path.resolve("./workspace/target");
  assert.throws(
    () => assertAllowlistedWorkspace("./workspace/other", [repo]),
    /not in the configured allowlist/,
  );

  const args = buildTirionArgs({
    targetRepoPath: repo,
    prompt: "Fix issue",
    timeoutSeconds: 600,
    readOnly: false,
  });
  assert.ok(args.includes("--cd"));
  assert.ok(args.includes("--prompt"));
  assert.ok(args.includes("--format"));
  assert.ok(args.includes("result-json"));
  assert.ok(args.includes("--timeout"));
  assert.ok(args.includes("--prompt-permission-mode"));
  assert.ok(args.includes("fail-on-ask"));
});

test("Tirion worker parses no-op result-json and enforces max 2 retry attempts", async () => {
  const repo = path.resolve("./workspace/target");
  const { spawnFn, calls } = createMockSpawn([
    {
      exitCode: 1,
      stdout: JSON.stringify({
        outcome: "failed",
        session_id: "sess-1",
        final_text: "transient error",
      }),
    },
    {
      exitCode: 0,
      stdout: JSON.stringify({
        outcome: "completed",
        session_id: "sess-2",
        final_text: "Fixed unused variable in src/math.ts",
        usage: { total_tokens: 150 },
      }),
    },
  ]);

  const worker = new TirionWorker({
    targetRepoPath: repo,
    allowlist: [repo],
    maxAttempts: 5, // must be clamped to 2
    spawnFn,
  });
  assert.equal(worker.maxAttempts, 2);

  const issue: SonarIssue = {
    key: "AY-10",
    projectKey: "demo",
    rule: "typescript:S1481",
    message: "Remove unused variable",
    filePath: "src/math.ts",
    line: 5,
    status: "OPEN",
  };
  const decision: FixDecision = {
    issueKey: "AY-10",
    decision: "AUTO_FIX",
    risk: "LOW",
    reason: "Local code smell",
    expectedFiles: ["src/math.ts"],
    requiredChecks: ["test"],
  };

  const { result, attemptsUsed } = await worker.runFixWithRetry({ issue, decision });
  assert.equal(attemptsUsed, 2);
  assert.equal(calls.length, 2);
  assert.equal(result.ok, true);
  assert.equal(result.sessionId, "sess-2");

  const nonZero = parseTirionResultJson(
    JSON.stringify({ outcome: "completed", session_id: "s" }),
    "",
    1,
    false,
  );
  assert.equal(nonZero.ok, false);
});
