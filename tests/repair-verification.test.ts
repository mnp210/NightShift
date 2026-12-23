import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildMorningReport,
  renderMorningReportMarkdown,
  runAnalystAgent
} from "@reponight/agents";
import {
  GitHubPrClient,
  commitChangesOnFixBranch,
  getChangedFiles,
  prepareIsolatedBranch,
  pushFixBranch
} from "@reponight/integrations";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function git(args: string[], cwd: string): string {
  const res = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
  if (res.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
  return res.stdout.trim();
}

describe("P2 Reporting bucket separation", () => {
  it("counts discovered, selected, deferred, policy-rejected, attempted, accepted, and rejected separately", () => {
    const issues = [
      {
        id: "sonar-sec",
        source: "sonarqube" as const,
        title: "Security vulnerability",
        message: "Use safe path",
        rule: "typescript:S2077",
        severity: "CRITICAL",
        type: "VULNERABILITY",
        filePath: "src/app.ts",
        line: 5
      },
      {
        id: "sonar-low-1",
        source: "sonarqube" as const,
        title: "Unused var 1",
        message: "Remove unused var",
        rule: "typescript:S1481",
        severity: "MINOR",
        type: "CODE_SMELL",
        filePath: "src/a.ts",
        line: 1
      },
      {
        id: "sonar-low-2",
        source: "sonarqube" as const,
        title: "Unused var 2",
        message: "Remove unused var",
        rule: "typescript:S1481",
        severity: "MINOR",
        type: "CODE_SMELL",
        filePath: "src/b.ts",
        line: 2
      }
    ];

    const analyst = runAnalystAgent({
      issues,
      maxFixes: 1,
      hasExistingTests: true,
      requiredChecks: ["test"]
    });

    expect(analyst.selectedCount).toBe(1);
    expect(analyst.deferredCount).toBe(1);
    expect(analyst.policyRejectedCount).toBe(1);

    // Failed coding attempt must report accepted=0 and rejected=1 (NOT low-risk count!).
    const failedReport = buildMorningReport({
      runId: "wf-test-failed",
      repositoryFullName: "owner/repo",
      startedAt: "2026-12-23T00:00:00.000Z",
      finishedAt: "2026-12-23T00:01:00.000Z",
      branchName: "reponight/night-shift/wf-test-failed",
      decisions: analyst.decisions,
      selectedTasks: analyst.selectedTasks.map((t) => ({
        id: t.taskId,
        automated: t.automated,
        reason: t.reason,
        risk: t.risk,
        decision: t.decision
      })),
      activeTask: analyst.activeTask,
      coding: {
        attempted: true,
        result: {
          ok: false,
          outcome: "no_tool_calls",
          sessionId: "sess-1",
          finalText: "Claimed done",
          exitCode: 0,
          timedOut: false,
          stdout: "{}",
          stderr: "",
          toolCalls: 0,
          toolSuccesses: 0,
          toolErrors: 0,
          toolDenials: 0
        },
        attempts: [],
        attemptsUsed: 1,
        error: "No tool calls executed"
      },
      testing: null,
      quality: null,
      prInfo: null,
      tirionAttempts: [],
      failedOperations: [],
      recoveredOperations: [],
      humanInterventions: [],
      restarts: 0
    });

    expect(failedReport.issuesDiscoveredCount).toBe(3);
    expect(failedReport.issuesSelectedCount).toBe(1);
    expect(failedReport.issuesDeferredCount).toBe(1);
    expect(failedReport.issuesSkippedByPolicyCount).toBe(1);
    expect(failedReport.changesAttempted).toBe(1);
    expect(failedReport.issuesAccepted).toBe(0);
    expect(failedReport.issuesRejected).toBe(1);
    expect(failedReport.issuesFixedCount).toBe(0);

    const md = renderMorningReportMarkdown(failedReport);
    expect(md).toContain("Issues selected (low-risk): 1");
    expect(md).toContain("Issues deferred (maxFixes / cap): 1");
    expect(md).toContain("Issues skipped by policy (high/medium risk): 1");
    expect(md).toContain("Issues accepted (verified fixes): 0");
    expect(md).toContain("Issues rejected (failed/blocked attempts): 1");
  });
});

describe("P3/P4 Git branch isolation, staged diff detection, and mocked draft PR", () => {
  it("refuses main/master and non-reponight branches, detects staged changes, and creates a draft PR", async () => {
    const repo = mkdtempSync(path.join(tmpdir(), "reponight-git-flow-"));
    tempDirs.push(repo);
    git(["init", "-b", "main"], repo);
    git(["config", "user.email", "test@example.com"], repo);
    git(["config", "user.name", "Test User"], repo);
    mkdirSync(path.join(repo, "src"), { recursive: true });
    writeFileSync(path.join(repo, "src", "index.ts"), "export const x = 1;\n", "utf8");
    git(["add", "-A"], repo);
    git(["commit", "-m", "init"], repo);

    await expect(
      prepareIsolatedBranch({ repoPath: repo, branchName: "main" })
    ).rejects.toThrow(/default branch/);
    await expect(
      prepareIsolatedBranch({ repoPath: repo, branchName: "feature/unsafe" })
    ).rejects.toThrow(/reponight\//);
    await expect(pushFixBranch(repo, "main")).rejects.toThrow(/protected branch/);

    const prepared = await prepareIsolatedBranch({
      repoPath: repo,
      branchName: "reponight/test-branch",
      baseBranch: "main"
    });
    expect(prepared.branch).toBe("reponight/test-branch");

    writeFileSync(path.join(repo, "src", "index.ts"), "export const x = 2;\n", "utf8");
    git(["add", "src/index.ts"], repo);
    const changed = await getChangedFiles(repo, prepared.baseCommit);
    expect(changed).toEqual(["src/index.ts"]);

    const committed = await commitChangesOnFixBranch({
      repoPath: repo,
      branch: "reponight/test-branch",
      message: "fix: update x"
    });
    expect(committed.committed).toBe(true);
    expect(git(["rev-parse", "--abbrev-ref", "HEAD"], repo)).toBe("reponight/test-branch");

    let postedBody: Record<string, unknown> | undefined;
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (init?.method === "POST" && url.endsWith("/pulls")) {
        postedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({ number: 77, html_url: "https://github.com/o/r/pull/77", draft: true }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } });
    };

    const client = new GitHubPrClient({ token: "ghp_mock", owner: "o", repo: "r", fetch: mockFetch });
    const pr = await client.ensureDraftPr({
      repoPath: repo,
      headBranch: "reponight/test-branch",
      baseBranch: "main",
      title: "fix: update x",
      body: "Automated fix"
    });
    expect(pr.isDraft).toBe(true);
    expect(pr.number).toBe(77);
    expect(pr.createdNow).toBe(true);
    expect(postedBody).toMatchObject({
      draft: true,
      base: "main",
      head: "reponight/test-branch"
    });
  });

  it("preserves UTF-16 code-unit order with explicit ordinal comparator vs localeCompare", () => {
    const paths = ["src/a.ts", "packages/B.ts", "packages/a.ts", "README.md", "apps/web/App.tsx"];
    const defaultSorted = [...paths].sort();
    const ordinalSorted = [...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const localeSorted = [...paths].sort((a, b) => a.localeCompare(b, "en-US"));

    // Explicit ordinal comparator matches default Array.prototype.sort() identically across locales.
    expect(ordinalSorted).toEqual(defaultSorted);
    // localeCompare("en-US") reorders uppercase/lowercase segments differently from UTF-16 code-unit order.
    expect(localeSorted).not.toEqual(defaultSorted);
  });
});
