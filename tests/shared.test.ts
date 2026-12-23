import { describe, expect, it } from "vitest";
import {
  AGENT_DESCRIPTORS,
  SAFETY_POLICY,
  buildTirionProviderEnv,
  getAuthorizedCompanionTestFiles,
  getSanitizedCredentialStatus,
  isLocalOllamaUrl,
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

  it("treats opt-in public SonarQube read-only mode as configured without a token", () => {
    const config = loadConfig(
      {
        SONARQUBE_TOKEN: "",
        SONARQUBE_PUBLIC_READ_ONLY: "true",
        SONARQUBE_PROJECT_KEY: "mnp210_NightShift"
      },
      process.cwd()
    );

    expect(config.SONARQUBE_PUBLIC_READ_ONLY).toBe(true);
    expect(getSanitizedCredentialStatus(config).sonarQubeConfigured).toBe(true);
  });

  it("treats local Ollama as a configured LLM provider without hosted API keys", () => {
    const config = loadConfig(
      {
        OMEGA_MODEL_PROVIDER: "ollama",
        OMEGA_MODEL_ID: "qwen3.5:2b-q4_K_M",
        OLLAMA_BASE_URL: "http://127.0.0.1:11434"
      },
      process.cwd()
    );

    const status = getSanitizedCredentialStatus(config);
    expect(status.llmProviderConfigured).toBe(true);
    expect(status.llmProvider).toBe("ollama");
    expect(isLocalOllamaUrl(config.OLLAMA_BASE_URL)).toBe(true);
  });

  it("rejects remote Ollama URLs for zero-cost local mode", () => {
    const config = loadConfig(
      {
        OMEGA_MODEL_PROVIDER: "ollama",
        OMEGA_MODEL_ID: "qwen3.5:2b-q4_K_M",
        OLLAMA_BASE_URL: "https://ollama.com"
      },
      process.cwd()
    );

    expect(getSanitizedCredentialStatus(config).llmProviderConfigured).toBe(false);
    expect(isLocalOllamaUrl(config.OLLAMA_BASE_URL)).toBe(false);
    expect(() => buildTirionProviderEnv(config)).toThrow(/OLLAMA_BASE_URL must point to localhost/);
  });

  it("builds a non-secret Tirion provider env for local Ollama", () => {
    const config = loadConfig(
      {
        OMEGA_MODEL_PROVIDER: "ollama",
        OMEGA_MODEL_ID: "qwen3.5:2b-q4_K_M",
        OLLAMA_BASE_URL: "http://localhost:11434",
        TIRION_HOME: "D:/AI/TirionHome",
        GITHUB_TOKEN: "ghp_never_send_to_tirion",
        SONARQUBE_TOKEN: "squ_never_send_to_tirion"
      },
      process.cwd()
    );

    const env = buildTirionProviderEnv(config);
    expect(env.TIRION_OFFLINE).toBe("1");
    expect(env.TIRION_BUILD_PROVIDER_PROFILE).toBe("ollama");
    expect(env.TIRION_BUILD_BASE_MODEL).toBe("qwen3.5:2b-q4_K_M");
    expect(env.TIRION_HOME).toBe("D:/AI/TirionHome");
    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(env.SONARQUBE_TOKEN).toBeUndefined();
    expect(JSON.stringify(env)).not.toContain("never_send_to_tirion");
  });

  it("bounds Tirion timeout and defaults to one attempt", () => {
    const config = loadConfig({}, process.cwd());
    expect(config.TIRION_MAX_ATTEMPTS).toBe(1);
    expect(config.TIRION_TIMEOUT_SECONDS).toBe(300);
    expect(() => loadConfig({ TIRION_TIMEOUT_SECONDS: "901" }, process.cwd())).toThrow();
    expect(() => loadConfig({ TIRION_MAX_ATTEMPTS: "3" }, process.cwd())).toThrow();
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

  it("sorts companion test paths deterministically in UTF-16 code-unit order (typescript:S2871)", () => {
    const ordinalSort = (values: string[]) =>
      [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    // Lowercase, uppercase, mixed-case, and duplicate inputs
    const lower = getAuthorizedCompanionTestFiles(["src/zebra.ts", "src/alpha.ts"]);
    expect(lower).toEqual(ordinalSort(lower));
    expect(lower[0]).toBe("src/__tests__/alpha.spec.cjs");

    const upper = getAuthorizedCompanionTestFiles(["SRC/ZEBRA.ts", "SRC/ALPHA.ts"]);
    expect(upper).toEqual(ordinalSort(upper));
    // Uppercase 'A' (UTF-16 65) sorts before '_' (95) in ordinal code-unit order
    expect(upper[0]).toBe("SRC/ALPHA.spec.cjs");

    const mixedAndDupes = getAuthorizedCompanionTestFiles([
      "packages/b/src/file.ts",
      "packages/B/src/file.ts",
      "packages/a/src/file.ts",
      "packages/B/src/file.ts"
    ]);
    expect(mixedAndDupes).toEqual(ordinalSort(mixedAndDupes));
    // Uppercase 'B' (UTF-16 66) sorts before lowercase 'a' (97) and 'b' (98), matching default .sort()
    const firstB = mixedAndDupes.findIndex((p) => p.startsWith("packages/B/"));
    const firsta = mixedAndDupes.findIndex((p) => p.startsWith("packages/a/"));
    expect(firstB).toBeGreaterThanOrEqual(0);
    expect(firsta).toBeGreaterThan(firstB);
    // Duplicates deduplicated and output identical across repeated calls
    expect(new Set(mixedAndDupes).size).toBe(mixedAndDupes.length);
    expect(
      getAuthorizedCompanionTestFiles([
        "packages/a/src/file.ts",
        "packages/B/src/file.ts",
        "packages/b/src/file.ts"
      ])
    ).toEqual(mixedAndDupes);
  });
});
