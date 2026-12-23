import { describe, expect, it } from "vitest";
import { getAuthorizedCompanionTestFiles } from "@reponight/shared";
import { probeOllama, sanitizeBranchSegment } from "@reponight/integrations";

describe("SonarQube final remediation regressions", () => {
  it("sorts companion test paths with String.localeCompare (typescript:S2871)", () => {
    const result = getAuthorizedCompanionTestFiles(["src/zebra.ts", "src/alpha.ts"]);
    expect(result).toEqual([...result].sort((a, b) => a.localeCompare(b)));
    expect(result[0]).toBe("src/__tests__/alpha.spec.cjs");
    expect(new Set(result).size).toBe(result.length);
  });

  it("sanitizes branch segments without regex backtracking and always returns a safe segment", () => {
    expect(sanitizeBranchSegment("my branch/name!")).toBe("my-branch-name");
    expect(sanitizeBranchSegment("---")).toBe("run");
    expect(sanitizeBranchSegment("Feature_1.2-rc")).toBe("Feature_1.2-rc");
  });

  it("trims trailing slashes from the Ollama URL before calling /api/tags", async () => {
    let requested = "";
    const fakeFetch = (async (input: string | URL | Request) => {
      requested = String(input);
      return new Response(JSON.stringify({ models: [{ name: "qwen3:4b" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }) as typeof fetch;

    const probe = await probeOllama("http://127.0.0.1:11434///", "qwen3:4b", fakeFetch);
    expect(requested).toBe("http://127.0.0.1:11434/api/tags");
    expect(probe.available).toBe(true);
    expect(probe.modelAvailable).toBe(true);
  });
});
