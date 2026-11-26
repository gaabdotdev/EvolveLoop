/**
 * V5.1 M08A — Minimal persistence / reconciliation types.
 * Spec M08 §§1–3,7–8 (minimum slice). M08B handoff/memory/evidence out of scope.
 */

import type { AttemptStatus } from "../attempt/types.js";

/** Non-terminal Attempt statuses that recovery scan must examine. */
export const NON_TERMINAL_ATTEMPT_STATUSES: readonly AttemptStatus[] = [
  "PENDING",
  "BOUND",
  "RUNNING",
  "PAUSED",
] as const;

export function isTerminalAttemptStatus(status: AttemptStatus): boolean {
  return (
    status === "COMPLETED" ||
    status === "CANCELLED" ||
    status === "FAILED" ||
    status === "TIMED_OUT"
  );
}

export function isNonTerminalAttemptStatus(status: AttemptStatus): boolean {
  return !isTerminalAttemptStatus(status);
}

/**
 * Recovery classification for a non-terminal Attempt after startup scan.
 * Spec M08 §3: recovered | awaiting | unknown | lost | closed.
 */
export type RecoveryClass =
  | "recovered"
  | "awaiting"
  | "unknown"
  | "lost"
  | "closed";

/**
 * Partial-effect classification before retry (Spec M08 §7).
 */
export type PartialEffectClass =
  | "NO_EFFECT"
  | "PARTIAL_EFFECT"
  | "COMPLETED_UNCONFIRMED"
  | "UNKNOWN_EFFECT";

/** Minimal checkpoint referenced by a successor Attempt. */
export interface AttemptCheckpoint {
  kind: "AttemptCheckpoint";
  checkpoint_id: string;
  attempt_id: string;
  work_id: string;
  task_id: string;
  /** Monotonic sequence within the Attempt. */
  seq: number;
  prompt_path?: string;
  stdio_offset?: number;
  last_heartbeat_at?: string;
  summary?: string;
  created_at: string;
}

/** Canonical Attempt row for M08A graph (extends M01 AttemptRecord fields). */
export interface CanonicalAttempt {
  kind: "CanonicalAttempt";
  attempt_id: string;
  work_id: string;
  task_id: string;
  status: AttemptStatus;
  process_session_id?: string;
  executor_id?: string;
  idempotency_key?: string;
  /** Explicit link to previous Attempt (retry / resume). */
  previous_attempt_id?: string;
  checkpoint_id?: string;
  recovery_class?: RecoveryClass;
  partial_effect?: PartialEffectClass;
  created_at: string;
  updated_at: string;
  last_heartbeat_at?: string;
  limitations: string[];
}

export interface CanonicalTask {
  kind: "CanonicalTask";
  task_id: string;
  work_id: string;
  status: "open" | "closed";
  created_at: string;
  updated_at: string;
}

export interface CanonicalSessionRef {
  kind: "CanonicalSessionRef";
  session_id: string;
  work_id: string;
  task_id: string;
  /** Optional OS identity — never treated as proof of ownership alone. */
  pid?: number;
  starttime?: string;
  status?: string;
}

/**
 * Canonical Work graph: Work ↔ Task ↔ Attempt ↔ ProcessSession.
 * Stable IDs; sequence monotonic per work for event ordering.
 */
export interface CanonicalWorkGraph {
  kind: "CanonicalWorkGraph";
  work_id: string;
  /** Work remains open unless explicitly closed — timeout must NOT auto-close. */
  work_status: "open" | "closed";
  tasks: CanonicalTask[];
  attempts: CanonicalAttempt[];
  sessions: CanonicalSessionRef[];
  sequence: number;
  created_at: string;
  updated_at: string;
}

export interface RecoveryDecision {
  kind: "RecoveryDecision";
  decision_id: string;
  work_id: string;
  task_id: string;
  attempt_id: string;
  recovery_class: RecoveryClass;
  partial_effect: PartialEffectClass;
  /** True only when process probe confirmed live + identity match. */
  process_confirmed_live: boolean;
  reason: string;
  /** Explicit: recovery never auto-closes Work. */
  work_auto_closed: false;
  at: string;
  limitations: string[];
}

export interface RecoveryScanReport {
  kind: "RecoveryScanReport";
  scanned_at: string;
  work_ids: string[];
  non_terminal_examined: number;
  decisions: RecoveryDecision[];
  /** Partial write intents still open (work-open + attempt-persist). */
  pending_write_intents: string[];
  notes: string[];
}

export interface RecoveryDiagnosticReport {
  kind: "RecoveryDiagnosticReport";
  at: string;
  /** Works without needing Agent Runtime. */
  runtime_required: false;
  graphs: CanonicalWorkGraph[];
  scan: RecoveryScanReport;
  open_works: string[];
  decisions_persisted: number;
}

/** Steps for Attempt persist intent (mirrors WorkOpen reconciler pattern). */
export type AttemptPersistStepName =
  | "attempt_row"
  | "session_bind"
  | "graph_index"
  | "decision_log";
