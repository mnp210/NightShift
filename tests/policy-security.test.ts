import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  evaluateIssuePolicy,
  isCompanionTestFile,
  isForbiddenFile,
  runAnalystAgent,
  runTestingAgent,
  validateAuthorizedRepoPath,
  validateChangedFilesAllowlist,
  validateRepoRelativePath
} from "@reponight/agents";
import { TirionWorker } from "@reponight/integrations";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function writeRepoFile(root: string, relative: string, content = "export const value = 1;\n"): void {
  const absolute = path.join(root, ...relative.split("/"));
  mkdirSync(path.dirname(absolute), { recursive: true });
  writeFileSync(absolute, content, "utf8");
}

function createRepo(): { base: string; repo: string } {
  const base = mkdtempSync(path.join(tmpdir(), "reponight-path-"));
  tempDirs.push(base);
  const repo = path.join(base, "repo");
  mkdirSync(repo, { recursive: true });
  writeRepoFile(repo, "src/app.ts");
  writeRepoFile(repo, "src/nested/file.ts");
  writeRepoFile(repo, "packages/a/src/service.ts");
  writeRepoFile(repo, "packages/a/src/service.test.ts", "// companion\n");
  writeRepoFile(repo, "packages/a/src/service.spec.tsx", "// companion\n");
  writeRepoFile(repo, "packages/a/src/__tests__/service.test.ts", "// companion\n");
  writeRepoFile(repo, "packages/a/src/other.test.ts", "// unrelated\n");
  writeRepoFile(repo, "packages/a/src/extra.ts");
  writeRepoFile(repo, "packages/b/src/service.test.ts", "// another package\n");
  writeRepoFile(repo, "apps/web/src/components/ControlCenterSection.tsx", "export const ControlCenter = 1;\n");
  writeRepoFile(repo, "codejanitor/src/integrations/github/index.ts");
  return { base, repo };
}

function git(args: string[], cwd: string): void {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  }
}

describe("repository path authorization", () => {
  it("allows normal relative paths and Windows separators", () => {
    const { repo } = createRepo();

    const normal = validateAuthorizedRepoPath({ repoRoot: repo, filePath: "src/app.ts" });
    expect(normal.valid).toBe(true);
    expect(normal.normalized).toBe("src/app.ts");
    expect(normal.canonicalPath).toBeTruthy();

    const windows = validateAuthorizedRepoPath({ repoRoot: repo, filePath: "src\\nested\\file.ts" });
    expect(windows.valid).toBe(true);
    expect(windows.normalized).toBe("src/nested/file.ts");

    const dotted = validateAuthorizedRepoPath({ repoRoot: repo, filePath: "./src/app.ts" });
    expect(dotted.valid).toBe(true);
    expect(dotted.normalized).toBe("src/app.ts");
  });

  it("rejects absolute and drive paths", () => {
    for (const filePath of [
      "/etc/passwd",
      "C:\\Windows\\System32\\drivers\\etc\\hosts",
      "D:/NightShift/package.json",
      "\\\\server\\share\\file.ts"
    ]) {
      const result = validateRepoRelativePath(filePath);
      expect(result.valid, filePath).toBe(false);
      expect(result.reason).toMatch(/absolute/i);
    }
  });

  it("rejects parent and nested traversal", () => {
    for (const filePath of ["../outside.ts", "src/../app.ts", "src/a/../../outside.ts"]) {
      const result = validateRepoRelativePath(filePath);
      expect(result.valid, filePath).toBe(false);
      expect(result.reason).toMatch(/traversal/i);
    }
  });

  it("rejects paths outside the repository root", () => {
    const { base, repo } = createRepo();
    const outsideFile = path.join(base, "outside.ts");
    writeFileSync(outsideFile, "export const outside = 1;\n", "utf8");
    const result = validateAuthorizedRepoPath({ repoRoot: repo, filePath: "../outside.ts" });
    expect(result.valid).toBe(false);
    expect(result.reason).toMatch(/traversal/i);
  });

  it("rejects symlink escapes", () => {
    const { base, repo } = createRepo();
    const outsideDir = path.join(base, "outside-dir");
    mkdirSync(outsideDir, { recursive: true });
    writeFileSync(path.join(outsideDir, "secret.ts"), "export const secret = 1;\n", "utf8");
    const linkDir = path.join(repo, "linked");
    symlinkSync(outsideDir, linkDir, process.platform === "win32" ? "junction" : "dir");

    const result = validateAuthorizedRepoPath({ repoRoot: repo, filePath: "linked/secret.ts" });
    expect(result.valid).toBe(false);
    expect(result.reason).toMatch(/symlink|escape|outside/i);
  });

  it("rejects nonexistent files and unexpected file types", () => {
    const { repo } = createRepo();
    writeRepoFile(repo, "src/tool.exe", "binary\n");
    writeRepoFile(repo, "src/notes.txt", "notes\n");

    expect(validateAuthorizedRepoPath({ repoRoot: repo, filePath: "src/missing.ts" }).reason).toMatch(/does not exist/i);
    expect(validateAuthorizedRepoPath({ repoRoot: repo, filePath: "src/tool.exe" }).reason).toMatch(/not an authorized source type/i);
    expect(validateAuthorizedRepoPath({ repoRoot: repo, filePath: "src/notes.txt" }).reason).toMatch(/not an authorized source type/i);
    expect(validateAuthorizedRepoPath({ repoRoot: repo, filePath: "src" }).valid).toBe(false);
  });

  it("blocks codejanitor reference files", () => {
    expect(isForbiddenFile("codejanitor/src/integrations/github/index.ts")).toBe(true);
    expect(isForbiddenFile("src/codejanitor/other.ts")).toBe(true);
    expect(isForbiddenFile("src/app.ts")).toBe(false);
  });
});

describe("exact companion-file authorization", () => {
  it("authorizes deterministic same-directory and adjacent __tests__ companions", () => {
    const { repo } = createRepo();
    const expected = "packages/a/src/service.ts";
    for (const companion of [
      "packages/a/src/service.test.ts",
      "packages/a/src/service.spec.tsx",
      "packages/a/src/__tests__/service.test.ts"
    ]) {
      expect(isCompanionTestFile(companion, [expected])).toBe(true);
      const result = validateChangedFilesAllowlist([expected, companion], [expected], { repoRoot: repo });
      expect(result.allowed, companion).toBe(true);
    }
  });

  it("rejects unrelated tests and tests in another package", () => {
    const { repo } = createRepo();
    const expected = "packages/a/src/service.ts";

    expect(isCompanionTestFile("packages/a/src/other.test.ts", [expected])).toBe(false);
    expect(isCompanionTestFile("packages/b/src/service.test.ts", [expected])).toBe(false);

    const unrelated = validateChangedFilesAllowlist(
      [expected, "packages/a/src/other.test.ts"],
      [expected],
      { repoRoot: repo }
    );
    expect(unrelated.allowed).toBe(false);
    expect(unrelated.unexpectedFiles).toContain("packages/a/src/other.test.ts");

    const otherPackage = validateChangedFilesAllowlist(
      [expected, "packages/b/src/service.test.ts"],
      [expected],
      { repoRoot: repo }
    );
    expect(otherPackage.allowed).toBe(false);
    expect(otherPackage.unexpectedFiles).toContain("packages/b/src/service.test.ts");
  });

  it("rejects traversal paths and unexpected additional files", () => {
    const { repo } = createRepo();
    const expected = "packages/a/src/service.ts";

    const traversal = validateChangedFilesAllowlist(
      [expected, "packages/a/src/../../service.test.ts"],
      [expected],
      { repoRoot: repo }
    );
    expect(traversal.allowed).toBe(false);
    expect(traversal.invalidFiles).toContain("packages/a/src/../../service.test.ts");

    const extra = validateChangedFilesAllowlist(
      [expected, "packages/a/src/extra.ts"],
      [expected],
      { repoRoot: repo }
    );
    expect(extra.allowed).toBe(false);
    expect(extra.unexpectedFiles).toContain("packages/a/src/extra.ts");
  });

  it("rejects arbitrary test files merely matching a test name pattern", () => {
    expect(isCompanionTestFile("anywhere/service.test.ts", ["packages/a/src/service.ts"])).toBe(false);
    expect(isCompanionTestFile("tests/service.test.ts", ["packages/a/src/service.ts"])).toBe(false);
  });
});

describe("policy integration", () => {
  it("classifies MAJOR S6853 production finding as medium risk (requires human review)", () => {
    const { repo } = createRepo();
    const issue = {
      id: "sonar-AaKZloCg48RJgdbJtexu",
      source: "sonarqube" as const,
      title: "A form label must be associated with a control.",
      message: "A form label must be associated with a control.",
      rule: "typescript:S6853",
      severity: "MAJOR",
      type: "CODE_SMELL",
      filePath: "apps/web/src/components/ControlCenterSection.tsx",
      line: 107
    };
    const decision = evaluateIssuePolicy(issue, {
      hasExistingTests: true,
      requiredChecks: ["test", "typecheck", "lint", "build"],
      repeatedRuleCount: 6,
      repoPath: repo
    });
    expect(decision.decision).toBe("HUMAN_REVIEW");
    expect(decision.risk).toBe("medium");
    expect(decision.automated).toBe(false);
    expect(decision.expectedFiles).toEqual(["apps/web/src/components/ControlCenterSection.tsx"]);
  });

  it("enforces severity and security overrides that cannot be bypassed by benign rules", () => {
    const { repo } = createRepo();
    const ctx = {
      hasExistingTests: true,
      requiredChecks: ["test", "typecheck", "lint", "build"],
      repoPath: repo
    };

    const criticalBenign = evaluateIssuePolicy(
      {
        id: "sonar-crit-benign",
        source: "sonarqube",
        title: "Sort comparator",
        message: "Provide a compare function.",
        rule: "typescript:S2871",
        severity: "CRITICAL",
        type: "BUG",
        filePath: "src/app.ts",
        line: 1
      },
      ctx
    );
    expect(criticalBenign.risk).toBe("high");
    expect(criticalBenign.decision).toBe("SKIP");
    expect(criticalBenign.automated).toBe(false);
    expect(criticalBenign.reason).toMatch(/CRITICAL/);

    const blockerBenign = evaluateIssuePolicy(
      {
        id: "sonar-blocker-benign",
        source: "sonarqube",
        title: "Unused local variable",
        message: "Remove unused variable.",
        rule: "typescript:S1481",
        severity: "BLOCKER",
        type: "CODE_SMELL",
        filePath: "src/app.ts",
        line: 1
      },
      ctx
    );
    expect(blockerBenign.risk).toBe("high");
    expect(blockerBenign.decision).toBe("SKIP");
    expect(blockerBenign.automated).toBe(false);

    const minorVuln = evaluateIssuePolicy(
      {
        id: "sonar-minor-vuln",
        source: "sonarqube",
        title: "Log Injection via unsanitized user input",
        message: "Sanitize value before logging.",
        rule: "tssecurity:S5145",
        severity: "MINOR",
        type: "VULNERABILITY",
        filePath: "src/app.ts",
        line: 1
      },
      ctx
    );
    expect(minorVuln.risk).toBe("high");
    expect(minorVuln.decision).toBe("SKIP");
    expect(minorVuln.automated).toBe(false);

    const minorSecurityRuleWithoutType = evaluateIssuePolicy(
      {
        id: "sonar-sec-rule-only",
        source: "sonarqube",
        title: "Unpinned reference",
        message: "Pin full SHA.",
        rule: "githubactions:S7637",
        severity: "MINOR",
        type: "CODE_SMELL",
        filePath: "src/app.ts",
        line: 1
      },
      ctx
    );
    expect(minorSecurityRuleWithoutType.risk).toBe("high");
    expect(minorSecurityRuleWithoutType.decision).toBe("SKIP");
    expect(minorSecurityRuleWithoutType.automated).toBe(false);

    const minorCrypto = evaluateIssuePolicy(
      {
        id: "sonar-minor-crypto",
        source: "sonarqube",
        title: "Cleanup helper",
        message: "Tidy hmac verification helper.",
        rule: "typescript:S1481",
        severity: "MINOR",
        type: "CODE_SMELL",
        filePath: "src/app.ts",
        line: 1
      },
      ctx
    );
    expect(minorCrypto.risk).toBe("high");
    expect(minorCrypto.decision).toBe("SKIP");
    expect(minorCrypto.automated).toBe(false);

    const majorBenign = evaluateIssuePolicy(
      {
        id: "sonar-major-benign",
        source: "sonarqube",
        title: "Unused local variable",
        message: "Remove unused variable.",
        rule: "typescript:S1481",
        severity: "MAJOR",
        type: "CODE_SMELL",
        filePath: "src/app.ts",
        line: 1
      },
      ctx
    );
    expect(majorBenign.risk).toBe("medium");
    expect(majorBenign.decision).toBe("HUMAN_REVIEW");
    expect(majorBenign.automated).toBe(false);

    const minorIsolated = evaluateIssuePolicy(
      {
        id: "sonar-minor-isolated",
        source: "sonarqube",
        title: "Unused local variable",
        message: "Remove unused variable.",
        rule: "typescript:S1481",
        severity: "MINOR",
        type: "CODE_SMELL",
        filePath: "src/app.ts",
        line: 1
      },
      ctx
    );
    expect(minorIsolated.risk).toBe("low");
    expect(minorIsolated.decision).toBe("AUTO_FIX");
    expect(minorIsolated.automated).toBe(true);
  });

  it("never auto-selects codejanitor, CRITICAL, or MAJOR findings in analyst", () => {
    const { repo } = createRepo();
    const codejanitor = {
      id: "sonar-AaKZloC748RJgdbJtex1",
      source: "sonarqube" as const,
      title: 'Provide a compare function that depends on "String.localeCompare".',
      message: 'Provide a compare function that depends on "String.localeCompare".',
      rule: "typescript:S2871",
      severity: "CRITICAL",
      type: "BUG",
      filePath: "codejanitor/src/integrations/github/index.ts",
      line: 226
    };
    const decision = evaluateIssuePolicy(codejanitor, {
      hasExistingTests: true,
      requiredChecks: ["test"],
      repoPath: repo
    });
    expect(decision.decision).toBe("SKIP");
    expect(decision.risk).toBe("high");
    expect(decision.automated).toBe(false);

    const majorUi = {
      id: "sonar-AaKZloCg48RJgdbJtexu",
      source: "sonarqube" as const,
      title: "A form label must be associated with a control.",
      message: "A form label must be associated with a control.",
      rule: "typescript:S6853",
      severity: "MAJOR",
      type: "CODE_SMELL",
      filePath: "apps/web/src/components/ControlCenterSection.tsx",
      line: 107
    };
    const minorUi = {
      id: "sonar-minor-s1481",
      source: "sonarqube" as const,
      title: "Remove unused local variable.",
      message: "Remove this useless assignment to variable 'tmp'.",
      rule: "typescript:S1481",
      severity: "MINOR",
      type: "CODE_SMELL",
      filePath: "apps/web/src/components/ControlCenterSection.tsx",
      line: 120
    };
    const analystNoMinor = runAnalystAgent({
      issues: [codejanitor, majorUi],
      maxFixes: 1,
      hasExistingTests: true,
      requiredChecks: ["test"],
      repoPath: repo
    });
    expect(analystNoMinor.activeTask).toBeNull();
    expect(analystNoMinor.selectedCount).toBe(0);

    const analystWithMinor = runAnalystAgent({
      issues: [codejanitor, majorUi, minorUi],
      maxFixes: 1,
      hasExistingTests: true,
      requiredChecks: ["test"],
      repoPath: repo
    });
    expect(analystWithMinor.activeTask?.taskId).toBe(minorUi.id);
  });

  it("rejects traversal or unsafe paths even if the description names a safe file", () => {
    const { repo } = createRepo();
    const issue = {
      id: "sonar-evil",
      source: "sonarqube" as const,
      title: "Low risk issue",
      message: "Only edit src/app.ts",
      rule: "typescript:S1481",
      severity: "MINOR",
      type: "CODE_SMELL",
      filePath: "../outside.ts",
      line: 1
    };
    const decision = evaluateIssuePolicy(issue, {
      hasExistingTests: true,
      requiredChecks: ["test"],
      repoPath: repo
    });
    expect(decision.decision).toBe("SKIP");
    expect(decision.automated).toBe(false);
    expect(decision.expectedFiles).toEqual([]);
  });

  it("requires existing authorized files before Tirion runs", async () => {
    const { repo } = createRepo();
    const worker = new TirionWorker({
      targetRepoPath: repo,
      allowlist: [repo],
      timeoutSeconds: 10,
      maxAttempts: 1,
      spawnFn: () => {
        throw new Error("spawn must not be called for an unauthorized path");
      }
    });

    await expect(
      worker.runFixWithRetry({
        issue: {
          key: "sonar-test",
          rule: "typescript:S6853",
          message: "A form label must be associated with a control.",
          filePath: "apps/web/src/components/ControlCenterSection.tsx",
          line: 107
        },
        decision: {
          issueKey: "sonar-test",
          decision: "AUTO_FIX",
          risk: "LOW",
          reason: "test",
          expectedFiles: ["../outside.ts"],
          requiredChecks: ["test"]
        }
      })
    ).rejects.toThrow(/authorized file check failed/i);
  });

  it("rejects unauthorized expected files in the testing agent", async () => {
    const { repo } = createRepo();
    const result = await runTestingAgent({
      repoPath: repo,
      expectedFiles: ["../outside.ts"],
      requiredChecks: ["test"],
      baseCommit: null
    });
    expect(result.passed).toBe(false);
    expect(result.error).toMatch(/path authorization failed/i);
  });

  it("rejects unexpected changed files in a git workspace", async () => {
    const { repo } = createRepo();
    git(["init", "-b", "main"], repo);
    git(["config", "user.email", "test@example.com"], repo);
    git(["config", "user.name", "Test"], repo);
    git(["add", "-A"], repo);
    git(["commit", "-m", "initial"], repo);
    writeRepoFile(repo, "src/extra.ts", "export const extra = 1;\n");
    const result = await runTestingAgent({
      repoPath: repo,
      expectedFiles: ["src/app.ts"],
      requiredChecks: [],
      baseCommit: null
    });
    expect(result.passed).toBe(false);
    expect(result.summary?.unexpectedFiles).toContain("src/extra.ts");
  });
});
