import { describe, expect, it } from "vitest";
import { probeOllama } from "@reponight/integrations";
import { runQualityAgent } from "@reponight/agents";

describe("Ollama readiness and SonarQube Free quality gate scope", () => {
  it("reports an installed local model from Ollama /api/tags", async () => {
    const fakeFetch = (async () =>
      new Response(JSON.stringify({ models: [{ name: "qwen3.5:2b-q4_K_M" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      })) as typeof fetch;

    const probe = await probeOllama(
      "http://127.0.0.1:11434",
      "qwen3.5:2b-q4_K_M",
      fakeFetch
    );

    expect(probe.available).toBe(true);
    expect(probe.modelAvailable).toBe(true);
    expect(probe.details).toContain("installed");
  });

  it("refuses a non-loopback Ollama URL without making a request", async () => {
    let called = false;
    const fakeFetch = (async () => {
      called = true;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    const probe = await probeOllama("https://ollama.com", "qwen3.5:2b-q4_K_M", fakeFetch);

    expect(called).toBe(false);
    expect(probe.available).toBe(false);
    expect(probe.modelAvailable).toBe(false);
    expect(probe.details).toContain("not a loopback");
  });

  it("labels a Free-plan main-branch quality gate honestly and fails closed", async () => {
    const gate = await runQualityAgent({
      projectKey: "mnp210_NightShift",
      evaluatedBranch: "main",
      branchScoped: false,
      getQualityGate: async () => ({
        status: "OK",
        rawSummary: "Quality gate passed",
        conditions: []
      })
    });

    // Main-branch baseline OK must NEVER be reported as a passed feature-branch gate.
    expect(gate.passed).toBe(false);
    expect(gate.status).toBe("OK");
    expect(gate.evaluatedBranch).toBe("main");
    expect(gate.branchScoped).toBe(false);
    expect(gate.summary).toContain("Baseline OK only");
    expect(gate.summary).toContain("Main-branch quality gate");
    expect(gate.summary).toContain("SonarQube Cloud Free");
    expect(gate.summary).toContain("local tests");

    const branchScopedOk = await runQualityAgent({
      projectKey: "mnp210_NightShift",
      evaluatedBranch: "reponight/fix-1",
      branchScoped: true,
      getQualityGate: async () => ({
        status: "OK",
        rawSummary: "Quality gate passed",
        conditions: []
      })
    });
    expect(branchScopedOk.passed).toBe(true);
    expect(branchScopedOk.branchScoped).toBe(true);

    const notOk = await runQualityAgent({
      projectKey: "mnp210_NightShift",
      evaluatedBranch: "main",
      branchScoped: false,
      getQualityGate: async () => ({
        status: "NONE",
        rawSummary: "No analysis found",
        conditions: []
      })
    });
    expect(notOk.passed).toBe(false);
  });
});
