import { describe, expect, it } from "vitest";
import { hasDiscoveredSonarQubeFindings } from "./e2e-validation.js";
import { sanitizeTotalFindings } from "./evaluate-findings.js";

describe("SonarQube remediation regressions", () => {
  describe("Finding B (typescript:S1764) — hasDiscoveredSonarQubeFindings", () => {
    it("returns false when issuesDiscovered is undefined", () => {
      expect(hasDiscoveredSonarQubeFindings(undefined)).toBe(false);
    });

    it("returns false when issuesDiscovered is 0", () => {
      expect(hasDiscoveredSonarQubeFindings(0)).toBe(false);
    });

    it("returns true when issuesDiscovered is 1 or more", () => {
      expect(hasDiscoveredSonarQubeFindings(1)).toBe(true);
      expect(hasDiscoveredSonarQubeFindings(23)).toBe(true);
    });
  });

  describe("Finding D (tssecurity:S5145) — sanitizeTotalFindings", () => {
    it("accepts non-negative safe integers", () => {
      expect(sanitizeTotalFindings(0)).toBe(0);
      expect(sanitizeTotalFindings(23)).toBe(23);
    });

    it("rejects strings with terminal-control sequences or injected newlines", () => {
      expect(sanitizeTotalFindings("23\n[CRITICAL] forged line")).toBeNull();
      expect(sanitizeTotalFindings("5\u001b[31mRED\u001b[0m")).toBeNull();
      expect(sanitizeTotalFindings("23")).toBeNull();
    });

    it("rejects non-integer, negative, non-finite, and non-primitive values", () => {
      expect(sanitizeTotalFindings(-1)).toBeNull();
      expect(sanitizeTotalFindings(3.5)).toBeNull();
      expect(sanitizeTotalFindings(Number.NaN)).toBeNull();
      expect(sanitizeTotalFindings(Number.POSITIVE_INFINITY)).toBeNull();
      expect(sanitizeTotalFindings(undefined)).toBeNull();
      expect(sanitizeTotalFindings(null)).toBeNull();
      expect(sanitizeTotalFindings({ toString: () => "23\ninjected" })).toBeNull();
      expect(sanitizeTotalFindings([23])).toBeNull();
    });
  });
});
