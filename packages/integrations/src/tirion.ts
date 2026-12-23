import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { validateAuthorizedRepoPath } from "@reponight/shared";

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
  toolCalls: number;
  toolSuccesses: number;
  toolErrors: number;
  toolDenials: number;
  usage?: Record<string, unknown>;
}

export interface TirionCodingValidationResult {
  ok: boolean;
  reasons: string[];
  authorizedFiles: string[];
  unauthorizedFiles: string[];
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

export interface TirionFileContext {
  filePath: string;
  startLine: number;
  endLine: number;
  totalLines: number;
  content: string;
}

const TIRION_ALLOWED_TOOLS = ["read_slice", "write_file", "apply_patch"] as const;
const TIRION_DENIED_TOOLS = [
  "shell",
  "repo_map",
  "callee_trace",
  "caller_trace",
  "definition_search",
  "reference_search",
  "delegate",
  "explore"
] as const;

export function buildTirionArgs(options: {
  targetRepoPath: string;
  prompt: string;
  timeoutSeconds: number;
  readOnly?: boolean;
}): string[] {
  const args = [
    "--cd",
    options.targetRepoPath,
    "--mode",
    "build",
    "--access",
    "workspace",
    "--max-model-requests",
    "6",
    "--no-subagents",
    ...TIRION_ALLOWED_TOOLS.flatMap((toolName) => ["--allow-tool", toolName]),
    ...TIRION_DENIED_TOOLS.flatMap((toolName) => ["--deny-tool", toolName]),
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
  fileContexts?: readonly TirionFileContext[];
}): string {
  const lines = [
    `Fix the repository maintenance issue ${options.issue.key} only.`,
    `Rule: ${options.issue.rule}`,
    `Message: ${options.issue.message}`,
    `File: ${options.issue.filePath ?? "unknown"}${options.issue.line ? `:${options.issue.line}` : ""}`,
    `Authorized editable files: ${options.decision.expectedFiles.join(", ") || "none"}`,
    "",
    "Strict boundaries:",
    "- Only the selected finding and the authorized file excerpt below are relevant. Do not inspect other files or repositories.",
    "- Use apply_patch or write_file to edit only the authorized files on disk before you finish. Do not stop after analysis only.",
    "- Do NOT run shell, package-manager, test, git, network, or subagent commands. RepoNight runs repository checks after you finish.",
    "- Do NOT use repo_map, callee_trace, caller_trace, definition_search, or reference_search.",
    "- Send apply_patch operations as a native JSON array of operation objects. Never encode operations as a quoted JSON string.",
    "- Make the smallest safe change to resolve only this issue. Do not modify unrelated files.",
    "- Add or update a deterministic companion test only if needed: same directory `<name>.test/test.spec`, or adjacent `__tests__/<name>.test/test.spec`.",
    "- Do NOT commit, push, or alter git branches.",
    "- Do NOT modify secrets, .env files, CI credentials, deployment files, authentication, authorization, cryptography, or protected/reference files.",
    `- Available local checks in this repository: ${options.decision.requiredChecks.length > 0 ? options.decision.requiredChecks.join(", ") : "none configured"}.`,
    "- In your final answer, briefly state what changed and list every changed file."
  ];
  for (const context of options.fileContexts ?? []) {
    lines.push(
      "",
      `Authorized file context: ${context.filePath} (lines ${context.startLine}-${context.endLine} of ${context.totalLines})`,
      "```",
      context.content,
      "```"
    );
  }
  return lines.join("\n");
}

export function parseTirionResultJson(
  stdout: string,
  stderr: string,
  exitCode: number | null,
  timedOut: boolean,
  options: { requireToolCalls?: boolean } = {}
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

  const rawOutcome = parsed?.outcome;
  let outcome =
    typeof rawOutcome === "string"
      ? rawOutcome
      : rawOutcome &&
          typeof rawOutcome === "object" &&
          typeof (rawOutcome as Record<string, unknown>).status === "string"
        ? String((rawOutcome as Record<string, unknown>).status)
        : timedOut
          ? "timed_out"
          : exitCode === 0
            ? "completed"
            : "failed";

  const toolsObj =
    parsed && parsed.tools && typeof parsed.tools === "object"
      ? (parsed.tools as Record<string, unknown>)
      : null;
  const toolCalls = typeof toolsObj?.calls === "number" ? toolsObj.calls : 0;
  const toolSuccesses = typeof toolsObj?.successes === "number" ? toolsObj.successes : 0;
  const toolErrors = typeof toolsObj?.errors === "number" ? toolsObj.errors : 0;
  const toolDenials = typeof toolsObj?.denials === "number" ? toolsObj.denials : 0;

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

  let ok =
    !timedOut &&
    exitCode === 0 &&
    parsed !== null &&
    outcome !== "failed" &&
    outcome !== "blocked" &&
    outcome !== "permission_denied" &&
    outcome !== "error";

  // Exit code 0 with no executed tool calls is never a successful coding attempt.
  if (ok && options.requireToolCalls && toolCalls <= 0) {
    ok = false;
    outcome = "no_tool_calls";
  }

  return {
    ok,
    outcome,
    sessionId,
    finalText,
    exitCode,
    timedOut,
    stdout,
    stderr,
    toolCalls,
    toolSuccesses,
    toolErrors,
    toolDenials,
    ...(usage ? { usage } : {})
  };
}

/**
 * Strictly validates a Tirion coding attempt: exit code 0 and prose claims are
 * never sufficient. Requires real executed tool calls and a non-empty diff
 * strictly confined to authorized repository paths.
 */
export function validateTirionCodingOutcome(options: {
  result: TirionRunResult;
  changedFiles: readonly string[];
  expectedFiles: readonly string[];
}): TirionCodingValidationResult {
  const reasons: string[] = [];
  const authorizedSet = new Set(
    options.expectedFiles.map((file) => file.replace(/\\/g, "/").replace(/^\.\//, ""))
  );
  const normalizedChanged = options.changedFiles
    .map((file) => file.replace(/\\/g, "/").replace(/^\.\//, ""))
    .filter(Boolean);

  const authorizedFiles = normalizedChanged.filter((file) => authorizedSet.has(file));
  const unauthorizedFiles = normalizedChanged.filter((file) => !authorizedSet.has(file));

  if (options.result.timedOut) {
    reasons.push("Tirion attempt timed out.");
  }
  if (options.result.exitCode !== 0) {
    reasons.push(`Tirion exited with code ${String(options.result.exitCode)}.`);
  }
  if (options.result.toolCalls <= 0) {
    reasons.push("No tool calls were executed; text claims do not count as a completed fix.");
  }
  if (normalizedChanged.length === 0) {
    reasons.push("No source files were modified (empty diff).");
  }
  if (unauthorizedFiles.length > 0) {
    reasons.push(`Unauthorized files were modified: ${unauthorizedFiles.join(", ")}.`);
  }

  return {
    ok: reasons.length === 0 && options.result.ok,
    reasons,
    authorizedFiles,
    unauthorizedFiles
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
    // Keep direct callers bounded even if configuration is bypassed.
    this.timeoutSeconds = Math.min(Math.max(options.timeoutSeconds ?? 300, 10), 900);
    this.maxAttempts = Math.min(Math.max(options.maxAttempts ?? 1, 1), 2);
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

  async runOnce(
    prompt: string,
    options: { signal?: AbortSignal; requireToolCalls?: boolean } = {}
  ): Promise<TirionRunResult> {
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
          stderr: `${stderr}\n${err.message}`.trim(),
          toolCalls: 0,
          toolSuccesses: 0,
          toolErrors: 0,
          toolDenials: 0
        });
      });
      child.on("close", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
        resolve(
          parseTirionResultJson(stdout, stderr, code, timedOut, {
            requireToolCalls: options.requireToolCalls ?? false
          })
        );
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
    const fileContexts = options.decision.expectedFiles.map((expectedFile) => {
      const authorized = validateAuthorizedRepoPath({
        repoRoot: this.targetRepoPath,
        filePath: expectedFile
      });
      if (!authorized.valid || !authorized.canonicalPath) {
        throw new Error(
          `Refusing to run Tirion: authorized file check failed for '${expectedFile}': ${authorized.reason ?? "invalid path"}.`
        );
      }
      const content = readFileSync(authorized.canonicalPath, "utf8");
      const allLines = content.split(/\r?\n/);
      const targetLine =
        options.issue.filePath === authorized.normalized && options.issue.line
          ? options.issue.line
          : 1;
      const startLine = Math.max(1, targetLine - 35);
      const endLine = Math.min(allLines.length, targetLine + 45);
      const numbered = allLines
        .slice(startLine - 1, endLine)
        .map((line, index) => `${startLine + index}: ${line}`)
        .join("\n")
        .slice(0, 12_000);
      return {
        filePath: authorized.normalized,
        startLine,
        endLine,
        totalLines: allLines.length,
        content: numbered
      };
    });

    const basePrompt = buildTirionPrompt({
      issue: options.issue,
      decision: options.decision,
      fileContexts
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

      const result = await this.runOnce(attemptPrompt, {
        ...(options.signal ? { signal: options.signal } : {}),
        requireToolCalls: true
      });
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
          stderr: "Maximum Tirion attempts reached.",
          toolCalls: 0,
          toolSuccesses: 0,
          toolErrors: 0,
          toolDenials: 0
        },
      attemptsUsed
    };
  }
}
