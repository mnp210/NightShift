import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

export interface CommandOutput {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

export async function runProcess(
  command: string,
  args: readonly string[],
  cwd: string,
  timeoutMs = 120_000
): Promise<CommandOutput> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;

    const isWinCmd =
      process.platform === "win32" && (command === "npm" || /\.(cmd|bat)$/i.test(command));
    const spawnCommand = isWinCmd ? process.env.ComSpec || "cmd.exe" : command;
    const spawnArgs = isWinCmd
      ? ["/d", "/s", "/c", command === "npm" ? "npm.cmd" : command, ...args]
      : [...args];

    const child = spawn(spawnCommand, spawnArgs, {
      cwd,
      shell: false,
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }
    });

    const timer = setTimeout(() => {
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
        // ignore
      }
    }, timeoutMs);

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
      resolve({ exitCode: null, stdout, stderr: `${stderr}\n${err.message}`.trim() });
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode: code, stdout, stderr });
    });
  });
}

export function isRepositoryInAllowlist(
  fullName: string,
  allowlist: readonly string[]
): boolean {
  if (allowlist.length === 0) {
    return true;
  }
  const normalized = fullName.trim().toLowerCase();
  return allowlist.some((entry) => entry.trim().toLowerCase() === normalized);
}

export function sanitizeBranchSegment(value: string): string {
  const replaced = value.replace(/[^A-Za-z0-9._-]+/g, "-");
  let start = 0;
  let end = replaced.length;
  while (start < end && replaced[start] === "-") start += 1;
  while (end > start && replaced[end - 1] === "-") end -= 1;
  return replaced.slice(start, end) || "run";
}

export async function getGitBranch(repoPath: string): Promise<string> {
  const res = await runProcess("git", ["rev-parse", "--abbrev-ref", "HEAD"], repoPath);
  if (res.exitCode !== 0) {
    throw new Error(`Failed to determine git branch in '${repoPath}': ${res.stderr}`);
  }
  return res.stdout.trim();
}

export async function getGitHeadCommit(repoPath: string): Promise<string> {
  const res = await runProcess("git", ["rev-parse", "HEAD"], repoPath);
  if (res.exitCode !== 0) {
    throw new Error(`Failed to read HEAD commit in '${repoPath}': ${res.stderr}`);
  }
  return res.stdout.trim();
}

export async function isWorkspaceClean(repoPath: string): Promise<{ clean: boolean; porcelain: string }> {
  const res = await runProcess("git", ["status", "--porcelain"], repoPath);
  if (res.exitCode !== 0) {
    throw new Error(`git status failed in '${repoPath}': ${res.stderr}`);
  }
  const trimmed = res.stdout.trim();
  return { clean: trimmed.length === 0, porcelain: trimmed };
}

/**
 * Resolves a dedicated local workspace for a repository. The workspace must be
 * allowlisted (by repository full name or explicit path allowlist). If the
 * workspace directory does not exist, it is cloned from GitHub.
 */
export async function ensureWorkspaceRepository(options: {
  repositoryFullName: string;
  workspaceRoot: string;
  repoAllowlist: readonly string[];
  pathAllowlist?: readonly string[];
  defaultBranch?: string;
}): Promise<{ workspacePath: string; cloned: boolean }> {
  if (!isRepositoryInAllowlist(options.repositoryFullName, options.repoAllowlist)) {
    throw new Error(
      `Refusing to touch repository '${options.repositoryFullName}': not in REPONIGHT_REPO_ALLOWLIST.`
    );
  }

  const root = path.resolve(options.workspaceRoot);
  mkdirSync(root, { recursive: true });

  // If the workspace root itself is a git repository, use it as a single-repo workspace.
  const rootGit = path.join(root, ".git");
  if (existsSync(rootGit)) {
    const pathAllowed =
      !options.pathAllowlist ||
      options.pathAllowlist.length === 0 ||
      options.pathAllowlist.some((entry) => path.resolve(entry).toLowerCase() === root.toLowerCase());
    if (!pathAllowed) {
      throw new Error(`Refusing to use workspace '${root}': not in workspace path allowlist.`);
    }
    return { workspacePath: root, cloned: false };
  }

  const dirName = options.repositoryFullName.replace(/[^A-Za-z0-9._-]+/g, "__");
  const workspacePath = path.join(root, dirName);

  if (!existsSync(path.join(workspacePath, ".git"))) {
    mkdirSync(path.dirname(workspacePath), { recursive: true });
    const url = `https://github.com/${options.repositoryFullName}.git`;
    const clone = await runProcess("git", ["clone", "--quiet", url, workspacePath], root, 180_000);
    if (clone.exitCode !== 0) {
      throw new Error(
        `Failed to clone '${options.repositoryFullName}' into '${workspacePath}': ${clone.stderr.trim()}`
      );
    }
    return { workspacePath, cloned: true };
  }

  return { workspacePath, cloned: false };
}

export async function prepareIsolatedBranch(options: {
  repoPath: string;
  branchName: string;
  baseBranch?: string;
  /** When reusing an existing daemon branch, reject switching away from a different dirty branch. */
  expectedBaseCommit?: string | null;
}): Promise<{ branch: string; baseCommit: string; reused: boolean }> {
  if (options.branchName === "main" || options.branchName === "master") {
    throw new Error("Refusing to modify the default branch directly.");
  }
  if (!options.branchName.startsWith("reponight/")) {
    throw new Error(
      `Refusing to use non-isolated branch '${options.branchName}'; branch name must start with 'reponight/'.`
    );
  }

  const { clean, porcelain } = await isWorkspaceClean(options.repoPath);
  const currentBranch = await getGitBranch(options.repoPath);

  const exists = await runProcess(
    "git",
    ["show-ref", "--verify", "--quiet", `refs/heads/${options.branchName}`],
    options.repoPath
  );

  if (exists.exitCode === 0) {
    if (currentBranch !== options.branchName) {
      if (!clean) {
        throw new Error(
          `Refusing to switch from dirty branch '${currentBranch}' to '${options.branchName}' (${porcelain.split(/\r?\n/).length} entries).`
        );
      }
      const checkout = await runProcess("git", ["checkout", options.branchName], options.repoPath);
      if (checkout.exitCode !== 0) {
        throw new Error(`Failed to switch to branch '${options.branchName}': ${checkout.stderr}`);
      }
    }
    const headCommit = await getGitHeadCommit(options.repoPath);
    if (options.expectedBaseCommit && headCommit !== options.expectedBaseCommit) {
      throw new Error(
        `Unexpected HEAD commit '${headCommit}' on reused branch '${options.branchName}'; expected '${options.expectedBaseCommit}'.`
      );
    }
    return { branch: options.branchName, baseCommit: headCommit, reused: true };
  }

  if (!clean && currentBranch !== options.branchName) {
    throw new Error(
      `Refusing to create an isolated branch on a dirty workspace (${porcelain.split(/\r?\n/).length} entries).`
    );
  }

  if (currentBranch === "main" || currentBranch === "master") {
    if (!clean) {
      throw new Error("Refusing to start on a dirty default branch.");
    }
  }

  const baseRef = options.baseBranch
    ? await runProcess("git", ["show-ref", "--verify", "--quiet", `refs/heads/${options.baseBranch}`], options.repoPath)
    : { exitCode: 1, stdout: "", stderr: "" };

  const createArgs =
    options.baseBranch && baseRef.exitCode === 0
      ? ["checkout", "-b", options.branchName, options.baseBranch]
      : ["checkout", "-b", options.branchName];

  const created = await runProcess("git", createArgs, options.repoPath);
  if (created.exitCode !== 0) {
    throw new Error(`Failed to create branch '${options.branchName}': ${created.stderr}`);
  }
  return { branch: options.branchName, baseCommit: await getGitHeadCommit(options.repoPath), reused: false };
}

export async function getChangedFiles(repoPath: string, baseCommit?: string | null): Promise<string[]> {
  const files = new Set<string>();
  const unstaged = await runProcess("git", ["diff", "--name-only"], repoPath);
  for (const line of unstaged.stdout.split(/\r?\n/)) {
    if (line.trim()) files.add(line.trim());
  }
  const staged = await runProcess("git", ["diff", "--cached", "--name-only"], repoPath);
  for (const line of staged.stdout.split(/\r?\n/)) {
    if (line.trim()) files.add(line.trim());
  }
  const untracked = await runProcess("git", ["ls-files", "--others", "--exclude-standard"], repoPath);
  for (const line of untracked.stdout.split(/\r?\n/)) {
    if (line.trim()) files.add(line.trim());
  }
  if (baseCommit) {
    const committed = await runProcess("git", ["diff", "--name-only", `${baseCommit}..HEAD`], repoPath);
    for (const line of committed.stdout.split(/\r?\n/)) {
      if (line.trim()) files.add(line.trim());
    }
  }
  return Array.from(files).sort((a, b) => a.localeCompare(b));
}

export async function runGitDiffCheck(repoPath: string): Promise<boolean> {
  const res = await runProcess("git", ["diff", "--check"], repoPath);
  return res.exitCode === 0;
}

export function detectRepoCheckScripts(repoPath: string): string[] {
  const pkgPath = path.join(repoPath, "package.json");
  if (!existsSync(pkgPath)) {
    return [];
  }
  try {
    const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as { scripts?: Record<string, string> };
    const scripts = parsed.scripts ?? {};
    const orderedCandidates = ["test", "typecheck", "lint", "build"];
    return orderedCandidates.filter((name) => {
      const cmd = scripts[name];
      return typeof cmd === "string" && cmd.trim().length > 0 && !cmd.includes("no test specified");
    });
  } catch {
    return [];
  }
}

export interface CheckCommandResult {
  command: string;
  args: string[];
  exitCode: number | null;
  passed: boolean;
  durationMs: number;
  outputSummary: string;
}

export interface LocalCheckSummary {
  passed: boolean;
  diffClean: boolean;
  changedFiles: string[];
  forbiddenFiles: string[];
  unexpectedFiles: string[];
  invalidFiles: string[];
  commands: CheckCommandResult[];
  reasons: string[];
}

export async function runLocalVerificationChecks(options: {
  repoPath: string;
  expectedFiles: readonly string[];
  /** Files modified and locally verified by earlier cycles on the same daemon branch. */
  priorChangedFiles?: readonly string[];
  requiredChecks?: readonly string[];
  baseCommit?: string | null;
  forbiddenFileCheck: (filePath: string) => boolean;
  isCompanionFile: (changedFile: string, expectedFiles: readonly string[]) => boolean;
  validateChangedFile?: (filePath: string) => { valid: boolean; reason?: string };
}): Promise<LocalCheckSummary> {
  const reasons: string[] = [];
  const changedFiles = await getChangedFiles(options.repoPath, options.baseCommit);
  const diffClean = await runGitDiffCheck(options.repoPath);
  const priorSet = new Set(options.priorChangedFiles ?? []);

  const invalidFiles: string[] = [];
  const invalidReasons: string[] = [];
  for (const file of changedFiles) {
    if (!options.validateChangedFile) continue;
    const result = options.validateChangedFile(file);
    if (!result.valid) {
      invalidFiles.push(file);
      invalidReasons.push(`Invalid changed file '${file}': ${result.reason ?? "path authorization failed"}`);
    }
  }

  const forbiddenFiles = changedFiles.filter(
    (file) => !invalidFiles.includes(file) && options.forbiddenFileCheck(file)
  );
  const unexpectedFiles = changedFiles.filter(
    (file) =>
      !invalidFiles.includes(file) &&
      !forbiddenFiles.includes(file) &&
      !options.expectedFiles.includes(file) &&
      !priorSet.has(file) &&
      !options.isCompanionFile(file, options.expectedFiles)
  );

  if (changedFiles.length === 0) {
    reasons.push("No modified or added files found.");
  }
  if (!diffClean) {
    reasons.push("git diff --check reported whitespace or conflict marker issues.");
  }
  if (invalidFiles.length > 0) {
    reasons.push(...invalidReasons);
  }
  if (forbiddenFiles.length > 0) {
    reasons.push(`Forbidden files touched: ${forbiddenFiles.join(", ")}`);
  }
  if (unexpectedFiles.length > 0) {
    reasons.push(`Unexpected files touched: ${unexpectedFiles.join(", ")}`);
  }

  const scriptsToRun =
    options.requiredChecks && options.requiredChecks.length > 0
      ? options.requiredChecks
      : detectRepoCheckScripts(options.repoPath);

  const commands: CheckCommandResult[] = [];
  let allCommandsPassed = true;

  for (const scriptName of scriptsToRun) {
    const args = scriptName === "test" ? ["test"] : ["run", scriptName];
    const startedMs = Date.now();
    const res = await runProcess("npm", args, options.repoPath, 300_000);
    const durationMs = Date.now() - startedMs;
    const passed = res.exitCode === 0;
    if (!passed) {
      allCommandsPassed = false;
      reasons.push(`Check 'npm ${args.join(" ")}' failed with exit code ${res.exitCode}.`);
    }
    const combined = `${res.stdout}\n${res.stderr}`.trim();
    commands.push({
      command: "npm",
      args,
      exitCode: res.exitCode,
      passed,
      durationMs,
      outputSummary: combined.slice(-500)
    });
  }

  const passed =
    changedFiles.length > 0 &&
    diffClean &&
    invalidFiles.length === 0 &&
    forbiddenFiles.length === 0 &&
    unexpectedFiles.length === 0 &&
    allCommandsPassed;

  return {
    passed,
    diffClean,
    changedFiles,
    forbiddenFiles,
    unexpectedFiles,
    invalidFiles,
    commands,
    reasons
  };
}

export async function commitChangesOnFixBranch(options: {
  repoPath: string;
  branch: string;
  message: string;
}): Promise<{ committed: boolean; commitSha: string }> {
  const activeBranch = await getGitBranch(options.repoPath);
  if (activeBranch === "main" || activeBranch === "master" || activeBranch !== options.branch) {
    throw new Error(`Refusing to commit on branch '${activeBranch}'; expected '${options.branch}'.`);
  }
  const { clean } = await isWorkspaceClean(options.repoPath);
  if (clean) {
    return { committed: false, commitSha: await getGitHeadCommit(options.repoPath) };
  }
  const addRes = await runProcess("git", ["add", "-A"], options.repoPath);
  if (addRes.exitCode !== 0) {
    throw new Error(`git add failed: ${addRes.stderr}`);
  }
  const commitRes = await runProcess("git", ["commit", "-m", options.message], options.repoPath);
  if (commitRes.exitCode !== 0) {
    throw new Error(`git commit failed: ${commitRes.stderr}`);
  }
  return { committed: true, commitSha: await getGitHeadCommit(options.repoPath) };
}

export async function pushFixBranch(repoPath: string, branch: string): Promise<void> {
  if (branch === "main" || branch === "master") {
    throw new Error(`Refusing to push protected branch '${branch}'.`);
  }
  const res = await runProcess("git", ["push", "-u", "origin", branch], repoPath, 120_000);
  if (res.exitCode !== 0) {
    throw new Error(`git push failed for branch '${branch}': ${res.stderr.trim()}`);
  }
}

export async function resetWorkspaceToBase(repoPath: string, baseCommit: string): Promise<void> {
  await runProcess("git", ["reset", "--hard", baseCommit], repoPath);
  await runProcess("git", ["clean", "-fd"], repoPath);
}
