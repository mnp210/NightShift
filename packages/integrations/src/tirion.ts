import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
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
  guidance?: string;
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
  contextWarning?: string;
  toolErrorSummary?: string;
  malformedOutput?: boolean;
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
  /** Maximum characters included from a target source file excerpt (keeps small models within context). */
  maxContextChars?: number;
  /** Number of lines before and after the target line to include in the excerpt. */
  contextLineRadius?: number;
  /** Maximum total prompt characters before truncation refuses to send an oversized prompt. */
  maxPromptChars?: number;
  /** Maximum number of model requests passed to Tirion (`--max-model-requests`). */
  maxModelRequests?: number;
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
  sha256?: string;
  targetLine?: number;
  targetLineText?: string;
}

const TIRION_ALLOWED_TOOLS = ["read_slice", "write_file", "apply_patch"] as const;
const TIRION_DENIED_TOOLS = [
  "shell",
  "grep",
  "glob",
  "repo_map",
  "callee_trace",
  "caller_trace",
  "definition_search",
  "reference_search",
  "delegate",
  "explore"
] as const;

const DEFAULT_MAX_CONTEXT_CHARS = 3_000;
const DEFAULT_CONTEXT_LINE_RADIUS = 12;
const DEFAULT_MAX_PROMPT_CHARS = 7_500;
const DEFAULT_MAX_MODEL_REQUESTS = 6;
const MAX_BUFFER_CHARS = 512_000;

export function buildTirionArgs(options: {
  targetRepoPath: string;
  prompt: string;
  timeoutSeconds: number;
  readOnly?: boolean;
  maxModelRequests?: number;
}): string[] {
  const maxRequests = Math.min(Math.max(options.maxModelRequests ?? DEFAULT_MAX_MODEL_REQUESTS, 1), 12);
  const args = [
    "--cd",
    options.targetRepoPath,
    "--mode",
    "build",
    "--access",
    "workspace",
    "--max-model-requests",
    String(maxRequests),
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

export function extractTirionDiagnostics(stderr: string): {
  contextWarning?: string;
  toolErrorSummary?: string;
} {
  if (!stderr.trim()) {
    return {};
  }
  const lines = stderr.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const contextLine = lines.find((line) =>
    /context window|num_ctx|exceeds.*context|prompt.*too long|cpu at the context window/i.test(line)
  );
  const toolErrorLines = lines.filter((line) =>
    /^tool:.*failed:|invalid tool arguments|search text was not found|unknown field|delete_file target missing/i.test(line)
  );
  return {
    ...(contextLine ? { contextWarning: contextLine.slice(0, 400) } : {}),
    ...(toolErrorLines.length > 0
      ? { toolErrorSummary: toolErrorLines.slice(-3).join(" | ").slice(0, 600) }
      : {})
  };
}

export function buildTirionPrompt(options: {
  issue: TirionIssue;
  decision: TirionFixDecision;
  fileContexts?: readonly TirionFileContext[];
  maxPromptChars?: number;
}): string {
  const lines = [
    `Fix issue ${options.issue.key} only.`,
    `Rule: ${options.issue.rule}`,
    `Original issue description: ${options.issue.message}`,
    `File: ${options.issue.filePath ?? "unknown"}${options.issue.line ? `:${options.issue.line}` : ""}`,
    `Authorized editable files: ${options.decision.expectedFiles.join(", ") || "none"}`,
    ...(options.issue.guidance ? [`Required correction / expected behavior: ${options.issue.guidance}`] : [
      "Expected behavior: resolve the reported rule at the target line while preserving existing semantics and leaving unrelated code unchanged."
    ]),
    "",
    "Strict boundaries:",
    "- Edit ONLY the authorized files listed above. Do not inspect other files or repositories.",
    "- Apply the edit on disk using apply_patch (preferred) or write_file before finishing.",
    "- Do NOT run shell, grep, glob, repo_map, callee_trace, caller_trace, definition_search, reference_search, or subagent commands.",
    "- IMPORTANT: Actually INVOKE the `apply_patch` tool call now — do NOT print a JSON code block in assistant text instead of calling the tool.",
    "- For apply_patch, pass `operations` as a native JSON array of objects (never a quoted JSON string). Allowed fields per operation: `path`, `search`, `replace`, `expected_sha256`, `start_line`. Do NOT invent extra fields like `description` or `replace_with_search`.",
    "- When a file's sha256 is given below, pass it as `expected_sha256` directly in `apply_patch` so no `read_slice` call is required first.",
    "- `replace` MUST differ from `search` — a no-op patch is rejected as a failed run.",
    "- Copy `search` verbatim from the excerpt below (no line-number prefixes).",
    "- Make the smallest safe change for this issue only. Do NOT modify unrelated files, secrets, .env, CI, auth, crypto, or protected files.",
    "- Do NOT commit, push, or switch git branches.",
    `- Checks run afterward by RepoNight: ${options.decision.requiredChecks.length > 0 ? options.decision.requiredChecks.join(", ") : "none configured"}.`,
    "- End with a brief list of changed files."
  ];
  for (const context of options.fileContexts ?? []) {
    if (context.targetLine && context.targetLineText !== undefined) {
      lines.push(
        "",
        `Target line to update (${context.filePath}:${context.targetLine}, exact text):`,
        "```",
        context.targetLineText,
        "```"
      );
    }
    lines.push(
      "",
      `Authorized file context: ${context.filePath} (lines ${context.startLine}-${context.endLine} of ${context.totalLines}${context.sha256 ? `, sha256: ${context.sha256}` : ""}, exact text without line numbers):`,
      "```",
      context.content,
      "```"
    );
  }
  const prompt = lines.join("\n");
  const limit = Math.max(options.maxPromptChars ?? DEFAULT_MAX_PROMPT_CHARS, 1_500);
  if (prompt.length > limit) {
    return `${prompt.slice(0, limit - 40)}\n...\n[truncated to fit model context]`;
  }
  return prompt;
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

  const malformedOutput = parsed === null && trimmed.length > 0;
  const diagnostics = extractTirionDiagnostics(stderr);

  let ok =
    !timedOut &&
    exitCode === 0 &&
    parsed !== null &&
    outcome !== "failed" &&
    outcome !== "blocked" &&
    outcome !== "permission_denied" &&
    outcome !== "error";

  // Exit code 0 with no executed tool calls or zero successful tool calls is never a successful coding attempt.
  if (ok && options.requireToolCalls) {
    if (toolCalls <= 0) {
      ok = false;
      outcome = "no_tool_calls";
    } else if (toolSuccesses <= 0 && toolErrors > 0) {
      ok = false;
      outcome = "all_tool_calls_failed";
    }
  } else if (ok && malformedOutput) {
    ok = false;
    outcome = "malformed_output";
  } else if (parsed === null && !timedOut && exitCode === 0) {
    ok = false;
    outcome = trimmed.length > 0 ? "malformed_output" : "empty_output";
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
    ...(diagnostics.contextWarning ? { contextWarning: diagnostics.contextWarning } : {}),
    ...(diagnostics.toolErrorSummary ? { toolErrorSummary: diagnostics.toolErrorSummary } : {}),
    ...(malformedOutput ? { malformedOutput: true } : {}),
    ...(usage ? { usage } : {})
  };
}

/**
 * Strictly validates a Tirion coding attempt: exit code 0 and prose claims are
 * never sufficient. Requires real executed tool calls, at least one successful
 * tool call (when tool error counts are reported), and a non-empty diff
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
  if (options.result.malformedOutput) {
    reasons.push("Tirion produced malformed non-JSON output.");
  }
  if (options.result.exitCode !== 0) {
    reasons.push(`Tirion exited with code ${String(options.result.exitCode)}.`);
  }
  if (options.result.toolCalls <= 0) {
    reasons.push("No tool calls were executed; text claims do not count as a completed fix.");
  } else if (options.result.toolSuccesses <= 0 && options.result.toolErrors > 0) {
    reasons.push(
      `All ${options.result.toolCalls} tool call(s) failed (${options.result.toolErrors} error(s))${options.result.toolErrorSummary ? `: ${options.result.toolErrorSummary}` : "."}`
    );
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

/**
 * Handles small line-number drift when static-analysis findings were reported
 * against an earlier commit (for example `main`) and the working branch has
 * lines inserted or removed above the finding.
 */
function resolveDriftedTargetLine(
  allLines: readonly string[],
  reportedLine: number,
  issue: TirionIssue
): number {
  const clamped = Math.min(Math.max(1, reportedLine), Math.max(1, allLines.length));
  const pattern =
    issue.rule.toLowerCase() === "typescript:s2871"
      ? /\.sort\s*\(\s*\)/
      : null;
  if (!pattern) {
    return clamped;
  }
  if (pattern.test(allLines[clamped - 1] ?? "")) {
    return clamped;
  }
  const searchRadius = 25;
  for (let delta = 1; delta <= searchRadius; delta++) {
    const down = clamped + delta;
    if (down <= allLines.length && pattern.test(allLines[down - 1] ?? "")) {
      return down;
    }
    const up = clamped - delta;
    if (up >= 1 && pattern.test(allLines[up - 1] ?? "")) {
      return up;
    }
  }
  return clamped;
}

export class TirionWorker {
  private readonly tirionBin: string;
  private readonly targetRepoPath: string;
  private readonly timeoutSeconds: number;
  readonly maxAttempts: number;
  private readonly maxContextChars: number;
  private readonly contextLineRadius: number;
  private readonly maxPromptChars: number;
  private readonly maxModelRequests: number;
  private readonly spawnFn: SpawnFunction;
  private readonly inheritEnv: boolean;
  private readonly providerEnv: Record<string, string>;

  constructor(options: TirionWorkerOptions) {
    this.targetRepoPath = assertAllowlistedWorkspace(options.targetRepoPath, options.allowlist);
    this.tirionBin = options.tirionBin ?? "tirion";
    // Keep direct callers bounded even if configuration is bypassed.
    this.timeoutSeconds = Math.min(Math.max(options.timeoutSeconds ?? 300, 10), 900);
    this.maxAttempts = Math.min(Math.max(options.maxAttempts ?? 1, 1), 2);
    this.maxContextChars = Math.min(Math.max(options.maxContextChars ?? DEFAULT_MAX_CONTEXT_CHARS, 800), 12_000);
    this.contextLineRadius = Math.min(Math.max(options.contextLineRadius ?? DEFAULT_CONTEXT_LINE_RADIUS, 5), 60);
    this.maxPromptChars = Math.min(Math.max(options.maxPromptChars ?? DEFAULT_MAX_PROMPT_CHARS, 1_500), 16_000);
    this.maxModelRequests = Math.min(Math.max(options.maxModelRequests ?? DEFAULT_MAX_MODEL_REQUESTS, 1), 12);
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
      readOnly: false,
      maxModelRequests: this.maxModelRequests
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
        if (stdout.length < MAX_BUFFER_CHARS) {
          stdout += chunk.toString().slice(0, MAX_BUFFER_CHARS - stdout.length);
        }
      });
      child.stderr?.on("data", (chunk: Buffer | string) => {
        if (stderr.length < MAX_BUFFER_CHARS) {
          stderr += chunk.toString().slice(0, MAX_BUFFER_CHARS - stderr.length);
        }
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
      const sha256 = createHash("sha256").update(content, "utf8").digest("hex");
      const allLines = content.split(/\r?\n/);
      const reportedLine =
        options.issue.filePath === authorized.normalized && options.issue.line
          ? options.issue.line
          : 1;
      const targetLine = resolveDriftedTargetLine(allLines, reportedLine, options.issue);
      const startLine = Math.max(1, targetLine - this.contextLineRadius);
      const endLine = Math.min(allLines.length, targetLine + this.contextLineRadius);
      // Keep excerpt verbatim (no line-number prefixes) so small models can match `search` strings cleanly.
      const excerpt = allLines
        .slice(startLine - 1, endLine)
        .join("\n")
        .slice(0, this.maxContextChars);
      const targetLineText =
        options.issue.filePath === authorized.normalized &&
        targetLine >= 1 &&
        targetLine <= allLines.length
          ? allLines[targetLine - 1]
          : undefined;
      return {
        filePath: authorized.normalized,
        startLine,
        endLine,
        totalLines: allLines.length,
        content: excerpt,
        sha256,
        ...(targetLineText !== undefined ? { targetLine, targetLineText } : {})
      };
    });

    const basePrompt = buildTirionPrompt({
      issue: options.issue,
      decision: options.decision,
      fileContexts,
      maxPromptChars: this.maxPromptChars
    });

    const startAttempt = Math.max(1, options.startingAttempt ?? 1);
    let lastResult: TirionRunResult | null = null;
    let attemptsUsed = startAttempt - 1;

    for (let attempt = startAttempt; attempt <= this.maxAttempts; attempt++) {
      if (options.signal?.aborted) {
        break;
      }
      attemptsUsed = attempt;
      const failureHint = lastResult?.toolErrorSummary
        ? ` Tool error detail: ${lastResult.toolErrorSummary}.`
        : lastResult?.contextWarning
          ? ` Context warning: ${lastResult.contextWarning}.`
          : "";
      const attemptPrompt =
        attempt === 1
          ? basePrompt
          : `${basePrompt}\n\nRetry attempt ${attempt}: previous attempt ended with outcome '${lastResult?.outcome ?? "unknown"}' and exitCode=${lastResult?.exitCode ?? "null"}.${failureHint} Invoke apply_patch with native JSON array operations (path, search, replace, expected_sha256, start_line), copy search verbatim, and ensure replace differs from search.`;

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
