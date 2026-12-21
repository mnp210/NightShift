import { describe, expect, it } from "vitest";
import { buildQueryString } from "../apps/web/src/api.js";
import { redactErrorMessage, redactSecrets } from "@reponight/shared";

describe("Frontend API helpers and secret redaction", () => {
  it("builds query strings omitting empty and undefined parameters", () => {
    expect(buildQueryString({ page: 1, q: "demo", org: "", branch: undefined })).toBe(
      "?page=1&q=demo"
    );
    expect(buildQueryString({ org: "   ", q: undefined })).toBe("");
  });

  it("redacts known secrets, bearer tokens, and GitHub/Sonar token prefixes", () => {
    const redacted = redactSecrets(
      {
        message: "Authorization failed for Bearer tok_abc123 and ghp_1234567890abcdef and squ_1234567890abcdef",
        apiKey: "should-be-masked",
        nested: { token: "also-masked", ok: "keep-me" }
      },
      ["custom_secret_value"]
    ) as {
      message: string;
      apiKey: string;
      nested: { token: string; ok: string };
    };

    expect(redacted.message).not.toContain("tok_abc123");
    expect(redacted.message).not.toContain("ghp_1234567890abcdef");
    expect(redacted.message).not.toContain("squ_1234567890abcdef");
    expect(redacted.apiKey).toBe("[REDACTED]");
    expect(redacted.nested.token).toBe("[REDACTED]");
    expect(redacted.nested.ok).toBe("keep-me");

    expect(redactErrorMessage(new Error("failed with custom_secret_value"), ["custom_secret_value"])).toBe(
      "failed with [REDACTED]"
    );
  });
});
