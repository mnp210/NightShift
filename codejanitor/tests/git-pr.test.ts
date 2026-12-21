import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  GitHubPrClient,
  createOrSwitchFixBranch,
  ensureSafeBranchStart,
  getGitBranch,
  runLocalVerificationChecks,
  runProcess,
} from "../src/integrations/github/index.js";

async function createTempGitRepo(testScript = "node -e \"process.exit(0)\""): Promise<string> {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "cj-git-"));
  await runProcess("git", ["init", "-b", "main"], repoDir);
  await runProcess("git", ["config", "user.email", "test@example.com"], repoDir);
  await runProcess("git", ["config", "user.name", "CodeJanitor Test"], repoDir);

  fs.mkdirSync(path.join(repoDir, "src"), { recursive: true });
  fs.writeFileSync(
    path.join(repoDir, "package.json"),
    JSON.stringify({
      name: "demo-target",
      version: "1.0.0",
      scripts: { test: testScript },
    }),
  );
  fs.writeFileSync(path.join(repoDir, "src", "app.ts"), "export const x = 1;\n");

  await runProcess("git", ["add", "-A"], repoDir);
  await runProcess("git", ["commit", "-m", "initial commit"], repoDir);
  return repoDir;
}

test("Git workspace creates deterministic fix branch and rejects failing tests or unexpected files", async () => {
  const repoDir = await createTempGitRepo("node -e \"process.exit(1)\"");
  try {
    const startState = await ensureSafeBranchStart(repoDir);
    assert.equal(startState.branch, "main");

    const { branch, baseCommit } = await createOrSwitchFixBranch(repoDir, "AY:123", "main");
    assert.equal(branch, "codejanitor/fix/AY-123");
    assert.equal(await getGitBranch(repoDir), "codejanitor/fix/AY-123");

    // Edit expected file AND an unexpected file
    fs.writeFileSync(path.join(repoDir, "src", "app.ts"), "export const x = 2;\n");
    fs.writeFileSync(path.join(repoDir, "src", "extra.ts"), "export const y = 3;\n");

    const summary = await runLocalVerificationChecks({
      repoPath: repoDir,
      expectedFiles: ["src/app.ts"],
      requiredChecks: ["test"],
      baseCommit,
    });

    assert.equal(summary.passed, false);
    assert.deepEqual(summary.unexpectedFiles, ["src/extra.ts"]);
    assert.equal(summary.commands[0].passed, false);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});

test("GitHub PR client reuses existing PR to prevent duplicates on restart", async () => {
  let postCalled = 0;
  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (method === "GET" && url.includes("/pulls?head=")) {
      return new Response(
        JSON.stringify([
          {
            number: 99,
            html_url: "https://github.com/org/repo/pull/99",
            draft: true,
          },
        ]),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (method === "POST") {
      postCalled++;
    }
    return new Response("{}", { status: 500 });
  };

  const client = new GitHubPrClient({
    token: "ghp_mock",
    owner: "org",
    repo: "repo",
    fetch: mockFetch,
  });

  const pr = await client.ensureDraftPr({
    repoPath: process.cwd(),
    headBranch: "codejanitor/fix/AY-99",
    baseBranch: "main",
    title: "fix: AY-99",
    body: "test",
  });

  assert.equal(pr.number, 99);
  assert.equal(pr.createdNow, false);
  assert.equal(postCalled, 0);
});
