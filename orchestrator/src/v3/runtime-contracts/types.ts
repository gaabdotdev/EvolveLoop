/**
 * V5.1 M03 — Universal runtime / executor / capability contracts.
 * Spec M03 + §4.4 Runtime/Executor. Persistence statuses remain M01 AttemptStatus.
 */

import type { AttemptStatus } from "../attempt/types.js";

/** Contract schema version for manifests and typed results. */
export const RUNTIME_CONTRACT_VERSION = 1 as const;

/**
 * Canonical Attempt lifecycle (Spec M03 §5).
 * Distinct from Work/Task state and from M01 persistence AttemptStatus.
 */
export type AttemptLifecycleStatus =
  | "CREATED"
  | "PREPARING"
  | "RUNNING"
  | "PAUSE_REQUESTED"
  | "PAUSED"
  | "CANCEL_REQUESTED"
  | "CANCELLED"
  | "SUCCEEDED"
  | "FAILED"
  | "TIMED_OUT"
  | "INTERRUPTED"
  | "UNKNOWN"
  | "RECOVERY_REQUIRED";

export const ATTEMPT_LIFECYCLE_STATUSES: readonly AttemptLifecycleStatus[] = [
  "CREATED",
  "PREPARING",
  "RUNNING",
  "PAUSE_REQUESTED",
  "PAUSED",
  "CANCEL_REQUESTED",
  "CANCELLED",
  "SUCCEEDED",
  "FAILED",
  "TIMED_OUT",
  "INTERRUPTED",
  "UNKNOWN",
  "RECOVERY_REQUIRED",
] as const;

export const TERMINAL_LIFECYCLE: ReadonlySet<AttemptLifecycleStatus> = new Set([
  "CANCELLED",
  "SUCCEEDED",
  "FAILED",
  "TIMED_OUT",
  "INTERRUPTED",
]);

/** Capability identifier — verified contract, not informal string soup. */
export type CapabilityId =
  | "agent.reasoning"
  | "agent.code_execution"
  | "process.start"
  | "process.inspect"
  | "process.cancel"
  | "process.pause"
  | "process.resume"
  | "process.terminate"
  | "process.stream"
  | "filesystem.read"
  | "filesystem.write"
  | "shell.execute"
  | "git.commit"
  | "mcp.tools.invoke"
  | "memory.read"
  | "memory.write"
  | "executor.prepare"
  | "executor.recover"
  | "executor.health"
  | "executor.discover";

export type CapabilityRisk = "low" | "medium" | "high" | "critical";

export type CapabilityHealth =
  | "ready"
  | "degraded"
  | "blocked"
  | "unknown"
  | "configuring";

/**
 * Typed capability descriptor (Spec M03 §1).
 */
export interface CapabilityDescriptor {
  kind: "CapabilityDescriptor";
  id: CapabilityId;
  version: typeof RUNTIME_CONTRACT_VERSION;
  risk: CapabilityRisk;
  /** Permissions / policy actions required before invoke. */
  required_permissions: readonly string[];
  /** Implementation class — never a silent vendor alias. */
  implementation: "native" | "adapter" | "provider" | "deterministic" | "stub";
  compatibility: {
    min_contract_version: number;
    platforms?: readonly string[];
  };
  limitations: readonly string[];
  health?: CapabilityHealth;
}

/** Operations from Runtime/Executor contract §4.4. */
export type ExecutorOperation =
  | "discover"
  | "describe"
  | "healthCheck"
  | "capabilities"
  | "prepare"
  | "start"
  | "invoke"
  | "inspect"
  | "stream"
  | "readOutput"
  | "pause"
  | "cancel"
  | "terminate"
  | "resume"
  | "recover"
  | "detach"
  | "attach";

/**
 * Typed operation result — supported ≠ accepted ≠ completed ≠ observed_state.
 */
export interface OperationResult {
  kind: "OperationResult";
  operation: ExecutorOperation;
  /** Adapter declares this operation exists. */
  supported: boolean;
  /** Core accepted the request (queue/start). */
  accepted: boolean;
  /** Operation finished its effect. */
  completed: boolean;
  /** Observed process/attempt state after the call. */
  observed_state: AttemptLifecycleStatus | "n/a";
  code: string;
  message: string;
  limitations: readonly string[];
}

export type ProviderKind = "builtin" | "external" | "adapter" | "native";

/**
 * Provider / Executor manifest — discovery input (Spec M03 §2).
 * Core selects by capabilities, not `if vendor === …`.
 */
export interface ProviderManifest {
  kind: "ProviderManifest";
  contract_version: typeof RUNTIME_CONTRACT_VERSION;
  /** Stable executor id (not a product marketing name requirement). */
  executor_id: string;
  display_name: string;
  version: string;
  provider_kind: ProviderKind;
  entrypoint: string;
  /** Environment keys required for readiness (presence checked; values never logged). */
  env_requirements: readonly string[];
  capabilities: readonly CapabilityId[];
  /** Operations this executor truly supports. */
  supported_operations: readonly ExecutorOperation[];
  /** Optional vendor label for diagnostics only — never used as Core branch key. */
  vendor_label?: string;
  limitations: readonly string[];
}

export type ManifestValidation =
  | { ok: true; manifest: ProviderManifest }
  | { ok: false; code: string; errors: string[] };

export interface ExecutorHealthReport {
  kind: "ExecutorHealthReport";
  executor_id: string;
  available: boolean;
  ready: boolean;
  health: CapabilityHealth;
  missing_env: readonly string[];
  message: string;
  checked_at: string;
}

export interface ExecutorSelectionRequest {
  work_id: string;
  task_id: string;
  required_capabilities: readonly CapabilityId[];
  /** When set, do not switch executor mid-Work (Spec M03 §3). */
  bound_executor_id?: string;
  isolation_required?: boolean;
  /** Active grants / consent already verified externally when true. */
  consent_ok?: boolean;
  policy_authorized_executor_ids?: readonly string[];
  budget_ok?: boolean;
}

export interface ExecutorRejection {
  executor_id: string;
  reason: string;
  code: string;
}

export interface ExecutorSelectionDecision {
  kind: "ExecutorSelectionDecision";
  selected_executor_id: string | null;
  reason: string;
  rejections: ExecutorRejection[];
  required_capabilities: readonly CapabilityId[];
  continuity_bound: boolean;
  inspectable: true;
}

/** Budget counters trackable per Work / Task / Attempt (Spec M03 §6). */
export interface AttemptBudget {
  kind: "AttemptBudget";
  time_ms_limit?: number;
  time_ms_used: number;
  token_limit?: number;
  tokens_used: number;
  tool_call_limit?: number;
  tool_calls_used: number;
  retry_limit?: number;
  retries_used: number;
}

export interface HeartbeatSignal {
  kind: "HeartbeatSignal";
  attempt_id: string;
  at: string;
  source: "core" | "adapter" | "runner";
  /** Separate axes — Spec M03 §6. */
  process_alive?: boolean;
  new_output?: boolean;
  workspace_changed?: boolean;
  milestone_validated?: boolean;
  note?: string;
}

export interface ProgressSnapshot {
  kind: "ProgressSnapshot";
  attempt_id: string;
  lifecycle: AttemptLifecycleStatus;
  last_heartbeat_at?: string;
  budget: AttemptBudget;
  percent_hint?: number;
  message?: string;
}

/** Map M03 lifecycle → M01 persistence AttemptStatus (ADR-V51-002 store). */
export function lifecycleToPersistStatus(
  lifecycle: AttemptLifecycleStatus,
): AttemptStatus {
  switch (lifecycle) {
    case "CREATED":
    case "PREPARING":
    case "UNKNOWN":
    case "RECOVERY_REQUIRED":
      return "PENDING";
    case "RUNNING":
    case "PAUSE_REQUESTED":
    case "CANCEL_REQUESTED":
      return "RUNNING";
    case "PAUSED":
      return "PAUSED";
    case "CANCELLED":
      return "CANCELLED";
    case "SUCCEEDED":
      return "COMPLETED";
    case "FAILED":
    case "INTERRUPTED":
      return "FAILED";
    case "TIMED_OUT":
      return "TIMED_OUT";
    default: {
      const _exhaustive: never = lifecycle;
      return _exhaustive;
    }
  }
}

/** Best-effort reverse map for recovery display. */
export function persistStatusToLifecycle(
  status: AttemptStatus,
): AttemptLifecycleStatus {
  switch (status) {
    case "PENDING":
      return "CREATED";
    case "BOUND":
      return "PREPARING";
    case "RUNNING":
      return "RUNNING";
    case "PAUSED":
      return "PAUSED";
    case "CANCELLED":
      return "CANCELLED";
    case "COMPLETED":
      return "SUCCEEDED";
    case "FAILED":
      return "FAILED";
    case "TIMED_OUT":
      return "TIMED_OUT";
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}
