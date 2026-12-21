import { describe, expect, it } from "vitest";
import {
  AGENT_DESCRIPTORS,
  SAFETY_POLICY,
  getSanitizedCredentialStatus,
  loadConfig
} from "@reponight/shared";

describe("@reponight/shared", () => {
  it("loads defaults and resolves data/reports paths", () => {
    const config = loadConfig(
      {
        PORT: "4123",
        NODE_ENV: "test",
        GITHUB_TOKEN: "ghp_super_secret_token_value",
        SONARQUBE_TOKEN: "squ_super_secret_sonar_token"
      },
      process.cwd()
    );

    expect(config.PORT).toBe(4123);
    expect(config.NODE_ENV).toBe("test");
    expect(config.resolvedDataDir).toContain("runs");
    expect(config.resolvedReportsDir).toContain("reports");
  });

  it("sanitizes credentials so secret tokens are never exposed", () => {
    const config = loadConfig(
      {
        GITHUB_TOKEN: "ghp_secret_123456",
        SONARQUBE_TOKEN: "squ_secret_abcdef",
        OPENAI_API_KEY: "sk-secret-xyz"
      },
      process.cwd()
    );

    const status = getSanitizedCredentialStatus(config);
    const serialized = JSON.stringify(status);

    expect(status.githubConfigured).toBe(true);
    expect(status.sonarQubeConfigured).toBe(true);
    expect(status.llmProviderConfigured).toBe(true);
    expect(serialized).not.toContain("ghp_secret_123456");
    expect(serialized).not.toContain("squ_secret_abcdef");
    expect(serialized).not.toContain("sk-secret-xyz");
  });

  it("enforces core safety policy and six-agent blueprint order", () => {
    expect(SAFETY_POLICY.autoMergeDisabled).toBe(true);
    expect(SAFETY_POLICY.directDefaultBranchModificationForbidden).toBe(true);
    expect(SAFETY_POLICY.isolatedBranchesRequired).toBe(true);
    expect(SAFETY_POLICY.humanReviewRequired).toBe(true);
    expect(AGENT_DESCRIPTORS.map((a) => a.role)).toEqual([
      "scout",
      "analyst",
      "coding",
      "testing",
      "quality",
      "reporter"
    ]);
  });
});
