/**
 * V5.1 M08A — Register Work/Task/Attempt/Session into canonical graph with idempotency.
 */

import { CanonicalWorkStore, newAttemptId } from "./canonical-store.js";
import { PersistWriteIntentStore } from "./write-reconciler.js";
import type { CanonicalAttempt, CanonicalSessionRef } from "./types.js";
import type { AttemptStatus } from "../attempt/types.js";

function nowIso(override?: string): string {
  return override ?? new Date().toISOString();
}

export interface RegisterAttemptInput {
  work_id: string;
  task_id: string;
  idempotency_key: string;
  attempt_id?: string;
  process_session_id?: string;
  executor_id?: string;
  status?: AttemptStatus;
  session?: Omit<CanonicalSessionRef, "kind" | "work_id" | "task_id"> & {
    session_id: string;
  };
  previous_attempt_id?: string;
  checkpoint_id?: string;
  now?: string;
}

export type RegisterAttemptResult =
  | { status: "created"; attempt: CanonicalAttempt }
  | { status: "replay"; attempt: CanonicalAttempt };

/**
 * Idempotent registration of Attempt (+ optional session) into the canonical graph.
 * Uses PersistWriteIntentStore so crash mid-write is reconcilable.
 */
export function registerAttemptWithReconcile(
  store: CanonicalWorkStore,
  writeIntents: PersistWriteIntentStore,
  input: RegisterAttemptInput,
): RegisterAttemptResult {
  const priorIntent = writeIntents.load(input.work_id, input.idempotency_key);
  const existing = store.findByIdempotencyKey(input.work_id, input.idempotency_key);

  // Fully committed → pure replay.
  if (priorIntent?.status === "committed" && existing) {
    return { status: "replay", attempt: existing };
  }

  const intent = writeIntents.begin(input.work_id, input.idempotency_key, {
    attempt_id: input.attempt_id ?? existing?.attempt_id,
  });

  if (intent.status === "committed") {
    const again = store.findByIdempotencyKey(input.work_id, input.idempotency_key);
    if (again) return { status: "replay", attempt: again };
  }

  const ts = nowIso(input.now);
  const attemptId = input.attempt_id ?? existing?.attempt_id ?? newAttemptId();
  let created: CanonicalAttempt | undefined = existing;

  const done = writeIntents.reconcile(input.work_id, input.idempotency_key, {
    attempt_row: () => {
      store.openWork(input.work_id, ts);
      store.ensureTask(input.work_id, input.task_id, ts);
      created = store.upsertAttempt({
        kind: "CanonicalAttempt",
        attempt_id: attemptId,
        work_id: input.work_id,
        task_id: input.task_id,
        status: input.status ?? (input.process_session_id ? "BOUND" : "PENDING"),
        process_session_id: input.process_session_id,
        executor_id: input.executor_id,
        idempotency_key: input.idempotency_key,
        previous_attempt_id: input.previous_attempt_id,
        checkpoint_id: input.checkpoint_id,
        created_at: existing?.created_at ?? ts,
        updated_at: ts,
        limitations: existing?.limitations ?? [],
      });
    },
    session_bind: () => {
      if (!input.session && !input.process_session_id) return;
      const sessionId = input.session?.session_id ?? input.process_session_id!;
      store.upsertSession({
        kind: "CanonicalSessionRef",
        session_id: sessionId,
        work_id: input.work_id,
        task_id: input.task_id,
        pid: input.session?.pid,
        starttime: input.session?.starttime,
        status: input.session?.status,
      });
      const cur = store.getAttempt(input.work_id, attemptId);
      if (cur && !cur.process_session_id) {
        created = store.upsertAttempt({
          ...cur,
          process_session_id: sessionId,
          status: "BOUND",
          updated_at: nowIso(input.now),
        });
      }
    },
    graph_index: () => {
      const g = store.load(input.work_id);
      if (!g) throw new Error("graph_missing_after_attempt_row");
    },
    decision_log: () => {
      /* registration is not a recovery decision */
    },
  });

  if (done.status !== "committed") {
    const partial = store.findByIdempotencyKey(input.work_id, input.idempotency_key);
    if (partial) return { status: "created", attempt: partial };
    throw new Error(`persist_write_incomplete:${done.status}`);
  }

  const final =
    created ?? store.findByIdempotencyKey(input.work_id, input.idempotency_key);
  if (!final) throw new Error("attempt_missing_after_commit");
  // Only "replay" when the write intent was already committed before this call.
  const wasCommitted = priorIntent?.status === "committed";
  return {
    status: wasCommitted ? "replay" : "created",
    attempt: final,
  };
}
