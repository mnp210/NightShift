import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateIssuePolicy } from "@reponight/agents";

export function sanitizeTotalFindings(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    return null;
  }
  return value;
}

async function main() {
  const token = process.env.SONARQUBE_TOKEN;
  if (!token) {
    console.error("SONARQUBE_TOKEN not set");
    process.exit(1);
  }

  // Fetch actual findings from SonarCloud REST API
  const response = await fetch(
    "https://sonarcloud.io/api/issues/search?projectKeys=mnp210_NightShift&statuses=OPEN&ps=100",
    {
      headers: {
        Authorization: `Basic ${Buffer.from(`${token}:`).toString("base64")}`
      }
    }
  );
  const data = (await response.json()) as {
    total?: number;
    issues?: Array<{
      key: string;
      rule: string;
      severity: string;
      type: string;
      component: string;
      line?: number;
      message: string;
      tags?: string[];
    }>;
  };
  const issues = data.issues ?? [];

  const totalFindings = sanitizeTotalFindings(data.total);
  console.log(
    totalFindings !== null
      ? `Total findings: ${totalFindings}\n`
      : "Total findings: (invalid)\n"
  );

  // Required checks - simulating what the engine would detect in a workspace
  // that has the NightShift repo cloned (it has a package.json with test script)
  const context = {
    hasExistingTests: true,
    requiredChecks: [],
    repeatedRuleCount: 1
  };

  const results: Array<{
    key: string;
    rule: string;
    severity: string;
    type: string;
    component: string;
    line: number;
    message: string;
    risk: string;
    decision: string;
    automated: boolean;
    reason: string;
  }> = [];

  for (const issue of issues) {
    const policyIssue = {
      id: issue.key,
      source: "sonarqube" as const,
      title: issue.message,
      message: issue.message,
      rule: issue.rule,
      severity: issue.severity,
      type: issue.type,
      filePath: issue.component.split(":").pop(),
      tags: issue.tags || []
    };

    const decision = evaluateIssuePolicy(policyIssue, context);

    results.push({
      key: issue.key,
      rule: issue.rule,
      severity: issue.severity,
      type: issue.type,
      component: issue.component,
      line: issue.line ?? 0,
      message: issue.message,
      risk: decision.risk,
      decision: decision.decision,
      automated: decision.automated,
      reason: decision.reason
    });
  }

  // Sort: AUTO_FIX/LOW first, then MEDIUM/HUMAN_REVIEW, then HIGH/SKIP
  results.sort((a, b) => {
    if (a.automated === b.automated) return 0;
    return a.automated ? -1 : 1;
  });

  for (const r of results) {
    const autoMarker = r.automated ? ">>> AUTO_FIX" : "      HUMAN_REVIEW";
    console.log(`[${r.risk.toUpperCase()}] ${autoMarker}`);
    console.log(`  Rule: ${r.rule} | Type: ${r.type} | Severity: ${r.severity}`);
    console.log(`  File: ${r.component}:${r.line}`);
    console.log(`  Message: ${r.message}`);
    console.log(`  Reason: ${r.reason}`);
    console.log();
  }

  const autoFixCount = results.filter(r => r.automated).length;
  console.log(`\n=== Summary ===`);
  console.log(`Total findings: ${results.length}`);
  console.log(`AUTO_FIX eligible: ${autoFixCount}`);
  console.log(`HUMAN_REVIEW/SKIP: ${results.length - autoFixCount}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error("FAILED:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
