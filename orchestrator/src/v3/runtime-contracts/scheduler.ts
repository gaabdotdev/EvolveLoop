/**
 * V5.1 M03 — Canonical Attempt scheduler.
 *
 * Queues Attempts (not synchronous monolithic missions).
 * Integrates persistence-min for durable attempt_id; selection via ProviderRegistry.
 * Task-level readiness remains v3/parallel (ADR-V51-004); this schedules Attempts.
 */

import {
  registerAttemptWithReconcile,
  type CanonicalWorkStore,
  type PersistWriteIntentStore,
} from "../persistence-min/index.js";
import { newAttemptId } from "../persistence-min/canonical-store.js";
import { checkBudget, emptyBudget, makeHeartbeat, progressSnapshot } from "./budget.js";
import type { ProviderRegistry } from "./discovery.js";
import type { ExecutorHandle } from "./executor.js";
import { createExecutorFromManifest } from "./executor.js";
import { canTransition, transitionLifecycle } from "./lifecycle.js";
import type {
  AttemptBudget,
  AttemptLifecycleStatus,
  CapabilityId,
  ExecutorSelectionDecision,
  HeartbeatSignal,
  ProgressSnapshot,
} from "./types.js";
import { lifecycleToPersistStatus } from "./types.js";

export interface SchedulerPolicy {
  /** Max concurrent RUNNING Attempts globally. */
  max_concurrent_attempts: number;
  /** Max RUNNING Attempts per work_id. */
  max_per_work?: number;
  /** Default time budget for new Attempts (ms). */
  default_time_ms_limit?: number;
}

export const DEFAULT_SCHEDULER_POLICY: SchedulerPolicy = {
  max_concurrent_attempts: 2,
  max_per_work: 1,
  default_time_ms_limit: 60_000,
};

export interface EnqueueAttemptInput {
  work_id: string;
  task_id: string;
  required_capabilities: readonly CapabilityId[];
  idempotency_key: string;
  /** Continuity: do not switch executor mid-Work. */
  bound_executor_id?: string;
  consent_ok?: boolean;
  policy_authorized_executor_ids?: readonly string[];
  budget?: Partial<AttemptBudget>;
  payload_ref?: string;
  now?: string;
}

export interface ScheduledAttempt {
  attempt_id: string;
  work_id: string;
  task_id: string;
  executor_id: string;
  lifecycle: AttemptLifecycleStatus;
  idempotency_key: string;
  required_capabilities: readonly CapabilityId[];
  budget: AttemptBudget;
  selection: ExecutorSelectionDecision;
  created_at: string;
  updated_at: string;
  last_heartbeat_at?: string;
  payload_ref?: string;
  queue_seq: number;
}

export interface StartAttemptResult {
  kind: "StartAttemptResult";
  /** Persisted id returned immediately — Core does not await mission. */
  attempt_id: string;
  lifecycle: AttemptLifecycleStatus;
  executor_id: string;
  selection: ExecutorSelectionDecision;
  persisted: true;
  async: true;
}

export interface SchedulerTickResult {
  kind: "SchedulerTickResult";
  started: string[];
  heartbeats: string[];
  completed: string[];
  timed_out: string[];
  deferred: string[];
  progress: ProgressSnapshot[];
}

export class CanonicalAttemptScheduler {
  private readonly queue: ScheduledAttempt[] = [];
  private readonly byId = new Map<string, ScheduledAttempt>();
  private readonly executors = new Map<string, ExecutorHandle>();
  private readonly startedAtMs = new Map<string, number>();
  private seq = 0;
  private readonly policy: SchedulerPolicy;

  constructor(
    private readonly store: CanonicalWorkStore,
    private readonly writeIntents: PersistWriteIntentStore,
    private readonly registry: ProviderRegistry,
    policy: Partial<SchedulerPolicy> = {},
  ) {
    this.policy = { ...DEFAULT_SCHEDULER_POLICY, ...policy };
  }

  getExecutor(executorId: string): ExecutorHandle | undefined {
    return this.executors.get(executorId);
  }

  /** Ensure handle exists for a registered manifest. */
  private ensureExecutor(executorId: string): ExecutorHandle | undefined {
    let h = this.executors.get(executorId);
    if (h) return h;
    const m = this.registry.get(executorId);
    if (!m) return undefined;
    h = createExecutorFromManifest(m);
    this.executors.set(executorId, h);
    return h;
  }

  listQueue(): ScheduledAttempt[] {
    return [...this.queue];
  }

  getAttempt(attemptId: string): ScheduledAttempt | undefined {
    return this.byId.get(attemptId);
  }

  /**
   * Create + persist Attempt (CREATED), enqueue for async start.
   * Returns attempt_id immediately — never runs a monolithic sync mission.
   */
  startAttempt(input: EnqueueAttemptInput): StartAttemptResult | { error: string; selection: ExecutorSelectionDecision } {
    const selection = this.registry.selectExecutor({
      work_id: input.work_id,
      task_id: input.task_id,
      required_capabilities: input.required_capabilities,
      bound_executor_id: input.bound_executor_id,
      consent_ok: input.consent_ok ?? true,
      policy_authorized_executor_ids: input.policy_authorized_executor_ids,
      budget_ok: true,
    });

    if (!selection.selected_executor_id) {
      return { error: selection.reason, selection };
    }

    const existing = this.store.findByIdempotencyKey(
      input.work_id,
      input.idempotency_key,
    );
    const attemptId = existing?.attempt_id ?? newAttemptId();
    const ts = input.now ?? new Date().toISOString();

    const registered = registerAttemptWithReconcile(this.store, this.writeIntents, {
      work_id: input.work_id,
      task_id: input.task_id,
      idempotency_key: input.idempotency_key,
      attempt_id: attemptId,
      executor_id: selection.selected_executor_id,
      status: lifecycleToPersistStatus("CREATED"),
      now: ts,
    });

    if (this.byId.has(registered.attempt.attempt_id)) {
      const cur = this.byId.get(registered.attempt.attempt_id)!;
      return {
        kind: "StartAttemptResult",
        attempt_id: cur.attempt_id,
        lifecycle: cur.lifecycle,
        executor_id: cur.executor_id,
        selection,
        persisted: true,
        async: true,
      };
    }

    this.seq += 1;
    const scheduled: ScheduledAttempt = {
      attempt_id: registered.attempt.attempt_id,
      work_id: input.work_id,
      task_id: input.task_id,
      executor_id: selection.selected_executor_id,
      lifecycle: "CREATED",
      idempotency_key: input.idempotency_key,
      required_capabilities: input.required_capabilities,
      budget: emptyBudget({
        time_ms_limit: this.policy.default_time_ms_limit,
        ...input.budget,
      }),
      selection,
      created_at: ts,
      updated_at: ts,
      payload_ref: input.payload_ref,
      queue_seq: this.seq,
    };

    this.byId.set(scheduled.attempt_id, scheduled);
    this.queue.push(scheduled);
    this.ensureExecutor(selection.selected_executor_id);

    return {
      kind: "StartAttemptResult",
      attempt_id: scheduled.attempt_id,
      lifecycle: "CREATED",
      executor_id: selection.selected_executor_id,
      selection,
      persisted: true,
      async: true,
    };
  }

  private runningCount(): number {
    return [...this.byId.values()].filter((a) => a.lifecycle === "RUNNING").length;
  }

  private runningForWork(workId: string): number {
    return [...this.byId.values()].filter(
      (a) => a.work_id === workId && a.lifecycle === "RUNNING",
    ).length;
  }

  private persistLifecycle(a: ScheduledAttempt, next: AttemptLifecycleStatus, now?: string): void {
    const tr = transitionLifecycle(a.lifecycle, next);
    if (!tr.ok) {
      throw new Error(tr.message);
    }
    a.lifecycle = next;
    a.updated_at = now ?? new Date().toISOString();
    this.store.updateAttemptStatus(
      a.work_id,
      a.attempt_id,
      lifecycleToPersistStatus(next),
      undefined,
      a.updated_at,
    );
  }

  /**
   * Advance queue: prepare+start eligible Attempts, emit heartbeats, enforce budgets.
   * Starvation avoidance: FIFO by queue_seq among CREATED.
   */
  tick(nowMs: number = Date.now()): SchedulerTickResult {
    const started: string[] = [];
    const heartbeats: string[] = [];
    const completed: string[] = [];
    const timed_out: string[] = [];
    const deferred: string[] = [];
    const progress: ProgressSnapshot[] = [];

    const pending = this.queue
      .filter((a) => a.lifecycle === "CREATED")
      .sort((a, b) => a.queue_seq - b.queue_seq);

    for (const a of pending) {
      if (this.runningCount() >= this.policy.max_concurrent_attempts) {
        deferred.push(a.attempt_id);
        continue;
      }
      if (
        this.policy.max_per_work != null &&
        this.runningForWork(a.work_id) >= this.policy.max_per_work
      ) {
        deferred.push(a.attempt_id);
        continue;
      }

      const exec = this.ensureExecutor(a.executor_id);
      if (!exec) {
        this.persistLifecycle(a, "FAILED");
        continue;
      }

      this.persistLifecycle(a, "PREPARING");
      exec.prepare({
        work_id: a.work_id,
        task_id: a.task_id,
        attempt_id: a.attempt_id,
        required_capabilities: a.required_capabilities,
        payload_ref: a.payload_ref,
      });

      const startRes = exec.start({
        work_id: a.work_id,
        task_id: a.task_id,
        attempt_id: a.attempt_id,
        required_capabilities: a.required_capabilities,
        payload_ref: a.payload_ref,
      });

      if (!startRes.accepted) {
        this.persistLifecycle(a, "FAILED");
        continue;
      }

      this.persistLifecycle(a, "RUNNING");
      this.startedAtMs.set(a.attempt_id, nowMs);
      started.push(a.attempt_id);
    }

    for (const a of this.byId.values()) {
      if (a.lifecycle !== "RUNNING" && a.lifecycle !== "PAUSE_REQUESTED") continue;

      const hb = makeHeartbeat(a.attempt_id, "core", {
        process_alive: true,
        at: new Date(nowMs).toISOString(),
      });
      this.recordHeartbeat(a.attempt_id, hb, nowMs);
      heartbeats.push(a.attempt_id);

      const exhaustion = checkBudget(a.budget);
      if (exhaustion.exhausted) {
        // Explicit transition + leave Work open (persistence-min rule).
        if (canTransition(a.lifecycle, "TIMED_OUT")) {
          this.persistLifecycle(a, "TIMED_OUT");
          timed_out.push(a.attempt_id);
          const exec = this.executors.get(a.executor_id);
          exec?.cancel(a.attempt_id);
        }
      }

      // Stub completion observation — real adapters report via inspect.
      const exec = this.executors.get(a.executor_id);
      const observed = exec?.inspect(a.attempt_id).observed_state;
      if (observed === "SUCCEEDED" && canTransition(a.lifecycle, "SUCCEEDED")) {
        this.persistLifecycle(a, "SUCCEEDED");
        completed.push(a.attempt_id);
      } else if (observed === "CANCELLED" && canTransition(a.lifecycle, "CANCELLED")) {
        this.persistLifecycle(a, "CANCELLED");
        completed.push(a.attempt_id);
      } else if (observed === "PAUSED" && canTransition(a.lifecycle, "PAUSED")) {
        this.persistLifecycle(a, "PAUSED");
      }

      progress.push(
        progressSnapshot({
          attempt_id: a.attempt_id,
          lifecycle: a.lifecycle,
          budget: a.budget,
          last_heartbeat_at: a.last_heartbeat_at,
        }),
      );
    }

    return {
      kind: "SchedulerTickResult",
      started,
      heartbeats,
      completed,
      timed_out,
      deferred,
      progress,
    };
  }

  recordHeartbeat(
    attemptId: string,
    signal: HeartbeatSignal,
    nowMs: number = Date.now(),
  ): void {
    const a = this.byId.get(attemptId);
    if (!a) return;
    const started = this.startedAtMs.get(attemptId) ?? nowMs;
    // Budget time is always scheduler-clock based (nowMs − start), never wall-clock skew.
    a.budget = {
      ...a.budget,
      time_ms_used: Math.max(0, nowMs - started),
    };
    a.last_heartbeat_at = signal.at;
    a.updated_at = signal.at;
    this.store.updateAttemptStatus(
      a.work_id,
      a.attempt_id,
      lifecycleToPersistStatus(a.lifecycle),
      { last_heartbeat_at: signal.at },
      signal.at,
    );
    // Also stamp heartbeat on canonical row when store supports it via upsert.
    const cur = this.store.getAttempt(a.work_id, a.attempt_id);
    if (cur) {
      this.store.upsertAttempt({
        ...cur,
        last_heartbeat_at: signal.at,
        updated_at: signal.at,
      });
    }
  }

  requestCancel(attemptId: string): { accepted: boolean; observed_state: AttemptLifecycleStatus | "missing" } {
    const a = this.byId.get(attemptId);
    if (!a) return { accepted: false, observed_state: "missing" };
    if (!canTransition(a.lifecycle, "CANCEL_REQUESTED") && a.lifecycle !== "CANCEL_REQUESTED") {
      return { accepted: false, observed_state: a.lifecycle };
    }
    if (a.lifecycle !== "CANCEL_REQUESTED" && a.lifecycle !== "CANCELLED") {
      this.persistLifecycle(a, "CANCEL_REQUESTED");
    }
    const exec = this.executors.get(a.executor_id);
    const res = exec?.cancel(attemptId);
    return {
      accepted: res?.accepted ?? true,
      observed_state: a.lifecycle,
    };
  }

  /**
   * Mark stub attempt success (tests) — production uses adapter inspect.
   */
  markSucceeded(attemptId: string): void {
    const a = this.byId.get(attemptId);
    if (!a) return;
    const exec = this.executors.get(a.executor_id);
    if (exec && "completeSuccess" in exec) {
      (exec as { completeSuccess(id: string): void }).completeSuccess(attemptId);
    }
  }
}
