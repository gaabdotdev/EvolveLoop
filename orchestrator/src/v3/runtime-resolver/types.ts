/**
 * M01 — Canonical Runtime / Executor Resolver Types & Capability Matrix.
 */

import type { ModelProvider } from "../model-providers/types.js";
import type { CircuitAgentAdapter } from "../circuit/adapter-types.js";
import type { PolicyBundle } from "../governance-foundation/types.js";
import type { ExecutionDiagnosticCode } from "../execution-runner/diagnostics.js";

export type ExecutorKind = "native_runtime" | "external_adapter";

export type ResolutionStage =
  | "detection"
  | "health"
  | "compatibility"
  | "consent"
  | "authorization"
  | "selected";

export interface ExecutorCapabilities {
  code_edit: boolean;
  shell_exec: boolean;
  cancel: boolean;
  pause: boolean;
  resume: boolean;
  streaming: boolean;
  dry_run: boolean;
  health_check: boolean;
}

export interface ExecutorCandidateEvaluation {
  executor_id: string;
  kind: ExecutorKind;
  detected: boolean;
  healthy: boolean;
  compatible: boolean;
  consented: boolean;
  authorized: boolean;
  stage_failed: ResolutionStage | null;
  code: string;
  reason: string;
  capabilities: ExecutorCapabilities;
}

export interface ExternalAdapterCandidateInput {
  adapter: CircuitAgentAdapter;
  /** Binary name or path; used for detection only (detection != consent). */
  binary_available?: boolean;
  /** Explicit operator consent for this adapter in this workspace. */
  consented: boolean;
  /** Version detected (optional). */
  detected_version?: string;
  /** Minimum compatible version (optional). */
  min_version?: string;
  /** Policy/authority authorization (defaults to true if no policy check fails). */
  authorized?: boolean;
  capabilities?: Partial<ExecutorCapabilities>;
}

export interface NativeRuntimeCandidateInput {
  /** Native ModelProvider (e.g. Ollama, OpenRouter, FreeLLMAPI, or injected provider). */
  provider?: ModelProvider;
  /** Whether NativeAgentRuntime is authorized by policy/authority (default true). */
  authorized?: boolean;
  /** Optional version compatibility flag (default true). */
  compatible?: boolean;
}

export interface RuntimeResolveRequest {
  workspace_root: string;
  work_id?: string;
  task_id?: string;
  /** Explicit preference; if set, no silent fallback to another executor is permitted. */
  preferred_executor?: string;
  /** Required capabilities that the selected executor must genuinely support. */
  required_capabilities?: Array<keyof ExecutorCapabilities>;
  /** Native runtime candidate. */
  native?: NativeRuntimeCandidateInput;
  /** External adapter candidates (explicitly registered, never auto-selected by binary presence). */
  external_adapters?: ExternalAdapterCandidateInput[];
  /** Optional policy bundle for authorization checks. */
  policy?: PolicyBundle;
  /**
   * Explicit fallback is opt-in only. Default false (no silent fallback).
   * Even when true, any fallback is recorded in `fallback_used` and `discarded_alternatives`.
   */
  allow_explicit_fallback?: boolean;
  /** Dry-run resolution skips destructive checks and external spawn requirements. */
  dry_run?: boolean;
}

export interface RuntimeResolutionResult {
  resolved: boolean;
  selected: {
    executor_id: string;
    kind: ExecutorKind;
    capabilities: ExecutorCapabilities;
    native_provider?: ModelProvider;
    external_adapter?: CircuitAgentAdapter;
  } | null;
  code: ExecutionDiagnosticCode | "RESOLVED" | "CONSENT_REQUIRED";
  selection_reason: string;
  fallback_used: boolean;
  fallback_reason: string | null;
  discarded_alternatives: ExecutorCandidateEvaluation[];
  evaluations: ExecutorCandidateEvaluation[];
  resolved_at: string;
}

/**
 * Honest capability matrix per runtime/adapter.
 * Never announces pause/resume/streaming/cancel without real validated behavior.
 */
export const EXECUTOR_CAPABILITY_MATRIX: Readonly<Record<string, ExecutorCapabilities>> = {
  native_agent_runtime: {
    code_edit: true,
    shell_exec: true,
    cancel: false, // loop checks budget/timeout; mid-inference cancel not guaranteed
    pause: false,
    resume: false,
    streaming: false,
    dry_run: true,
    health_check: true,
  },
  cursor: {
    code_edit: true,
    shell_exec: true,
    cancel: true, // real PGID SIGTERM->SIGKILL via ExecutionRunner
    pause: false,
    resume: false,
    streaming: false, // incremental log capture on disk, not token streaming API
    dry_run: true,
    health_check: true,
  },
  antigravity: {
    code_edit: true,
    shell_exec: true,
    cancel: true,
    pause: false,
    resume: false,
    streaming: false,
    dry_run: true,
    health_check: true,
  },
  claude_code: {
    code_edit: true,
    shell_exec: true,
    cancel: true,
    pause: false,
    resume: false,
    streaming: false,
    dry_run: true,
    health_check: true,
  },
  codex: {
    code_edit: true,
    shell_exec: true,
    cancel: true,
    pause: false,
    resume: false,
    streaming: false,
    dry_run: true,
    health_check: true,
  },
};
