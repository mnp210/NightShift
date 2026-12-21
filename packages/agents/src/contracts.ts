import {
  AGENT_DESCRIPTORS,
  type AgentActivityEvent,
  type AgentDescriptor,
  type AgentRole,
  type AgentStageStatus,
  type NightShiftRun
} from "@reponight/shared";

export interface AgentExecutionContext {
  run: NightShiftRun;
  workspacePath: string;
  signal: AbortSignal;
  emitActivity: (event: Omit<AgentActivityEvent, "id" | "timestamp">) => void;
}

export interface AgentStageResult<TOutput = unknown> {
  agent: AgentRole;
  status: AgentStageStatus;
  summary: string;
  output?: TOutput;
  error?: string;
}

export interface AutonomousAgent<TInput = unknown, TOutput = unknown> {
  readonly descriptor: AgentDescriptor;
  execute(context: AgentExecutionContext, input: TInput): Promise<AgentStageResult<TOutput>>;
}

export function getAgentPipelineBlueprint(): readonly AgentDescriptor[] {
  return AGENT_DESCRIPTORS;
}
