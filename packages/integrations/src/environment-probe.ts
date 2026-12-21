import { spawnSync } from "node:child_process";
import { Octokit } from "octokit";
import type { ToolProbeStatus } from "@reponight/shared";

function runVersionProbe(command: string, args: string[], name: string): ToolProbeStatus {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    timeout: 5000,
    windowsHide: true
  });

  if (result.error) {
    return {
      name,
      available: false,
      details: result.error.message
    };
  }

  if (result.status !== 0) {
    const stderr = result.stderr?.trim();
    return {
      name,
      available: false,
      details: stderr || `Exited with status ${String(result.status)}`
    };
  }

  const versionOutput = (result.stdout || result.stderr || "").trim().split(/\r?\n/)[0] ?? "";
  return {
    name,
    available: true,
    version: versionOutput || "detected",
    details: `Executable at '${command}'`
  };
}

export function probeGitCli(): ToolProbeStatus {
  return runVersionProbe("git", ["--version"], "git");
}

export function probeTirionCli(cliPath = "tirion"): ToolProbeStatus {
  return runVersionProbe(cliPath, ["--version"], "tirion");
}

export function createOctokitClient(token: string): Octokit {
  if (!token.trim()) {
    throw new Error("GITHUB_TOKEN is required to instantiate Octokit.");
  }
  return new Octokit({ auth: token });
}
