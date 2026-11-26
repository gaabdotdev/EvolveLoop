/**
 * Attempt + Process Session bind — unique invariants + idempotency (V5.1 M01).
 */

import { randomUUID } from "node:crypto";
import type { AttemptRecord, BindAttemptInput, BindAttemptResult } from "./types.js";

export class AttemptBindError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AttemptBindError";
  }
}

export interface AttemptStorePort {
  getById(attemptId: string): AttemptRecord | undefined;
  findByIdempotencyKey(workId: string, key: string): AttemptRecord | undefined;
  /** Attempts already bound to this process session. */
  findByProcessSession(sessionId: string): AttemptRecord[];
  upsert(attempt: AttemptRecord): AttemptRecord;
}

function nowIso(override?: string): string {
  return override ?? new Date().toISOString();
}

/**
 * Validate + create/bind Attempt to a Process Session.
 * Rejects: missing session, session belonging to another Work/Task,
 * session already bound to a different live Attempt (unless idempotent replay).
 */
export function createAndBindAttempt(
  store: AttemptStorePort,
  input: BindAttemptInput,
): BindAttemptResult {
  if (input.idempotency_key) {
    const existing = store.findByIdempotencyKey(input.work_id, input.idempotency_key);
    if (existing) {
      return { status: "replay", attempt: existing };
    }
  }

  if (!input.session_exists) {
    return {
      status: "rejected",
      code: "SESSION_NOT_FOUND",
      message: `process session '${input.process_session_id}' does not exist`,
    };
  }

  if (input.session_work_id !== input.work_id) {
    return {
      status: "rejected",
      code: "SESSION_WORK_MISMATCH",
      message: `session work_id '${input.session_work_id}' ≠ attempt work_id '${input.work_id}'`,
    };
  }

  if (input.session_task_id !== input.task_id) {
    return {
      status: "rejected",
      code: "SESSION_TASK_MISMATCH",
      message: `session task_id '${input.session_task_id}' ≠ attempt task_id '${input.task_id}'`,
    };
  }

  const bound = store.findByProcessSession(input.process_session_id);
  const live = bound.filter(
    (a) => a.status !== "COMPLETED" && a.status !== "CANCELLED" && a.status !== "FAILED",
  );
  if (live.length > 0) {
    const other = live[0]!;
    if (
      input.idempotency_key &&
      other.idempotency_key === input.idempotency_key &&
      other.work_id === input.work_id &&
      other.task_id === input.task_id
    ) {
      return { status: "replay", attempt: other };
    }
    return {
      status: "rejected",
      code: "SESSION_ALREADY_BOUND",
      message: `session '${input.process_session_id}' already bound to attempt '${other.attempt_id}'`,
    };
  }

  const ts = nowIso(input.now);
  const attempt: AttemptRecord = {
    kind: "AttemptRecord",
    attempt_id: input.attempt_id ?? `att-${randomUUID()}`,
    work_id: input.work_id,
    task_id: input.task_id,
    status: "BOUND",
    process_session_id: input.process_session_id,
    executor_id: input.executor_id,
    idempotency_key: input.idempotency_key,
    created_at: ts,
    updated_at: ts,
    limitations: [],
  };
  store.upsert(attempt);
  return { status: "created", attempt };
}

/** In-memory store for unit tests and local reconciler scaffolding. */
export class MemoryAttemptStore implements AttemptStorePort {
  private readonly byId = new Map<string, AttemptRecord>();

  getById(attemptId: string): AttemptRecord | undefined {
    return this.byId.get(attemptId);
  }

  findByIdempotencyKey(workId: string, key: string): AttemptRecord | undefined {
    for (const a of this.byId.values()) {
      if (a.work_id === workId && a.idempotency_key === key) return a;
    }
    return undefined;
  }

  findByProcessSession(sessionId: string): AttemptRecord[] {
    return [...this.byId.values()].filter((a) => a.process_session_id === sessionId);
  }

  upsert(attempt: AttemptRecord): AttemptRecord {
    this.byId.set(attempt.attempt_id, { ...attempt });
    return attempt;
  }

  all(): AttemptRecord[] {
    return [...this.byId.values()];
  }
}
