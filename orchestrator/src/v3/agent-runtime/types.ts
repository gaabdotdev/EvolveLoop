/**
 * V5.1 M05 — Native Agent Runtime Types.
 */

import type { ModelProvider } from "../model-providers/types.js";
import type { PolicyBundle } from "../governance-foundation/types.js";

export interface AgentRuntimeOptions {
  work_id: string;
  task_id: string;
  attempt_id?: string;
  principal_id?: string;
  policy?: PolicyBundle;
  model_provider?: ModelProvider;
  model?: string;
  max_iterations?: number;
  max_tool_calls?: number;
  max_time_ms?: number;
  max_tokens?: number;
  tools?: AgentToolDefinition[];
  skills?: string[];
  system_prompt?: string;
  acceptance_criteria?: string[];
  require_criteria_check?: boolean;
  onStep?: (step: AgentStepRecord) => void;
}

export interface AgentToolDefinition {
  name: string;
  description: string;
  action_id: string; // capability action for policy check, e.g. "filesystem.read"
  aliases?: string[];
  parameters: Record<string, unknown>;
  execute: (args: Record<string, unknown>, context: AgentToolContext) => Promise<unknown>;
}

export interface AgentToolContext {
  work_id: string;
  task_id: string;
  attempt_id?: string;
  principal_id: string;
}

export interface AgentActionRequest {
  type: "tool_call" | "final_answer" | "ask_approval" | "noop";
  tool_name?: string;
  tool_args?: Record<string, unknown>;
  thought?: string;
  answer?: string;
}

export interface AgentStepRecord {
  step_number: number;
  thought?: string;
  action: AgentActionRequest;
  observation?: unknown;
  policy_verdict?: "allow" | "deny";
  policy_reason?: string;
  duration_ms: number;
  tokens_used?: number;
  timestamp: string;
}

export interface AgentLoopState {
  work_id: string;
  task_id: string;
  attempt_id: string;
  current_iteration: number;
  total_tool_calls: number;
  total_tokens: number;
  start_time_ms: number;
  elapsed_ms: number;
  steps: AgentStepRecord[];
  is_terminated: boolean;
  terminal_reason?: string;
}

export interface AgentLoopResult {
  ok: boolean;
  status:
    | "succeeded"
    | "failed"
    | "timed_out"
    | "interrupted"
    | "approval_required"
    | "no_model_available"
    | "budget_exhausted"
    | "loop_detected"
    | "malformed_output";
  code: string;
  message: string;
  output?: string;
  last_raw_output?: string;
  steps: AgentStepRecord[];
  total_iterations: number;
  total_tool_calls: number;
  total_tokens: number;
  tokens_in?: number;
  tokens_out?: number;
  model?: string;
  provider_id?: string;
  verification?: { command: string; exit_code: number; stdout_summary?: string };
  duration_ms: number;
  evidence: Array<{ name: string; content: unknown }>;
  limitations: string[];
}
