/**
 * EvolveLoop V6.1 — Universal Orchestration Backend contracts (ADR-003).
 *
 * Connects the deterministic EvolveLoop Core (ADR-002) to interchangeable
 * intelligence/execution backends without hiding real capability differences
 * between API runtimes (OpenRouter) and external CLI harnesses (Cursor, Antigravity).
 */

import type { CostProvenance } from "../model-providers/types.js";
import type {
  BackendExecutionKind,
  OrchestratorBackendId,
} from "../evolve-shell/user-config.js";

export type { BackendExecutionKind, OrchestratorBackendId };

export type BackendCapabilitySupport =
  | "supported"
  | "partial"
  | "unsupported"
  | "unknown";

export interface BackendCapabilityDescriptor {
  support: BackendCapabilitySupport;
  notes: string;
  /** Where the support value was observed. Absent when it was not probed. */
  evidence?: string;
}

export interface BackendCapabilities {
  model_selection: BackendCapabilityDescriptor;
  model_discovery: BackendCapabilityDescriptor;
  health_check: BackendCapabilityDescriptor;
  streaming: BackendCapabilityDescriptor;
  tool_calling: BackendCapabilityDescriptor;
  workspace_access: BackendCapabilityDescriptor;
  execution: BackendCapabilityDescriptor;
  cancellation: BackendCapabilityDescriptor;
  usage_tracking: BackendCapabilityDescriptor;
  token_accounting: BackendCapabilityDescriptor;
  authentication: BackendCapabilityDescriptor;
  session_management: BackendCapabilityDescriptor;
}

export interface BackendModelInfo {
  id: string;
  display_name?: string;
  is_default?: boolean;
  context_length?: number;
}

export interface BackendModelDiscoveryResult {
  ok: boolean;
  models: BackendModelInfo[];
  source: string;
  authenticated?: boolean;
  message?: string;
  remediation?: string;
}

export interface BackendModelValidationResult {
  valid: boolean;
  reason: string;
  supported_models?: string[];
}

export type BackendErrorCategory =
  | "unavailable"
  | "config_error"
  | "auth_error"
  | "consent_required"
  | "rate_limit"
  | "timeout"
  | "execution_error";

export interface BackendHealthResult {
  kind: "BackendHealthResult";
  backend_id: OrchestratorBackendId;
  execution_kind: BackendExecutionKind;
  ok: boolean;
  code: string;
  category: "ok" | BackendErrorCategory;
  message: string;
  remediation?: string;
  cli_path?: string;
  base_url?: string;
  version_hint?: string;
  authenticated?: boolean;
  checked_at: string;
  limitations: string[];
}

export interface BackendToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface BackendToolCall {
  id: string;
  name: string;
  arguments_raw: string;
}

export interface BackendMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_call_id?: string;
  name?: string;
}

export interface BackendExecutionRequest {
  work_id: string;
  task_id: string;
  prompt: string;
  workspace_path: string;
  model?: string;
  timeout_ms?: number;
  /** Harness execution mode when supported (e.g. ask | plan | auto | accept-edits). */
  mode?: "ask" | "plan" | "agent" | "auto" | "accept-edits";
  /** Allow tool execution inside CLI harness when supported. */
  force_tools?: boolean;
  /** Optional messages for api_runtime multi-turn loops controlled by Core. */
  messages?: BackendMessage[];
  /** Optional tool definitions governed by Core/ToolBroker (api_runtime). */
  tools?: BackendToolDefinition[];
  /** Optional system prompt (api_runtime). */
  system_prompt?: string;
  /** Backend-specific params from ~/.evolveloop/config.json. */
  backend_params?: Record<string, string | number | boolean>;
  /** Policy / governance metadata propagated from Core. */
  policy_context?: {
    risk_tier?: string;
    goal_contract_id?: string;
    require_verification?: boolean;
  };
  /** Optional AbortSignal for cancellation (api_runtime). */
  signal?: AbortSignal;
}

export interface BackendExecutionResult {
  kind: "BackendExecutionResult";
  backend_id: OrchestratorBackendId;
  execution_kind: BackendExecutionKind;
  status: "ok" | "blocked" | "failed" | "timeout" | "cancelled";
  code: string;
  error_category?: BackendErrorCategory;
  message: string;
  remediation?: string;
  text: string;
  stdout: string;
  stderr: string;
  exit_code: number | null;
  duration_ms: number;
  model_requested?: string;
  model_served?: string;
  session_id?: string;
  pid?: number;
  pgid?: number;
  tokens_in: number | null;
  tokens_out: number | null;
  cost_usd: number | null;
  cost_provenance: CostProvenance;
  tool_calls?: BackendToolCall[];
  limitations: string[];
  evidence_meta?: Record<string, unknown>;
}

export interface OrchestratorBackend {
  readonly id: OrchestratorBackendId;
  readonly display_name: string;
  readonly execution_kind: BackendExecutionKind;
  getCapabilities(): BackendCapabilities;
  healthCheck(): Promise<BackendHealthResult>;
  discoverModels(): Promise<BackendModelDiscoveryResult>;
  validateModel(modelId: string): Promise<BackendModelValidationResult>;
  execute(req: BackendExecutionRequest): Promise<BackendExecutionResult>;
  cancel(handle: { pid?: number; session_id?: string }): {
    signalled: boolean;
    reason: string;
  };
  dispose?(): Promise<void> | void;
}
