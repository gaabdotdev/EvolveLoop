/**
 * V5.1 M01 — Attempt identity + Process Session bind invariants.
 * Canonical persistence target: StateDb attempts table (ADR-V51-002).
 */

export type AttemptStatus =
  | "PENDING"
  | "BOUND"
  | "RUNNING"
  | "PAUSED"
  | "CANCELLED"
  | "TIMED_OUT"
  | "COMPLETED"
  | "FAILED";

export interface AttemptRecord {
  kind: "AttemptRecord";
  attempt_id: string;
  work_id: string;
  task_id: string;
  status: AttemptStatus;
  process_session_id?: string;
  executor_id?: string;
  idempotency_key?: string;
  created_at: string;
  updated_at: string;
  last_heartbeat_at?: string;
  limitations: string[];
}

export interface BindAttemptInput {
  work_id: string;
  task_id: string;
  process_session_id: string;
  /** Must match ProcessSessionRecord.work_id / task_id. */
  session_work_id: string;
  session_task_id: string;
  /** Session must exist in the store snapshot provided by caller. */
  session_exists: boolean;
  executor_id?: string;
  idempotency_key?: string;
  attempt_id?: string;
  now?: string;
}

export type BindAttemptResult =
  | { status: "created"; attempt: AttemptRecord }
  | { status: "replay"; attempt: AttemptRecord }
  | { status: "rejected"; code: string; message: string };
