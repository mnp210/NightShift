import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type {
  LocalCheckCommandResult,
  LocalCheckSummary,
  PullRequestInfo,
} from "../../types/index.js";
import { validateChangedFilesAllowlist } from "../../policy/index.js";

export type CommandOutput = {
  exitCode: number | null;
  stdout: string;
  stderr: string;
};

export async function runProcess(
  command: string,
  args: readonly string[],
  cwd: string,
  timeoutMs = 120_000,
): Promise<CommandOutput> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;

    const isWinCmd =
      process.platform === "win32" &&
      (command === "npm" || /\.(cmd|bat)$/i.test(command));

    const spawnCommand = isWinCmd
      ? (process.env.ComSpec || "cmd.exe")
      : command;
    const spawnArgs = isWinCmd
      ? ["/d", "/s", "/c", command === "npm" ? "npm.cmd" : command, ...args]
      : [...args];

    const child = spawn(spawnCommand, spawnArgs, {
      cwd,
      shell: false,
      windowsHide: true,
    });

    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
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
      resolve({
        exitCode: null,
        stdout,
        stderr: `${stderr}\n${err.message}`.trim(),
      });
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        exitCode: code,
        stdout,
        stderr,
      });
    });
  });
}

export function sanitizeIssueKeyForBranch(issueKey: string): string {
  const safe = issueKey.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return `codejanitor/fix/${safe || "issue"}`;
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

export async function isWorkspaceClean(repoPath: string): Promise<{
  clean: boolean;
  porcelain: string;
}> {
  const res = await runProcess("git", ["status", "--porcelain"], repoPath);
  if (res.exitCode !== 0) {
    throw new Error(`git status failed in '${repoPath}': ${res.stderr}`);
  }
  const trimmed = res.stdout.trim();
  return {
    clean: trimmed.length === 0,
    porcelain: trimmed,
  };
}

export async function ensureSafeBranchStart(
  repoPath: string,
  options: {
    resumingBranch?: string | null;
    refuseMainStart?: boolean;
  } = {},
): Promise<{ branch: string; headCommit: string }> {
  const branch = await getGitBranch(repoPath);
  const headCommit = await getGitHeadCommit(repoPath);
  const { clean, porcelain } = await isWorkspaceClean(repoPath);

  if (options.resumingBranch && branch === options.resumingBranch) {
    return { branch, headCommit };
  }

  if (!clean) {
    throw new Error(
      `Refusing to run on dirty working tree (${porcelain.split(/\r?\n/).length} modified entries).`,
    );
  }

  if (options.refuseMainStart && (branch === "main" || branch === "master")) {
    throw new Error(`Refusing to start on protected branch '${branch}'.`);
  }

  return { branch, headCommit };
}

export async function createOrSwitchFixBranch(
  repoPath: string,
  issueKey: string,
  baseBranch = "main",
): Promise<{ branch: string; baseCommit: string }> {
  const targetBranch = sanitizeIssueKeyForBranch(issueKey);
  if (targetBranch === "main" || targetBranch === "master") {
    throw new Error("Target fix branch cannot be main or master.");
  }

  const currentBranch = await getGitBranch(repoPath);
  if (currentBranch === targetBranch) {
    const head = await getGitHeadCommit(repoPath);
    return { branch: targetBranch, baseCommit: head };
  }

  const exists = await runProcess(
    "git",
    ["show-ref", "--verify", "--quiet", `refs/heads/${targetBranch}`],
    repoPath,
  );

  if (exists.exitCode === 0) {
    const checkout = await runProcess("git", ["checkout", targetBranch], repoPath);
    if (checkout.exitCode !== 0) {
      throw new Error(`Failed to switch to branch '${targetBranch}': ${checkout.stderr}`);
    }
  } else {
    const baseRef = await runProcess(
      "git",
      ["show-ref", "--verify", "--quiet", `refs/heads/${baseBranch}`],
      repoPath,
    );
    const createArgs =
      baseRef.exitCode === 0
        ? ["checkout", "-b", targetBranch, baseBranch]
        : ["checkout", "-b", targetBranch];
    const created = await runProcess("git", createArgs, repoPath);
    if (created.exitCode !== 0) {
      throw new Error(`Failed to create branch '${targetBranch}': ${created.stderr}`);
    }
  }

  const baseCommit = await getGitHeadCommit(repoPath);
  return { branch: targetBranch, baseCommit };
}

export async function getChangedFiles(
  repoPath: string,
  baseCommit?: string | null,
): Promise<string[]> {
  const files = new Set<string>();

  const unstaged = await runProcess("git", ["diff", "--name-only"], repoPath);
  for (const line of unstaged.stdout.split(/\r?\n/)) {
    if (line.trim()) files.add(line.trim());
  }

  const untracked = await runProcess(
    "git",
    ["ls-files", "--others", "--exclude-standard"],
    repoPath,
  );
  for (const line of untracked.stdout.split(/\r?\n/)) {
    if (line.trim()) files.add(line.trim());
  }

  if (baseCommit) {
    const committed = await runProcess(
      "git",
      ["diff", "--name-only", `${baseCommit}..HEAD`],
      repoPath,
    );
    for (const line of committed.stdout.split(/\r?\n/)) {
      if (line.trim()) files.add(line.trim());
    }
  }

  return Array.from(files).sort();
}

export async function runGitDiffCheck(repoPath: string): Promise<boolean> {
  const res = await runProcess("git", ["diff", "--check"], repoPath);
  return res.exitCode === 0;
}

export function detectRepoCheckScripts(repoPath: string): string[] {
  const pkgPath = path.join(repoPath, "package.json");
  if (!fs.existsSync(pkgPath)) {
    return [];
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
      scripts?: Record<string, string>;
    };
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

export async function runLocalVerificationChecks(options: {
  repoPath: string;
  expectedFiles: readonly string[];
  requiredChecks?: readonly string[];
  baseCommit?: string | null;
}): Promise<LocalCheckSummary> {
  const reasons: string[] = [];
  const changedFiles = await getChangedFiles(options.repoPath, options.baseCommit);
  const diffClean = await runGitDiffCheck(options.repoPath);
  const allowlistCheck = validateChangedFilesAllowlist(changedFiles, options.expectedFiles);

  if (changedFiles.length === 0) {
    reasons.push("No modified or added files found.");
  }
  if (!diffClean) {
    reasons.push("git diff --check reported whitespace or conflict marker issues.");
  }
  if (allowlistCheck.forbiddenFiles.length > 0) {
    reasons.push(`Forbidden files touched: ${allowlistCheck.forbiddenFiles.join(", ")}`);
  }
  if (allowlistCheck.unexpectedFiles.length > 0) {
    reasons.push(`Unexpected files touched: ${allowlistCheck.unexpectedFiles.join(", ")}`);
  }

  const scriptsToRun =
    options.requiredChecks && options.requiredChecks.length > 0
      ? options.requiredChecks
      : detectRepoCheckScripts(options.repoPath);

  const commands: LocalCheckCommandResult[] = [];
  let allCommandsPassed = true;

  for (const scriptName of scriptsToRun) {
    const args = scriptName === "test" ? ["test"] : ["run", scriptName];
    const res = await runProcess("npm", args, options.repoPath, 300_000);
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
      outputSummary: combined.slice(-500),
    });
  }

  const passed =
    changedFiles.length > 0 &&
    diffClean &&
    allowlistCheck.allowed &&
    allCommandsPassed;

  return {
    passed,
    diffClean,
    changedFiles,
    forbiddenFiles: allowlistCheck.forbiddenFiles,
    unexpectedFiles: allowlistCheck.unexpectedFiles,
    commands,
    reasons,
  };
}

export async function commitChangesOnFixBranch(options: {
  repoPath: string;
  issueKey: string;
  branch: string;
}): Promise<{ committed: boolean; commitSha: string }> {
  const activeBranch = await getGitBranch(options.repoPath);
  if (activeBranch === "main" || activeBranch === "master" || activeBranch !== options.branch) {
    throw new Error(
      `Refusing to commit on branch '${activeBranch}'; expected '${options.branch}'.`,
    );
  }

  const { clean } = await isWorkspaceClean(options.repoPath);
  if (clean) {
    return {
      committed: false,
      commitSha: await getGitHeadCommit(options.repoPath),
    };
  }

  const addRes = await runProcess("git", ["add", "-A"], options.repoPath);
  if (addRes.exitCode !== 0) {
    throw new Error(`git add failed: ${addRes.stderr}`);
  }

  const commitRes = await runProcess(
    "git",
    ["commit", "-m", `fix(sonar): resolve ${options.issueKey} [codejanitor]`],
    options.repoPath,
  );
  if (commitRes.exitCode !== 0) {
    throw new Error(`git commit failed: ${commitRes.stderr}`);
  }

  return {
    committed: true,
    commitSha: await getGitHeadCommit(options.repoPath),
  };
}

export async function pushFixBranch(repoPath: string, branch: string): Promise<void> {
  if (branch === "main" || branch === "master") {
    throw new Error(`Refusing to push protected branch '${branch}'.`);
  }
  const res = await runProcess("git", ["push", "-u", "origin", branch], repoPath);
  if (res.exitCode !== 0) {
    throw new Error(`git push failed for branch '${branch}': ${res.stderr}`);
  }
}

export function parseGitHubSlugFromRemote(remoteUrl: string): {
  owner: string;
  repo: string;
} | null {
  const httpsMatch = remoteUrl.match(/github\.com[:/]([^/]+)\/([^/.]+)(?:\.git)?$/i);
  if (!httpsMatch) {
    return null;
  }
  return {
    owner: httpsMatch[1],
    repo: httpsMatch[2],
  };
}

export async function resolveGitHubRepo(
  repoPath: string,
  explicitOwner?: string,
  explicitRepo?: string,
): Promise<{ owner: string; repo: string } | null> {
  if (explicitOwner && explicitRepo) {
    return { owner: explicitOwner, repo: explicitRepo };
  }
  const res = await runProcess("git", ["remote", "get-url", "origin"], repoPath);
  if (res.exitCode !== 0) {
    return null;
  }
  return parseGitHubSlugFromRemote(res.stdout.trim());
}

export class GitHubPrClient {
  private readonly token?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly owner?: string;
  private readonly repo?: string;

  constructor(options: {
    token?: string;
    owner?: string;
    repo?: string;
    fetch?: typeof fetch;
  }) {
    this.token = options.token;
    this.owner = options.owner;
    this.repo = options.repo;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
  }

  private headers(): Record<string, string> {
    return {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${this.token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
    };
  }

  async findExistingPr(options: {
    repoPath: string;
    headBranch: string;
    baseBranch: string;
  }): Promise<PullRequestInfo | null> {
    if (this.token && this.owner && this.repo) {
      const url = `https://api.github.com/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}/pulls?head=${encodeURIComponent(`${this.owner}:${options.headBranch}`)}&state=open`;
      const resp = await this.fetchImpl(url, { headers: this.headers() });
      if (!resp.ok) {
        throw new Error(`GitHub PR lookup failed with HTTP ${resp.status}.`);
      }
      const list = (await resp.json()) as Array<Record<string, unknown>>;
      if (Array.isArray(list) && list.length > 0) {
        const first = list[0];
        return {
          number: Number(first.number),
          url: String(first.html_url),
          isDraft: Boolean(first.draft),
          headBranch: options.headBranch,
          baseBranch: options.baseBranch,
          createdNow: false,
        };
      }
      return null;
    }

    const ghCheck = await runProcess(
      "gh",
      ["pr", "list", "--head", options.headBranch, "--state", "open", "--json", "number,url,isDraft"],
      options.repoPath,
    );
    if (ghCheck.exitCode === 0 && ghCheck.stdout.trim()) {
      const list = JSON.parse(ghCheck.stdout) as Array<Record<string, unknown>>;
      if (Array.isArray(list) && list.length > 0) {
        const first = list[0];
        return {
          number: Number(first.number),
          url: String(first.url),
          isDraft: Boolean(first.isDraft),
          headBranch: options.headBranch,
          baseBranch: options.baseBranch,
          createdNow: false,
        };
      }
    }
    return null;
  }

  async ensureDraftPr(options: {
    repoPath: string;
    headBranch: string;
    baseBranch: string;
    title: string;
    body: string;
  }): Promise<PullRequestInfo> {
    const existing = await this.findExistingPr({
      repoPath: options.repoPath,
      headBranch: options.headBranch,
      baseBranch: options.baseBranch,
    });
    if (existing) {
      return existing;
    }

    if (this.token && this.owner && this.repo) {
      const url = `https://api.github.com/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}/pulls`;
      const resp = await this.fetchImpl(url, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({
          title: options.title,
          body: options.body,
          head: options.headBranch,
          base: options.baseBranch,
          draft: true,
        }),
      });
      if (!resp.ok) {
        throw new Error(`GitHub draft PR creation failed with HTTP ${resp.status}.`);
      }
      const created = (await resp.json()) as Record<string, unknown>;
      return {
        number: Number(created.number),
        url: String(created.html_url),
        isDraft: Boolean(created.draft ?? true),
        headBranch: options.headBranch,
        baseBranch: options.baseBranch,
        createdNow: true,
      };
    }

    const ghCreate = await runProcess(
      "gh",
      [
        "pr",
        "create",
        "--draft",
        "--base",
        options.baseBranch,
        "--head",
        options.headBranch,
        "--title",
        options.title,
        "--body",
        options.body,
      ],
      options.repoPath,
    );
    if (ghCreate.exitCode !== 0) {
      throw new Error(
        `Unable to create draft PR (configure GITHUB_TOKEN or authenticate gh CLI): ${ghCreate.stderr}`,
      );
    }

    const after = await this.findExistingPr({
      repoPath: options.repoPath,
      headBranch: options.headBranch,
      baseBranch: options.baseBranch,
    });
    if (after) {
      return { ...after, createdNow: true };
    }
    return {
      number: 0,
      url: ghCreate.stdout.trim(),
      isDraft: true,
      headBranch: options.headBranch,
      baseBranch: options.baseBranch,
      createdNow: true,
    };
  }

  async markReadyForReview(options: {
    repoPath: string;
    pr: PullRequestInfo;
  }): Promise<PullRequestInfo> {
    if (!options.pr.isDraft) {
      return options.pr;
    }

    if (this.token && this.owner && this.repo) {
      // GitHub GraphQL mutation markPullRequestReadyForReview needs the PR node_id
      const prResp = await this.fetchImpl(
        `https://api.github.com/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}/pulls/${options.pr.number}`,
        { headers: this.headers() },
      );
      if (!prResp.ok) {
        throw new Error(`Failed to fetch PR #${options.pr.number} node_id: HTTP ${prResp.status}`);
      }
      const prJson = (await prResp.json()) as { node_id?: string };
      if (!prJson.node_id) {
        throw new Error(`Missing node_id on PR #${options.pr.number}.`);
      }

      const gqlResp = await this.fetchImpl("https://api.github.com/graphql", {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({
          query:
            "mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { isDraft } } }",
          variables: { id: prJson.node_id },
        }),
      });
      if (!gqlResp.ok) {
        throw new Error(`GitHub markPullRequestReadyForReview failed: HTTP ${gqlResp.status}`);
      }
      return {
        ...options.pr,
        isDraft: false,
      };
    }

    const ghReady = await runProcess(
      "gh",
      ["pr", "ready", String(options.pr.number)],
      options.repoPath,
    );
    if (ghReady.exitCode !== 0) {
      throw new Error(`gh pr ready failed: ${ghReady.stderr}`);
    }
    return {
      ...options.pr,
      isDraft: false,
    };
  }
}
