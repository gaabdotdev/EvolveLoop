/**
 * V5.1 M06 — Canonical Tool Broker types.
 */

import type { PolicyBundle } from "../governance-foundation/types.js";

export type ToolSourceKind = "native" | "deterministic" | "mcp" | "skill_script";

export interface ToolDefinition {
  id: string;
  source_kind: ToolSourceKind;
  action_id: string;
  description: string;
  parameters_schema?: Record<string, unknown>;
  server_id?: string;
  execute: (params: Record<string, unknown>, context: ToolExecutionContext) => Promise<unknown>;
}

export interface ToolExecutionContext {
  work_id: string;
  task_id: string;
  attempt_id?: string;
  principal_id: string;
  workspace_root: string;
}

export interface ToolInvocationRequest {
  tool_id: string;
  parameters: Record<string, unknown>;
  work_id: string;
  task_id: string;
  attempt_id?: string;
  principal_id?: string;
  policy?: PolicyBundle;
  mcp_consent_granted?: boolean;
  approved?: boolean;
  timeout_ms?: number;
}

export interface ToolInvocationResult {
  ok: boolean;
  tool_id: string;
  verdict: "allow" | "deny";
  status: "succeeded" | "failed" | "policy_denied" | "timed_out";
  code: string;
  message: string;
  output?: unknown;
  duration_ms: number;
  evidence?: {
    tool_id: string;
    action_id: string;
    timestamp: string;
    output_summary?: string;
  };
}
