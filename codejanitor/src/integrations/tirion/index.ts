import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { FixDecision, SonarIssue, TirionRunResult } from "../../types/index.js";

export type SpawnFunction = (
  command: string,
  args: readonly string[],
  options: {
    cwd: string;
    shell: false;
    windowsHide?: boolean;
  },
) => ChildProcess;

export type TirionWorkerOptions = {
  tirionBin?: string;
  targetRepoPath: string;
  allowlist: readonly string[];
  timeoutSeconds?: number;
  maxAttempts?: number;
  spawnFn?: SpawnFunction;
};

export function assertAllowlistedWorkspace(
  targetRepoPath: string,
  allowlist: readonly string[],
): string {
  const resolvedTarget = path.resolve(targetRepoPath);
  const normalizedTarget = process.platform === "win32"
    ? resolvedTarget.toLowerCase()
    : resolvedTarget;

  const isAllowed = allowlist.some((entry) => {
    const resolvedEntry = path.resolve(entry);
    const normalizedEntry = process.platform === "win32"
      ? resolvedEntry.toLowerCase()
      : resolvedEntry;
    return normalizedTarget === normalizedEntry;
  });

  if (!isAllowed) {
    throw new Error(
      `Refusing to run Tirion: workspace '${resolvedTarget}' is not in the configured allowlist.`,
    );
  }
  return resolvedTarget;
}

export function buildTirionPrompt(options: {
  issue: SonarIssue;
  decision: FixDecision;
  agentsMdContent?: string;
  readmeExcerpt?: string;
  requiredChecks: readonly string[];
}): string {
  const lines: string[] = [
    `Fix SonarQube issue ${options.issue.key} only.`,
    `Rule: ${options.issue.rule}`,
    `Message: ${options.issue.message}`,
    `File: ${options.issue.filePath ?? "unknown"}${options.issue.line ? `:${options.issue.line}` : ""}`,
    `Expected editable files: ${options.decision.expectedFiles.join(", ") || "none"}`,
    "",
    "Strict boundaries:",
    "- Make the smallest safe change to resolve only this issue.",
    "- Add or update a focused test if appropriate.",
    "- Do NOT commit, push, or alter git branches.",
    "- Do NOT modify secrets, .env files, CI credentials, deployment files, authentication, authorization, cryptography, or unrelated files.",
    `- Available local checks in this repository: ${options.requiredChecks.length > 0 ? options.requiredChecks.join(", ") : "none configured"}.`,
    "- In your final answer, explain the root cause and list every changed file.",
  ];

  if (options.agentsMdContent) {
    lines.push("", "Repository AGENTS.md instructions:", options.agentsMdContent.slice(0, 2000));
  }
  if (options.readmeExcerpt) {
    lines.push("", "Repository README context:", options.readmeExcerpt.slice(0, 1500));
  }

  return lines.join("\n");
}

export function buildTirionArgs(options: {
  targetRepoPath: string;
  prompt: string;
  timeoutSeconds: number;
  readOnly?: boolean;
}): string[] {
  const args = [
    "--cd",
    options.targetRepoPath,
    "--prompt",
    options.prompt,
    "--format",
    "result-json",
    "--timeout",
    String(options.timeoutSeconds),
  ];

  if (!options.readOnly) {
    args.push("--prompt-permission-mode", "fail-on-ask");
  }

  return args;
}

export function parseTirionResultJson(
  stdout: string,
  stderr: string,
  exitCode: number | null,
  timedOut: boolean,
): TirionRunResult {
  const trimmed = stdout.trim();
  let parsed: Record<string, unknown> | null = null;

  if (trimmed) {
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      const lines = trimmed.split(/\r?\n/).reverse();
      for (const line of lines) {
        try {
          const candidate = JSON.parse(line.trim());
          if (candidate && typeof candidate === "object") {
            parsed = candidate as Record<string, unknown>;
            break;
          }
        } catch {
          // keep scanning lines
        }
      }
    }
  }

  const sessionId =
    parsed && typeof parsed.session_id === "string"
      ? parsed.session_id
      : parsed && typeof parsed.sessionId === "string"
        ? parsed.sessionId
        : null;

  const outcome =
    parsed && typeof parsed.outcome === "string"
      ? parsed.outcome
      : timedOut
        ? "timed_out"
        : exitCode === 0
          ? "completed"
          : "failed";

  const finalText =
    parsed && typeof parsed.final_text === "string"
      ? parsed.final_text
      : parsed && typeof parsed.result === "string"
        ? parsed.result
        : parsed && typeof parsed.text === "string"
          ? parsed.text
          : trimmed;

  const usage =
    parsed && parsed.usage && typeof parsed.usage === "object"
      ? (parsed.usage as Record<string, unknown>)
      : undefined;

  const ok =
    !timedOut &&
    exitCode === 0 &&
    parsed !== null &&
    outcome !== "failed" &&
    outcome !== "blocked" &&
    outcome !== "permission_denied" &&
    outcome !== "error";

  return {
    ok,
    outcome,
    sessionId,
    finalText,
    exitCode,
    timedOut,
    stdout,
    stderr,
    usage,
  };
}

export class TirionWorker {
  private readonly tirionBin: string;
  private readonly targetRepoPath: string;
  private readonly timeoutSeconds: number;
  readonly maxAttempts: number;
  private readonly spawnFn: SpawnFunction;

  constructor(options: TirionWorkerOptions) {
    this.targetRepoPath = assertAllowlistedWorkspace(
      options.targetRepoPath,
      options.allowlist,
    );
    this.tirionBin = options.tirionBin ?? "tirion";
    this.timeoutSeconds = options.timeoutSeconds ?? 600;
    this.maxAttempts = Math.min(Math.max(options.maxAttempts ?? 2, 1), 2);
    this.spawnFn =
      options.spawnFn ??
      ((command, args, spawnOptions) => {
        if (process.platform === "win32" && /\.(cmd|bat)$/i.test(command)) {
          return spawn(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", command, ...args], spawnOptions);
        }
        return spawn(command, [...args], spawnOptions);
      });
  }

  async runOnce(
    prompt: string,
    options: { readOnly?: boolean } = {},
  ): Promise<TirionRunResult> {
    const args = buildTirionArgs({
      targetRepoPath: this.targetRepoPath,
      prompt,
      timeoutSeconds: this.timeoutSeconds,
      readOnly: options.readOnly,
    });

    return new Promise<TirionRunResult>((resolve) => {
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      let settled = false;

      const child = this.spawnFn(this.tirionBin, args, {
        cwd: this.targetRepoPath,
        shell: false,
        windowsHide: true,
      });

      const timer = setTimeout(() => {
        timedOut = true;
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore kill error
        }
      }, (this.timeoutSeconds + 10) * 1000);

      child.stdout?.on("data", (chunk: Buffer | string) => {
        stdout += chunk.toString();
      });

      child.stderr?.on("data", (chunk: Buffer | string) => {
        stderr += chunk.toString();
      });

      child.on("error", (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          ok: false,
          outcome: "spawn_error",
          sessionId: null,
          finalText: "",
          exitCode: null,
          timedOut,
          stdout,
          stderr: `${stderr}\n${err.message}`.trim(),
        });
      });

      child.on("close", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(parseTirionResultJson(stdout, stderr, code, timedOut));
      });
    });
  }

  async runFixWithRetry(options: {
    issue: SonarIssue;
    decision: FixDecision;
    startingAttempt?: number;
    onAttempt?: (attempt: number, result: TirionRunResult) => void;
  }): Promise<{ result: TirionRunResult; attemptsUsed: number }> {
    const agentsPath = path.join(this.targetRepoPath, "AGENTS.md");
    const readmePath = path.join(this.targetRepoPath, "README.md");
    const agentsMdContent = fs.existsSync(agentsPath)
      ? fs.readFileSync(agentsPath, "utf8")
      : undefined;
    const readmeExcerpt = fs.existsSync(readmePath)
      ? fs.readFileSync(readmePath, "utf8")
      : undefined;

    const basePrompt = buildTirionPrompt({
      issue: options.issue,
      decision: options.decision,
      agentsMdContent,
      readmeExcerpt,
      requiredChecks: options.decision.requiredChecks,
    });

    const startAttempt = Math.max(1, options.startingAttempt ?? 1);
    let lastResult: TirionRunResult | null = null;
    let attemptsUsed = startAttempt - 1;

    for (let attempt = startAttempt; attempt <= this.maxAttempts; attempt++) {
      attemptsUsed = attempt;
      const attemptPrompt =
        attempt === 1
          ? basePrompt
          : `${basePrompt}\n\nRetry attempt ${attempt}: previous attempt ended with outcome '${lastResult?.outcome ?? "unknown"}' and exitCode=${lastResult?.exitCode ?? "null"}. Re-check the exact file and produce a clean, minimal fix.`;

      const result = await this.runOnce(attemptPrompt, { readOnly: false });
      options.onAttempt?.(attempt, result);
      lastResult = result;
      if (result.ok) {
        return { result, attemptsUsed };
      }
    }

    return {
      result: lastResult ?? {
        ok: false,
        outcome: "max_attempts_exceeded",
        sessionId: null,
        finalText: "",
        exitCode: null,
        timedOut: false,
        stdout: "",
        stderr: "Maximum Tirion attempts reached.",
      },
      attemptsUsed,
    };
  }
}
