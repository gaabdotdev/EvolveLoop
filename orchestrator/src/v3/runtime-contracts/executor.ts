/**
 * V5.1 M03 — Runtime/Executor contract interface + stub implementation.
 * Core talks to ExecutorHandle — never branches on vendor IDs.
 */

import type { ProviderManifest } from "./types.js";
import type {
  AttemptLifecycleStatus,
  CapabilityId,
  ExecutorOperation,
  OperationResult,
} from "./types.js";

export interface ExecutorStartRequest {
  work_id: string;
  task_id: string;
  attempt_id: string;
  required_capabilities: readonly CapabilityId[];
  /** Opaque payload path / note — no secrets. */
  payload_ref?: string;
}

export interface ExecutorHandle {
  readonly executor_id: string;
  readonly manifest: ProviderManifest;

  discover(): OperationResult;
  describe(): OperationResult;
  healthCheck(): OperationResult;
  capabilities(): { ids: readonly CapabilityId[]; result: OperationResult };
  prepare(req: ExecutorStartRequest): OperationResult;
  /** Async start — returns quickly; does not wait for mission completion. */
  start(req: ExecutorStartRequest): OperationResult;
  invoke(req: ExecutorStartRequest): OperationResult;
  inspect(attempt_id: string): OperationResult;
  stream(attempt_id: string): OperationResult;
  readOutput(attempt_id: string): OperationResult;
  pause(attempt_id: string): OperationResult;
  cancel(attempt_id: string): OperationResult;
  terminate(attempt_id: string): OperationResult;
  resume(attempt_id: string): OperationResult;
  recover(attempt_id: string): OperationResult;
  detach(attempt_id: string): OperationResult;
  attach(attempt_id: string): OperationResult;
}

function unsupported(
  op: ExecutorOperation,
  executorId: string,
): OperationResult {
  return {
    kind: "OperationResult",
    operation: op,
    supported: false,
    accepted: false,
    completed: false,
    observed_state: "n/a",
    code: "unsupported",
    message: `${executorId} does not support ${op}`,
    limitations: ["Honest unsupported — not aliased to another operation"],
  };
}

function ok(
  op: ExecutorOperation,
  observed: AttemptLifecycleStatus | "n/a",
  message: string,
  partial?: Partial<OperationResult>,
): OperationResult {
  return {
    kind: "OperationResult",
    operation: op,
    supported: true,
    accepted: true,
    completed: true,
    observed_state: observed,
    code: "ok",
    message,
    limitations: [],
    ...partial,
  };
}

/**
 * In-process stub executor for async Attempt simulation.
 * Tracks per-attempt lifecycle without blocking on "mission" completion.
 */
export class StubExecutorHandle implements ExecutorHandle {
  readonly executor_id: string;
  readonly manifest: ProviderManifest;
  private readonly states = new Map<string, AttemptLifecycleStatus>();
  private readonly startedAt = new Map<string, number>();

  constructor(manifest: ProviderManifest) {
    this.manifest = manifest;
    this.executor_id = manifest.executor_id;
  }

  private supports(op: ExecutorOperation): boolean {
    return this.manifest.supported_operations.includes(op);
  }

  private gate(op: ExecutorOperation): OperationResult | null {
    if (!this.supports(op)) return unsupported(op, this.executor_id);
    return null;
  }

  discover(): OperationResult {
    const blocked = this.gate("discover");
    if (blocked) return blocked;
    return ok("discover", "n/a", this.executor_id);
  }

  describe(): OperationResult {
    const blocked = this.gate("describe");
    if (blocked) return blocked;
    return ok("describe", "n/a", this.manifest.display_name, {
      limitations: this.manifest.limitations,
    });
  }

  healthCheck(): OperationResult {
    const blocked = this.gate("healthCheck");
    if (blocked) return blocked;
    return ok("healthCheck", "n/a", "ready");
  }

  capabilities(): { ids: readonly CapabilityId[]; result: OperationResult } {
    const blocked = this.gate("capabilities");
    if (blocked) {
      return { ids: [], result: blocked };
    }
    return {
      ids: this.manifest.capabilities,
      result: ok("capabilities", "n/a", `${this.manifest.capabilities.length} caps`),
    };
  }

  prepare(req: ExecutorStartRequest): OperationResult {
    const blocked = this.gate("prepare");
    if (blocked) return blocked;
    this.states.set(req.attempt_id, "PREPARING");
    return ok("prepare", "PREPARING", "prepared", {
      completed: true,
    });
  }

  start(req: ExecutorStartRequest): OperationResult {
    const blocked = this.gate("start");
    if (blocked) return blocked;
    this.states.set(req.attempt_id, "RUNNING");
    this.startedAt.set(req.attempt_id, Date.now());
    // accepted quickly; completed=false until scheduler marks success
    return {
      kind: "OperationResult",
      operation: "start",
      supported: true,
      accepted: true,
      completed: false,
      observed_state: "RUNNING",
      code: "started",
      message: "attempt started asynchronously",
      limitations: ["Caller must poll inspect / scheduler tick — do not await mission"],
    };
  }

  invoke(req: ExecutorStartRequest): OperationResult {
    const blocked = this.gate("invoke");
    if (blocked) return blocked;
    return this.start(req);
  }

  inspect(attempt_id: string): OperationResult {
    const blocked = this.gate("inspect");
    if (blocked) return blocked;
    const state = this.states.get(attempt_id) ?? "UNKNOWN";
    return ok("inspect", state, state);
  }

  stream(attempt_id: string): OperationResult {
    void attempt_id;
    const blocked = this.gate("stream");
    if (blocked) return blocked;
    return ok("stream", this.states.get(attempt_id) ?? "n/a", "no stream buffer");
  }

  readOutput(attempt_id: string): OperationResult {
    void attempt_id;
    const blocked = this.gate("readOutput");
    if (blocked) return blocked;
    return ok("readOutput", this.states.get(attempt_id) ?? "n/a", "");
  }

  pause(attempt_id: string): OperationResult {
    const blocked = this.gate("pause");
    if (blocked) return blocked;
    const cur = this.states.get(attempt_id);
    if (cur !== "RUNNING" && cur !== "PAUSE_REQUESTED") {
      return {
        kind: "OperationResult",
        operation: "pause",
        supported: true,
        accepted: false,
        completed: false,
        observed_state: cur ?? "UNKNOWN",
        code: "not_running",
        message: "pause only from RUNNING",
        limitations: [],
      };
    }
    this.states.set(attempt_id, "PAUSE_REQUESTED");
    return {
      kind: "OperationResult",
      operation: "pause",
      supported: true,
      accepted: true,
      completed: false,
      observed_state: "PAUSE_REQUESTED",
      code: "pause_requested",
      message: "pause accepted — not yet paused",
      limitations: ["pause accepted ≠ paused"],
    };
  }

  /** Simulate cooperative pause completion (tests / stub only). */
  completePause(attempt_id: string): void {
    if (this.states.get(attempt_id) === "PAUSE_REQUESTED") {
      this.states.set(attempt_id, "PAUSED");
    }
  }

  cancel(attempt_id: string): OperationResult {
    const blocked = this.gate("cancel");
    if (blocked) return blocked;
    this.states.set(attempt_id, "CANCEL_REQUESTED");
    return {
      kind: "OperationResult",
      operation: "cancel",
      supported: true,
      accepted: true,
      completed: false,
      observed_state: "CANCEL_REQUESTED",
      code: "cancel_accepted",
      message: "cancel accepted — process may still be alive",
      limitations: ["cancel accepted ≠ process terminated"],
    };
  }

  /** Simulate terminate after cancel (stub). */
  completeCancel(attempt_id: string): void {
    this.states.set(attempt_id, "CANCELLED");
  }

  terminate(attempt_id: string): OperationResult {
    const blocked = this.gate("terminate");
    if (blocked) return blocked;
    this.states.set(attempt_id, "CANCELLED");
    return ok("terminate", "CANCELLED", "terminated");
  }

  resume(attempt_id: string): OperationResult {
    const blocked = this.gate("resume");
    if (blocked) return blocked;
    this.states.set(attempt_id, "RUNNING");
    return {
      kind: "OperationResult",
      operation: "resume",
      supported: true,
      accepted: true,
      completed: false,
      observed_state: "RUNNING",
      code: "resume_requested",
      message: "resume requested",
      limitations: ["resume requested ≠ resumed proven"],
    };
  }

  recover(attempt_id: string): OperationResult {
    const blocked = this.gate("recover");
    if (blocked) return blocked;
    this.states.set(attempt_id, "RECOVERY_REQUIRED");
    return ok("recover", "RECOVERY_REQUIRED", "marked for recovery");
  }

  detach(attempt_id: string): OperationResult {
    void attempt_id;
    const blocked = this.gate("detach");
    if (blocked) return blocked;
    return ok("detach", this.states.get(attempt_id) ?? "n/a", "detached");
  }

  attach(attempt_id: string): OperationResult {
    void attempt_id;
    const blocked = this.gate("attach");
    if (blocked) return blocked;
    return ok("attach", this.states.get(attempt_id) ?? "n/a", "attached");
  }

  /** Test helper: mark stub attempt succeeded without synchronous mission. */
  completeSuccess(attempt_id: string): void {
    this.states.set(attempt_id, "SUCCEEDED");
  }

  getObserved(attempt_id: string): AttemptLifecycleStatus | undefined {
    return this.states.get(attempt_id);
  }

  getStartedAt(attempt_id: string): number | undefined {
    return this.startedAt.get(attempt_id);
  }
}

export function createExecutorFromManifest(
  manifest: ProviderManifest,
): ExecutorHandle {
  return new StubExecutorHandle(manifest);
}
