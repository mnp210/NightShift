import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentWorkflowStreamEvent } from "@future-agi/omega-core";
import {
  createCheckpointSaver,
  getOmegaCapabilitiesSummary
} from "@reponight/orchestration";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("@reponight/orchestration", () => {
  it("loads official Future AGI Omega core, sdk, and memory packages", () => {
    const summary = getOmegaCapabilitiesSummary();

    expect(summary.coreLoaded).toBe(true);
    expect(summary.sdkLoaded).toBe(true);
    expect(summary.memoryLoaded).toBe(true);
    expect(summary.primitives).toContain("AgentWorkflowRunner");
    expect(summary.primitives).toContain("CommandSubagentRunner");
    expect(summary.primitives).toContain("FileMemoryStore");
  });

  it("writes atomic workflow checkpoints on workflow.checkpointed events", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "reponight-ckpt-"));
    tempDirs.push(dir);

    const saver = createCheckpointSaver(dir, "run-001");
    const event: AgentWorkflowStreamEvent = {
      kind: "workflow.checkpointed",
      timestamp: new Date().toISOString(),
      workflowId: "night-shift",
      workflowRunId: "wf-123",
      traceId: "trace-123",
      checkpoint: {
        id: "ckpt-1",
        createdAt: new Date().toISOString(),
        phase: "after_superstep",
        superstep: 1,
        completedNodeIds: ["input"],
        scheduledNodeIds: [],
        nextNodeIds: ["scout"],
        matchedEdgeIds: [],
        state: { input: {}, nodes: {}, steps: {} }
      }
    };
    saver(event);

    const file = path.join(dir, "run-001.checkpoint.json");
    expect(existsSync(file)).toBe(true);
    const parsed = JSON.parse(readFileSync(file, "utf8")) as { workflowRunId: string };
    expect(parsed.workflowRunId).toBe("wf-123");
  });
});
