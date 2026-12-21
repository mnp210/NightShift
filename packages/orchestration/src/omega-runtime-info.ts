import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  AgentWorkflowRunner,
  CommandSubagentRunner,
  LocalSandbox,
  OmegaRuntime,
  ProviderRegistry,
  SubagentSupervisor,
  ToolRegistry,
  agentStep,
  defineWorkflow,
  inputStep,
  outputStep,
  tool,
  toolStep,
  type AgentWorkflowStreamEvent
} from "@future-agi/omega-core";
import { createOmega } from "@future-agi/omega-sdk";
import { FileMemoryStore } from "@future-agi/omega-memory";

export interface OmegaCapabilitiesSummary {
  coreLoaded: boolean;
  sdkLoaded: boolean;
  memoryLoaded: boolean;
  primitives: string[];
}

/**
 * Verifies that official Future AGI Omega packages (@future-agi/omega-core,
 * @future-agi/omega-sdk, @future-agi/omega-memory) load cleanly and expose
 * the expected workflow, subagent, and memory primitives.
 */
export function getOmegaCapabilitiesSummary(): OmegaCapabilitiesSummary {
  const coreLoaded =
    typeof AgentWorkflowRunner === "function" &&
    typeof defineWorkflow === "function" &&
    typeof OmegaRuntime === "function" &&
    typeof ProviderRegistry === "function" &&
    typeof ToolRegistry === "function" &&
    typeof CommandSubagentRunner === "function" &&
    typeof SubagentSupervisor === "function" &&
    typeof LocalSandbox === "function" &&
    typeof inputStep === "function" &&
    typeof toolStep === "function" &&
    typeof agentStep === "function" &&
    typeof outputStep === "function" &&
    typeof tool === "function";

  const sdkLoaded = typeof createOmega === "function";
  const memoryLoaded = typeof FileMemoryStore === "function";

  return {
    coreLoaded,
    sdkLoaded,
    memoryLoaded,
    primitives: [
      "defineWorkflow",
      "AgentWorkflowRunner",
      "OmegaRuntime",
      "CommandSubagentRunner",
      "SubagentSupervisor",
      "LocalSandbox",
      "createOmega",
      "FileMemoryStore"
    ]
  };
}

/**
 * Write-through atomic checkpoint saver modeled on Omega Cookbook 39.
 * AgentWorkflowRunner awaits onEvent before scheduling the next superstep,
 * ensuring the checkpoint file is safely persisted to disk before progress continues.
 */
export function createCheckpointSaver(checkpointDir: string, runId: string): (event: AgentWorkflowStreamEvent) => void {
  mkdirSync(checkpointDir, { recursive: true });
  const targetFile = path.join(checkpointDir, `${runId}.checkpoint.json`);

  return (event: AgentWorkflowStreamEvent) => {
    if (event.kind !== "workflow.checkpointed") {
      return;
    }
    const payload = {
      workflowRunId: event.workflowRunId,
      checkpoint: event.checkpoint,
      savedAt: new Date().toISOString()
    };
    const tmpFile = `${targetFile}.${process.pid}.tmp`;
    writeFileSync(tmpFile, JSON.stringify(payload, null, 2), "utf8");
    renameSync(tmpFile, targetFile);
  };
}
