import { runProcess } from "./workspace.js";

export interface PullRequestInfo {
  number: number;
  url: string;
  isDraft: boolean;
  headBranch: string;
  baseBranch: string;
  createdNow: boolean;
}

export interface GitHubPrClientLike {
  findExistingPr(options: { repoPath: string; headBranch: string; baseBranch: string }): Promise<PullRequestInfo | null>;
  ensureDraftPr(options: {
    repoPath: string;
    headBranch: string;
    baseBranch: string;
    title: string;
    body: string;
  }): Promise<PullRequestInfo>;
}

/**
 * Creates draft pull requests using the GitHub REST API when a token is
 * configured, otherwise falls back to the authenticated `gh` CLI. Draft PRs
 * are never merged automatically.
 */
export class GitHubPrClient implements GitHubPrClientLike {
  private readonly token?: string;
  private readonly owner?: string;
  private readonly repo?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: {
    token?: string;
    owner?: string;
    repo?: string;
    fetch?: typeof fetch;
  }) {
    this.token = options.token?.trim() || undefined;
    this.owner = options.owner;
    this.repo = options.repo;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
  }

  private headers(): Record<string, string> {
    return {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${this.token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json"
    };
  }

  private canUseRest(): boolean {
    return Boolean(this.token && this.owner && this.repo);
  }

  async findExistingPr(options: {
    repoPath: string;
    headBranch: string;
    baseBranch: string;
  }): Promise<PullRequestInfo | null> {
    if (this.canUseRest()) {
      const url = `https://api.github.com/repos/${encodeURIComponent(this.owner!)}/${encodeURIComponent(this.repo!)}/pulls?head=${encodeURIComponent(`${this.owner!}:${options.headBranch}`)}&state=open`;
      const resp = await this.fetchImpl(url, { headers: this.headers() });
      if (!resp.ok) {
        throw new Error(`GitHub PR lookup failed with HTTP ${resp.status}.`);
      }
      const list = (await resp.json()) as Array<Record<string, unknown>>;
      if (Array.isArray(list) && list.length > 0) {
        const first = list[0]!;
        return {
          number: Number(first.number),
          url: String(first.html_url),
          isDraft: Boolean(first.draft),
          headBranch: options.headBranch,
          baseBranch: options.baseBranch,
          createdNow: false
        };
      }
      return null;
    }

    const ghCheck = await runProcess(
      "gh",
      ["pr", "list", "--head", options.headBranch, "--state", "open", "--json", "number,url,isDraft"],
      options.repoPath
    );
    if (ghCheck.exitCode === 0 && ghCheck.stdout.trim()) {
      const list = JSON.parse(ghCheck.stdout) as Array<Record<string, unknown>>;
      if (Array.isArray(list) && list.length > 0) {
        const first = list[0]!;
        return {
          number: Number(first.number),
          url: String(first.url),
          isDraft: Boolean(first.isDraft),
          headBranch: options.headBranch,
          baseBranch: options.baseBranch,
          createdNow: false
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
    const existing = await this.findExistingPr(options);
    if (existing) {
      return existing;
    }

    if (this.canUseRest()) {
      const url = `https://api.github.com/repos/${encodeURIComponent(this.owner!)}/${encodeURIComponent(this.repo!)}/pulls`;
      const resp = await this.fetchImpl(url, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({
          title: options.title,
          body: options.body,
          head: options.headBranch,
          base: options.baseBranch,
          draft: true
        })
      });
      if (!resp.ok) {
        const text = await resp.text();
        throw new Error(`GitHub draft PR creation failed with HTTP ${resp.status}: ${text.slice(0, 300)}`);
      }
      const created = (await resp.json()) as Record<string, unknown>;
      return {
        number: Number(created.number),
        url: String(created.html_url),
        isDraft: Boolean(created.draft ?? true),
        headBranch: options.headBranch,
        baseBranch: options.baseBranch,
        createdNow: true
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
        options.body
      ],
      options.repoPath
    );
    if (ghCreate.exitCode !== 0) {
      throw new Error(
        `Unable to create draft PR (configure GITHUB_TOKEN or authenticate gh CLI): ${ghCreate.stderr.trim()}`
      );
    }
    const after = await this.findExistingPr(options);
    if (after) {
      return { ...after, createdNow: true };
    }
    return {
      number: 0,
      url: ghCreate.stdout.trim(),
      isDraft: true,
      headBranch: options.headBranch,
      baseBranch: options.baseBranch,
      createdNow: true
    };
  }
}
