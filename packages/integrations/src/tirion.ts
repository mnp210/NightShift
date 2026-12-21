import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export interface TirionIssue {
  key: string;
  projectKey?: string;
  rule: string;
  message: string;
  filePath?: string;
  line?: number;
  severity?: string;
  type?: string;
  tags?: string[];
}

export interface TirionFixDecision {
  issueKey: string;
  decision: "AUTO_FIX" | "HUMAN_REVIEW" | "SKIP";
  risk: "LOW" | "MEDIUM" | "HIGH";
  reason: string;
  expectedFiles: string[];
  requiredChecks: string[];
}

export interface TirionRunResult {
  ok: boolean;
  outcome: string;
  sessionId: string | null;
  finalText: string;
  exitCode: number | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  usage?: Record<string, unknown>;
}

export type SpawnFunction = (
  command: string,
  args: readonly string[],
  options: { cwd: string; shell: false; windowsHide?: boolean; env?: NodeJS.ProcessEnv }
) => ChildProcess;

export interface TirionWorkerOptions {
  tirionBin?: string;
  targetRepoPath: string;
  allowlist: readonly string[];
  timeoutSeconds?: number;
  maxAttempts?: number;
  spawnFn?: SpawnFunction;
  /** When false, secrets are not inherited by the worker process. Default: true (kept minimal). */
  inheritEnv?: boolean;
  /** Explicit non-secret runtime variables (for example LLM provider keys). */
  providerEnv?: Record<string, string>;
}

export function assertAllowlistedWorkspace(
  targetRepoPath: string,
  allowlist: readonly string[]
): string {
  const resolvedTarget = path.resolve(targetRepoPath);
  const normalizedTarget =
    process.platform === "win32" ? resolvedTarget.toLowerCase() : resolvedTarget;

  const isAllowed = allowlist.some((entry) => {
    const resolvedEntry = path.resolve(entry);
    const normalizedEntry =
      process.platform === "win32" ? resolvedEntry.toLowerCase() : resolvedEntry;
    return normalizedTarget === normalizedEntry;
  });

  if (!isAllowed) {
    throw new Error(
      `Refusing to run Tirion: workspace '${resolvedTarget}' is not in the configured allowlist.`
    );
  }
  return resolvedTarget;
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
    String(options.timeoutSeconds)
  ];
  if (!options.readOnly) {
    args.push("--prompt-permission-mode", "fail-on-ask");
  }
  return args;
}

export function buildTirionPrompt(options: {
  issue: TirionIssue;
  decision: TirionFixDecision;
  agentsMdContent?: string;
  readmeExcerpt?: string;
}): string {
  const lines = [
    `Fix the repository maintenance issue ${options.issue.key} only.`,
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
    `- Available local checks in this repository: ${options.decision.requiredChecks.length > 0 ? options.decision.requiredChecks.join(", ") : "none configured"}.`,
    "- In your final answer, explain the root cause and list every changed file."
  ];
  if (options.agentsMdContent) {
    lines.push("", "Repository AGENTS.md instructions:", options.agentsMdContent.slice(0, 2000));
  }
  if (options.readmeExcerpt) {
    lines.push("", "Repository README context:", options.readmeExcerpt.slice(0, 1500));
  }
  return lines.join("\n");
}

export function parseTirionResultJson(
  stdout: string,
  stderr: string,
  exitCode: number | null,
  timedOut: boolean
): TirionRunResult {
  const trimmed = stdout.trim();
  let parsed: Record<string, unknown> | null = null;

  if (trimmed) {
    try {
      const candidate = JSON.parse(trimmed);
      if (candidate && typeof candidate === "object") {
        parsed = candidate as Record<string, unknown>;
      }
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
    ...(usage ? { usage } : {})
  };
}

export class TirionWorker {
  private readonly tirionBin: string;
  private readonly targetRepoPath: string;
  private readonly timeoutSeconds: number;
  readonly maxAttempts: number;
  private readonly spawnFn: SpawnFunction;
  private readonly inheritEnv: boolean;
  private readonly providerEnv: Record<string, string>;

  constructor(options: TirionWorkerOptions) {
    this.targetRepoPath = assertAllowlistedWorkspace(options.targetRepoPath, options.allowlist);
    this.tirionBin = options.tirionBin ?? "tirion";
    this.timeoutSeconds = options.timeoutSeconds ?? 300;
    this.maxAttempts = Math.min(Math.max(options.maxAttempts ?? 2, 1), 2);
    this.inheritEnv = options.inheritEnv ?? true;
    this.providerEnv = Object.fromEntries(
      Object.entries(options.providerEnv ?? {}).filter(([, value]) => Boolean(value))
    );
    this.spawnFn =
      options.spawnFn ??
      ((command, args, spawnOptions) => {
        if (process.platform === "win32" && /\.(cmd|bat)$/i.test(command)) {
          return spawn(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", command, ...args], spawnOptions);
        }
        return spawn(command, [...args], spawnOptions);
      });
  }

  async runOnce(prompt: string, options: { signal?: AbortSignal } = {}): Promise<TirionRunResult> {
    const args = buildTirionArgs({
      targetRepoPath: this.targetRepoPath,
      prompt,
      timeoutSeconds: this.timeoutSeconds,
      readOnly: false
    });

    return new Promise<TirionRunResult>((resolve) => {
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      let settled = false;

      const spawnEnv = this.inheritEnv
        ? { ...process.env, ...this.providerEnv }
        : {
            PATH: process.env.PATH ?? "",
            ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
            ...(process.env.COMSPEC ? { COMSPEC: process.env.COMSPEC } : {}),
            ...(process.env.USERPROFILE ? { USERPROFILE: process.env.USERPROFILE } : {}),
            ...(process.env.HOME ? { HOME: process.env.HOME } : {}),
            ...(process.env.APPDATA ? { APPDATA: process.env.APPDATA } : {}),
            ...(process.env.LOCALAPPDATA ? { LOCALAPPDATA: process.env.LOCALAPPDATA } : {}),
            ...(process.env.TEMP ? { TEMP: process.env.TEMP } : {}),
            ...(process.env.TMP ? { TMP: process.env.TMP } : {}),
            ...this.providerEnv
          };
      const child = this.spawnFn(this.tirionBin, args, {
        cwd: this.targetRepoPath,
        shell: false,
        windowsHide: true,
        env: spawnEnv
      });

      const killChild = () => {
        try {
          if (process.platform === "win32" && child.pid) {
            spawn("taskkill", ["/F", "/T", "/PID", String(child.pid)], {
              shell: false,
              stdio: "ignore",
              windowsHide: true
            });
          } else {
            child.kill("SIGKILL");
          }
        } catch {
          // ignore kill errors
        }
      };

      const timer = setTimeout(() => {
        timedOut = true;
        killChild();
      }, (this.timeoutSeconds + 10) * 1000);

      const onAbort = () => killChild();
      options.signal?.addEventListener("abort", onAbort, { once: true });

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
        options.signal?.removeEventListener("abort", onAbort);
        resolve({
          ok: false,
          outcome: "spawn_error",
          sessionId: null,
          finalText: "",
          exitCode: null,
          timedOut,
          stdout,
          stderr: `${stderr}\n${err.message}`.trim()
        });
      });
      child.on("close", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
        resolve(parseTirionResultJson(stdout, stderr, code, timedOut));
      });
    });
  }

  async runFixWithRetry(options: {
    issue: TirionIssue;
    decision: TirionFixDecision;
    startingAttempt?: number;
    onAttempt?: (attempt: number, result: TirionRunResult) => void;
    signal?: AbortSignal;
  }): Promise<{ result: TirionRunResult; attemptsUsed: number }> {
    const agentsPath = path.join(this.targetRepoPath, "AGENTS.md");
    const readmePath = path.join(this.targetRepoPath, "README.md");
    const agentsMdContent = existsSync(agentsPath) ? readFileSync(agentsPath, "utf8") : undefined;
    const readmeExcerpt = existsSync(readmePath) ? readFileSync(readmePath, "utf8") : undefined;

    const basePrompt = buildTirionPrompt({
      issue: options.issue,
      decision: options.decision,
      ...(agentsMdContent ? { agentsMdContent } : {}),
      ...(readmeExcerpt ? { readmeExcerpt } : {})
    });

    const startAttempt = Math.max(1, options.startingAttempt ?? 1);
    let lastResult: TirionRunResult | null = null;
    let attemptsUsed = startAttempt - 1;

    for (let attempt = startAttempt; attempt <= this.maxAttempts; attempt++) {
      if (options.signal?.aborted) {
        break;
      }
      attemptsUsed = attempt;
      const attemptPrompt =
        attempt === 1
          ? basePrompt
          : `${basePrompt}\n\nRetry attempt ${attempt}: previous attempt ended with outcome '${lastResult?.outcome ?? "unknown"}' and exitCode=${lastResult?.exitCode ?? "null"}. Re-check the exact file and produce a clean, minimal fix.`;

      const result = await this.runOnce(attemptPrompt, options.signal ? { signal: options.signal } : {});
      options.onAttempt?.(attempt, result);
      lastResult = result;
      if (result.ok) {
        return { result, attemptsUsed };
      }
    }

    return {
      result:
        lastResult ?? {
          ok: false,
          outcome: "max_attempts_exceeded",
          sessionId: null,
          finalText: "",
          exitCode: null,
          timedOut: false,
          stdout: "",
          stderr: "Maximum Tirion attempts reached."
        },
      attemptsUsed
    };
  }
}
