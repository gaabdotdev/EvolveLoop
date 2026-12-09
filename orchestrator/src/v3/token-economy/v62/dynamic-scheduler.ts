/**
 * EvolveLoop V6.2 — M03: Dynamic Worker Scheduler, Economic Delegation Gate
 * & Adaptive Stopping Engine.
 *
 * Reuses `BackpressureController` from `parallel/backpressure.ts` and adds:
 * - Economic Delegation Gate (single-agent vs multi-agent cost/overhead analysis)
 * - File-ownership conflict detection for safe parallelism
 * - Adaptive Stopping Engine (stops cleanly on acceptance or caps → BLOCKED/INCONCLUSIVE)
 * - Worker lifecycle tracking (CREATED → INITIALIZING → ACTIVE → SUBMITTED → VERIFYING → COMPLETED|RECOVERING|BLOCKED)
 */

import {
  BackpressureController,
  type BackpressureSignal,
} from "../../parallel/backpressure.js";

export type WorkerLifecycleState =
  | "CREATED"
  | "INITIALIZING"
  | "ACTIVE"
  | "SUBMITTED"
  | "VERIFYING"
  | "COMPLETED"
  | "RECOVERING"
  | "BLOCKED";

export interface SchedulableTask {
  task_id: string;
  description: string;
  estimated_tokens: number;
  owned_files: string[];
  dependencies: string[];
  complexity: number;
}

export interface DelegationGateDecision {
  delegate_multi_agent: boolean;
  recommended_workers: number;
  single_agent_estimated_tokens: number;
  multi_agent_estimated_tokens: number;
  coordination_overhead_tokens: number;
  reason: string;
}

export interface AdaptiveStopInput {
  all_criteria_satisfied: boolean;
  deterministic_checks_passed: boolean;
  ai_verification_passed: boolean;
  attempts_used: number;
  max_attempts: number;
  tokens_used: number;
  max_tokens: number;
  elapsed_ms: number;
  max_wall_time_ms: number;
  consecutive_no_progress: number;
  max_no_progress?: number;
}

export interface AdaptiveStopDecision {
  should_stop: boolean;
  terminal_state: "COMPLETED" | "BLOCKED" | "INCONCLUSIVE" | "CONTINUE";
  reason: string;
}

export interface ManagedWorkerRecord {
  worker_id: string;
  task_id: string;
  state: WorkerLifecycleState;
  owned_files: string[];
  depth: number;
  created_at: string;
  last_heartbeat_at: string;
}

const COORDINATION_OVERHEAD_PER_WORKER = 650;
const MIN_TASK_TOKENS_FOR_DELEGATION = 900;

/**
 * Economic Delegation Gate: decides deterministically whether splitting across
 * multiple workers beats single-agent execution after accounting for coordination
 * and context duplication overhead.
 */
export function evaluateEconomicDelegation(input: {
  tasks: SchedulableTask[];
  available_worker_slots: number;
  max_delegation_depth?: number;
  current_depth?: number;
}): DelegationGateDecision {
  const maxDepth = input.max_delegation_depth ?? 1;
  const depth = input.current_depth ?? 0;
  const singleTotal = input.tasks.reduce((s, t) => s + t.estimated_tokens, 0);

  if (depth >= maxDepth) {
    return {
      delegate_multi_agent: false,
      recommended_workers: 1,
      single_agent_estimated_tokens: singleTotal,
      multi_agent_estimated_tokens: singleTotal,
      coordination_overhead_tokens: 0,
      reason: `delegation_depth_limit_reached:${depth}/${maxDepth}`,
    };
  }

  if (input.tasks.length <= 1 || input.available_worker_slots <= 1) {
    return {
      delegate_multi_agent: false,
      recommended_workers: 1,
      single_agent_estimated_tokens: singleTotal,
      multi_agent_estimated_tokens: singleTotal,
      coordination_overhead_tokens: 0,
      reason: "single_task_or_single_slot",
    };
  }

  // Count independent tasks (no shared owned_files, no dependency between them)
  const independentBatches = countIndependentParallelTasks(input.tasks);
  if (independentBatches <= 1) {
    return {
      delegate_multi_agent: false,
      recommended_workers: 1,
      single_agent_estimated_tokens: singleTotal,
      multi_agent_estimated_tokens: singleTotal,
      coordination_overhead_tokens: 0,
      reason: "tasks_coupled_by_dependencies_or_file_ownership",
    };
  }

  // Avoid delegating trivial microtasks where overhead dominates
  const avgTaskTokens = singleTotal / input.tasks.length;
  if (avgTaskTokens < MIN_TASK_TOKENS_FOR_DELEGATION) {
    const overhead =
      Math.min(independentBatches, input.available_worker_slots) *
      COORDINATION_OVERHEAD_PER_WORKER;
    return {
      delegate_multi_agent: false,
      recommended_workers: 1,
      single_agent_estimated_tokens: singleTotal,
      multi_agent_estimated_tokens: singleTotal + overhead,
      coordination_overhead_tokens: overhead,
      reason: `microtasks_overhead_exceeds_benefit:avg_tokens=${Math.round(avgTaskTokens)}`,
    };
  }

  const workers = Math.min(independentBatches, input.available_worker_slots);
  const overhead = (workers - 1) * COORDINATION_OVERHEAD_PER_WORKER;
  const multiTotal = singleTotal + overhead;

  // Allow multi-agent when overhead <= 30% of total work and parallelism >= 2
  if (overhead > singleTotal * 0.3) {
    return {
      delegate_multi_agent: false,
      recommended_workers: 1,
      single_agent_estimated_tokens: singleTotal,
      multi_agent_estimated_tokens: multiTotal,
      coordination_overhead_tokens: overhead,
      reason: `coordination_overhead_too_high:${overhead}/${singleTotal}`,
    };
  }

  return {
    delegate_multi_agent: true,
    recommended_workers: workers,
    single_agent_estimated_tokens: singleTotal,
    multi_agent_estimated_tokens: multiTotal,
    coordination_overhead_tokens: overhead,
    reason: `parallel_gain_justified:workers=${workers},independent=${independentBatches}`,
  };
}

export function countIndependentParallelTasks(
  tasks: SchedulableTask[],
): number {
  const taskIds = new Set(tasks.map((t) => t.task_id));
  const usedFiles = new Set<string>();
  let independent = 0;

  for (const t of tasks) {
    const hasInternalDep = t.dependencies.some((d) => taskIds.has(d));
    if (hasInternalDep) continue;
    const conflict = t.owned_files.some((f) => usedFiles.has(f));
    if (conflict) continue;
    for (const f of t.owned_files) usedFiles.add(f);
    independent += 1;
  }
  return Math.max(1, independent);
}

/**
 * Adaptive Stopping Engine: stops cleanly when verified OR when caps hit.
 * Never produces false success.
 */
export function evaluateAdaptiveStop(
  input: AdaptiveStopInput,
): AdaptiveStopDecision {
  if (
    input.all_criteria_satisfied &&
    input.deterministic_checks_passed &&
    input.ai_verification_passed
  ) {
    return {
      should_stop: true,
      terminal_state: "COMPLETED",
      reason: "all_criteria_and_mandatory_verifications_passed",
    };
  }

  if (input.attempts_used >= input.max_attempts) {
    return {
      should_stop: true,
      terminal_state: "BLOCKED",
      reason: `max_attempts_reached:${input.attempts_used}/${input.max_attempts}`,
    };
  }

  if (input.tokens_used >= input.max_tokens) {
    return {
      should_stop: true,
      terminal_state: "BLOCKED",
      reason: `token_budget_exhausted:${input.tokens_used}/${input.max_tokens}`,
    };
  }

  if (input.elapsed_ms >= input.max_wall_time_ms) {
    return {
      should_stop: true,
      terminal_state: "BLOCKED",
      reason: `wall_time_exhausted:${input.elapsed_ms}ms/${input.max_wall_time_ms}ms`,
    };
  }

  const noProgressCap = input.max_no_progress ?? 2;
  if (input.consecutive_no_progress >= noProgressCap) {
    return {
      should_stop: true,
      terminal_state: "INCONCLUSIVE",
      reason: `stalled_without_progress:${input.consecutive_no_progress}/${noProgressCap}`,
    };
  }

  return {
    should_stop: false,
    terminal_state: "CONTINUE",
    reason: "within_budget_and_criteria_pending",
  };
}

export class DynamicWorkerScheduler {
  private readonly backpressure: BackpressureController;
  private readonly workers = new Map<string, ManagedWorkerRecord>();
  private seq = 0;

  constructor(opts: { floor?: number; ceiling: number; initial?: number }) {
    this.backpressure = new BackpressureController({
      floor: opts.floor ?? 1,
      ceiling: opts.ceiling,
      initial: opts.initial ?? opts.ceiling,
    });
  }

  observeHostPressure(signal: BackpressureSignal): number {
    return this.backpressure.observe(signal).max_in_progress;
  }

  getMaxConcurrentWorkers(): number {
    return this.backpressure.getState().max_in_progress;
  }

  spawnWorker(input: {
    task_id: string;
    owned_files: string[];
    depth?: number;
  }): ManagedWorkerRecord {
    const active = this.listActive();
    if (active.length >= this.getMaxConcurrentWorkers()) {
      throw new Error(
        `Worker backpressure limit reached (${active.length}/${this.getMaxConcurrentWorkers()})`,
      );
    }
    // Check file ownership collision against active workers
    const locked = new Set(active.flatMap((w) => w.owned_files));
    const conflict = input.owned_files.find((f) => locked.has(f));
    if (conflict) {
      throw new Error(`File ownership conflict on active worker: ${conflict}`);
    }

    this.seq += 1;
    const now = new Date().toISOString();
    const rec: ManagedWorkerRecord = {
      worker_id: `wrk_${this.seq}`,
      task_id: input.task_id,
      state: "CREATED",
      owned_files: [...input.owned_files],
      depth: input.depth ?? 1,
      created_at: now,
      last_heartbeat_at: now,
    };
    this.workers.set(rec.worker_id, rec);
    return rec;
  }

  transition(workerId: string, nextState: WorkerLifecycleState): void {
    const w = this.workers.get(workerId);
    if (!w) throw new Error(`Worker not found: ${workerId}`);
    w.state = nextState;
    w.last_heartbeat_at = new Date().toISOString();
  }

  listAll(): ManagedWorkerRecord[] {
    return Array.from(this.workers.values());
  }

  listActive(): ManagedWorkerRecord[] {
    return this.listAll().filter(
      (w) =>
        w.state === "CREATED" ||
        w.state === "INITIALIZING" ||
        w.state === "ACTIVE" ||
        w.state === "SUBMITTED" ||
        w.state === "VERIFYING",
    );
  }
}
