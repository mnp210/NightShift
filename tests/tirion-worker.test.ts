import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { ChildProcess } from "node:child_process";
import { describe, expect, it } from "vitest";
import { buildTirionProviderEnv, loadConfig } from "@reponight/shared";
import {
  TirionWorker,
  buildTirionArgs,
  buildTirionPrompt,
  parseTirionResultJson,
  validateTirionCodingOutcome
} from "@reponight/integrations";

describe("TirionWorker local Ollama environment isolation", () => {
  it("passes Ollama/Tirion settings but never GitHub or SonarQube secrets", async () => {
    const config = loadConfig(
      {
        OMEGA_MODEL_PROVIDER: "ollama",
        OMEGA_MODEL_ID: "qwen3.5:2b-q4_K_M",
        OLLAMA_BASE_URL: "http://127.0.0.1:11434",
        TIRION_HOME: "fixtures/tirion-home",
        GITHUB_TOKEN: "ghp_worker_secret_must_not_pass",
        SONARQUBE_TOKEN: "squ_worker_secret_must_not_pass"
      },
      process.cwd()
    );

    let spawnEnvironment: NodeJS.ProcessEnv | undefined;
    let spawnCommand: string | undefined;
    let spawnArgs: readonly string[] | undefined;

    const worker = new TirionWorker({
      targetRepoPath: process.cwd(),
      allowlist: [process.cwd()],
      inheritEnv: false,
      providerEnv: buildTirionProviderEnv(config),
      spawnFn: (command, args, options) => {
        spawnCommand = command;
        spawnArgs = args;
        spawnEnvironment = options.env;
        const child = new EventEmitter() as unknown as ChildProcess & {
          stdout: PassThrough;
          stderr: PassThrough;
          pid: number;
        };
        const stdout = new PassThrough();
        const stderr = new PassThrough();
        Object.assign(child, { stdout, stderr, pid: 43210 });
        setTimeout(() => {
          stdout.end(
            JSON.stringify({
              schema_version: 1,
              session_id: "sess_env_test",
              outcome: { status: "completed" },
              final_text: "OK"
            })
          );
          child.emit("close", 0);
        }, 0);
        return child;
      }
    });

    const result = await worker.runOnce("Reply with OK");

    expect(result.ok).toBe(true);
    expect(spawnCommand).toBe("tirion");
    expect(spawnArgs).toContain("--format");
    expect(spawnEnvironment?.TIRION_OFFLINE).toBe("1");
    expect(spawnEnvironment?.TIRION_BUILD_PROVIDER_PROFILE).toBe("ollama");
    expect(spawnEnvironment?.TIRION_BUILD_BASE_MODEL).toBe("qwen3.5:2b-q4_K_M");
    expect(spawnEnvironment?.TIRION_HOME).toBe("fixtures/tirion-home");
    expect(spawnEnvironment?.GITHUB_TOKEN).toBeUndefined();
    expect(spawnEnvironment?.SONARQUBE_TOKEN).toBeUndefined();
    expect(JSON.stringify(spawnEnvironment)).not.toContain("must_not_pass");
  });

  it("restricts Tirion to file tools and supplies only authorized file context", () => {
    const args = buildTirionArgs({
      targetRepoPath: "fixtures/repo",
      prompt: "fix",
      timeoutSeconds: 300
    });
    expect(args).toContain("--prompt-permission-mode");
    expect(args[args.indexOf("--prompt-permission-mode") + 1]).toBe("fail-on-ask");
    expect(args).toContain("read_slice");
    expect(args).toContain("apply_patch");
    expect(args).toContain("shell");
    expect(args).not.toContain("bash");
    expect(args).not.toContain("exec");
    expect(args[args.indexOf("--deny-tool") + 1]).toBe("shell");
    expect(args[args.indexOf("repo_map") - 1]).toBe("--deny-tool");
    const allowedTools = args
      .map((value, index) => (value === "--allow-tool" ? args[index + 1] : null))
      .filter(Boolean);
    expect(allowedTools).toEqual(["read_slice", "write_file", "apply_patch"]);

    const prompt = buildTirionPrompt({
      issue: {
        key: "sonar-ui",
        rule: "typescript:S6853",
        message: "A form label must be associated with a control.",
        filePath: "apps/web/src/components/ControlCenterSection.tsx",
        line: 107
      },
      decision: {
        issueKey: "sonar-ui",
        decision: "AUTO_FIX",
        risk: "LOW",
        reason: "test",
        expectedFiles: ["apps/web/src/components/ControlCenterSection.tsx"],
        requiredChecks: ["test", "typecheck", "lint", "build"]
      },
      fileContexts: [
        {
          filePath: "apps/web/src/components/ControlCenterSection.tsx",
          startLine: 100,
          endLine: 110,
          totalLines: 277,
          content: "107: <label>Repository</label>"
        }
      ]
    });
    expect(prompt).toContain("Authorized file context: apps/web/src/components/ControlCenterSection.tsx");
    expect(prompt).toContain("107: <label>Repository</label>");
    expect(prompt).not.toContain("README");
    expect(prompt).toContain("native JSON array");
    expect(prompt).toContain("Do NOT run shell");
  });

  it("classifies zero tool calls with exit code 0 as failure when requireToolCalls is true", () => {
    const stdout = JSON.stringify({
      schema_version: 1,
      session_id: "sess_no_tools",
      outcome: { status: "completed" },
      final_text: "Fixed the issue in ControlCenterSection.tsx.",
      tools: { calls: 0, successes: 0, errors: 0, denials: 0 }
    });

    const parsed = parseTirionResultJson(stdout, "", 0, false, { requireToolCalls: true });
    expect(parsed.ok).toBe(false);
    expect(parsed.outcome).toBe("no_tool_calls");
    expect(parsed.toolCalls).toBe(0);

    const validation = validateTirionCodingOutcome({
      result: parsed,
      changedFiles: ["apps/web/src/components/ControlCenterSection.tsx"],
      expectedFiles: ["apps/web/src/components/ControlCenterSection.tsx"]
    });
    expect(validation.ok).toBe(false);
    expect(validation.reasons.some((r) => r.includes("No tool calls"))).toBe(true);
  });

  it("rejects tool calls with no source changes (empty diff)", () => {
    const parsed = parseTirionResultJson(
      JSON.stringify({
        schema_version: 1,
        session_id: "sess_empty_diff",
        outcome: { status: "completed" },
        final_text: "Read file and claimed fix.",
        tools: { calls: 1, successes: 1, errors: 0, denials: 0 }
      }),
      "",
      0,
      false,
      { requireToolCalls: true }
    );
    expect(parsed.ok).toBe(true);
    expect(parsed.toolCalls).toBe(1);

    const validation = validateTirionCodingOutcome({
      result: parsed,
      changedFiles: [],
      expectedFiles: ["apps/web/src/components/ControlCenterSection.tsx"]
    });
    expect(validation.ok).toBe(false);
    expect(validation.reasons.some((r) => r.includes("empty diff"))).toBe(true);
  });

  it("rejects unauthorized file changes even when tool calls succeed", () => {
    const parsed = parseTirionResultJson(
      JSON.stringify({
        schema_version: 1,
        session_id: "sess_unauth_file",
        outcome: { status: "completed" },
        final_text: "Edited files.",
        tools: { calls: 2, successes: 2, errors: 0, denials: 0 }
      }),
      "",
      0,
      false,
      { requireToolCalls: true }
    );

    const validation = validateTirionCodingOutcome({
      result: parsed,
      changedFiles: ["apps/web/src/components/ControlCenterSection.tsx", ".env"],
      expectedFiles: ["apps/web/src/components/ControlCenterSection.tsx"]
    });
    expect(validation.ok).toBe(false);
    expect(validation.unauthorizedFiles).toEqual([".env"]);
    expect(validation.reasons.some((r) => r.includes("Unauthorized files"))).toBe(true);
  });

  it("accepts valid tool calls with a non-empty authorized diff", () => {
    const parsed = parseTirionResultJson(
      JSON.stringify({
        schema_version: 1,
        session_id: "sess_valid",
        outcome: { status: "completed" },
        final_text: "Updated htmlFor and id attributes.",
        tools: { calls: 2, successes: 2, errors: 0, denials: 0 }
      }),
      "",
      0,
      false,
      { requireToolCalls: true }
    );

    const validation = validateTirionCodingOutcome({
      result: parsed,
      changedFiles: ["apps/web/src/components/ControlCenterSection.tsx"],
      expectedFiles: ["apps/web/src/components/ControlCenterSection.tsx"]
    });
    expect(validation.ok).toBe(true);
    expect(validation.reasons).toEqual([]);
    expect(validation.authorizedFiles).toEqual(["apps/web/src/components/ControlCenterSection.tsx"]);
    expect(validation.unauthorizedFiles).toEqual([]);
  });
});
