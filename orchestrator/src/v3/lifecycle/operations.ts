/**
 * V5.1 M01 — Lifecycle operation semantics.
 * pause ≠ cancel ≠ terminate ≠ detach ≠ resume ≠ recover (ADR-V51-009).
 * Mapping one operation to another with different semantics is forbidden.
 */

export type LifecycleOperation =
  | "pause"
  | "resume"
  | "cancel"
  | "terminate"
  | "detach"
  | "recover";

export type LifecycleEffect =
  | "suspend_scheduling"
  | "resume_scheduling"
  | "request_cooperative_stop"
  | "force_kill_process_tree"
  | "leave_process_running"
  | "reconcile_stale_state";

export interface LifecycleOperationContract {
  operation: LifecycleOperation;
  /** Human-readable intent (not an alias of another op). */
  intent: string;
  effects: LifecycleEffect[];
  destructive: boolean;
  /** Operations that must NEVER be used as implementation of this one. */
  forbidden_aliases: LifecycleOperation[];
}

export const LIFECYCLE_CONTRACTS: Readonly<Record<LifecycleOperation, LifecycleOperationContract>> =
  {
    pause: {
      operation: "pause",
      intent: "Suspend new scheduling / journey progress without killing the process tree",
      effects: ["suspend_scheduling"],
      destructive: false,
      forbidden_aliases: ["cancel", "terminate"],
    },
    resume: {
      operation: "resume",
      intent: "Clear pause and allow scheduling again (idempotent if already active)",
      effects: ["resume_scheduling"],
      destructive: false,
      forbidden_aliases: ["recover"],
    },
    cancel: {
      operation: "cancel",
      intent: "Request cooperative stop of the Attempt/Task; mark CANCELLED",
      effects: ["request_cooperative_stop"],
      destructive: true,
      forbidden_aliases: ["pause", "detach"],
    },
    terminate: {
      operation: "terminate",
      intent: "Escalate to force-kill process tree after cancel grace or policy",
      effects: ["force_kill_process_tree"],
      destructive: true,
      forbidden_aliases: ["pause", "detach"],
    },
    detach: {
      operation: "detach",
      intent: "Leave the UI/session viewer without stopping the running Attempt",
      effects: ["leave_process_running"],
      destructive: false,
      forbidden_aliases: ["cancel", "terminate", "pause"],
    },
    recover: {
      operation: "recover",
      intent: "Reconcile stale WAITING/BLOCKED state into RECOVERING then resume or fail honest",
      effects: ["reconcile_stale_state"],
      destructive: false,
      forbidden_aliases: ["pause", "cancel"],
    },
  };

export class LifecycleSemanticsError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "LifecycleSemanticsError";
  }
}

/**
 * Assert that an adapter/driver capability map does not alias forbidden ops.
 * Example: claiming pause by calling cancel → throws.
 */
export function assertNoForbiddenAlias(
  claimed: LifecycleOperation,
  implementedAs: LifecycleOperation,
): void {
  if (claimed === implementedAs) return;
  const contract = LIFECYCLE_CONTRACTS[claimed];
  if (contract.forbidden_aliases.includes(implementedAs)) {
    throw new LifecycleSemanticsError(
      "FORBIDDEN_ALIAS",
      `${claimed} must not be implemented as ${implementedAs}`,
    );
  }
}

/** Adapter capability declaration — honest about which ops are supported. */
export interface AdapterLifecycleCapabilities {
  adapter_id: string;
  supported: Partial<Record<LifecycleOperation, boolean>>;
  notes?: string[];
}

export function declareAdapterLifecycle(
  adapter_id: string,
  supported: Partial<Record<LifecycleOperation, boolean>>,
  notes: string[] = [],
): AdapterLifecycleCapabilities {
  return { adapter_id, supported: { ...supported }, notes };
}

export function isLifecycleSupported(
  caps: AdapterLifecycleCapabilities,
  op: LifecycleOperation,
): boolean {
  return caps.supported[op] === true;
}
