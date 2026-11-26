/**
 * V5.1 M08A — Minimal checkpoint + successor Attempt (Spec M08 §7).
 * Full handoff package / continuity memory = M08B.
 */

import { existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AttemptStatus } from "../attempt/types.js";
import {
  CanonicalWorkStore,
  newAttemptId,
  newCheckpointId,
} from "./canonical-store.js";
import type { AttemptCheckpoint, CanonicalAttempt } from "./types.js";

function nowIso(override?: string): string {
  return override ?? new Date().toISOString();
}

export class CheckpointError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "CheckpointError";
  }
}

export interface CreateCheckpointInput {
  work_id: string;
  attempt_id: string;
  prompt_path?: string;
  stdio_offset?: number;
  last_heartbeat_at?: string;
  summary?: string;
  now?: string;
}

/**
 * Persist a minimal checkpoint for an Attempt.
 * Files: `<checkpointsDir>/<work>/<attempt>/<checkpoint_id>.json`
 * Referenced from the Attempt row via `checkpoint_id`.
 */
export function createCheckpoint(
  store: CanonicalWorkStore,
  checkpointsDir: string,
  input: CreateCheckpointInput,
): AttemptCheckpoint {
  const att = store.getAttempt(input.work_id, input.attempt_id);
  if (!att) throw new CheckpointError("ATTEMPT_NOT_FOUND", input.attempt_id);

  const dir = join(checkpointsDir, input.work_id, input.attempt_id);
  mkdirSync(dir, { recursive: true });
  let seq = 0;
  if (existsSync(dir)) {
    seq = readdirSync(dir).filter((f) => f.endsWith(".json")).length;
  }

  const ts = nowIso(input.now);
  const cp: AttemptCheckpoint = {
    kind: "AttemptCheckpoint",
    checkpoint_id: newCheckpointId(),
    attempt_id: input.attempt_id,
    work_id: input.work_id,
    task_id: att.task_id,
    seq,
    prompt_path: input.prompt_path,
    stdio_offset: input.stdio_offset,
    last_heartbeat_at: input.last_heartbeat_at ?? att.last_heartbeat_at,
    summary: input.summary,
    created_at: ts,
  };

  const path = join(dir, `${cp.checkpoint_id}.json`);
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(cp, null, 2));
  renameSync(tmp, path);

  store.upsertAttempt({
    ...att,
    checkpoint_id: cp.checkpoint_id,
    updated_at: ts,
  });

  return cp;
}

export interface SuccessorAttemptInput {
  work_id: string;
  previous_attempt_id: string;
  checkpoint_id: string;
  idempotency_key?: string;
  executor_id?: string;
  process_session_id?: string;
  now?: string;
}

/**
 * Create a new Attempt that explicitly references the previous Attempt + checkpoint.
 * Does not start execution; does not close Work.
 */
export function createSuccessorAttempt(
  store: CanonicalWorkStore,
  input: SuccessorAttemptInput,
): CanonicalAttempt {
  if (input.idempotency_key) {
    const replay = store.findByIdempotencyKey(input.work_id, input.idempotency_key);
    if (replay) return replay;
  }

  const prev = store.getAttempt(input.work_id, input.previous_attempt_id);
  if (!prev) {
    throw new CheckpointError("PREVIOUS_ATTEMPT_NOT_FOUND", input.previous_attempt_id);
  }

  const graph = store.load(input.work_id);
  if (!graph || graph.work_status === "closed") {
    throw new CheckpointError("WORK_CLOSED_OR_MISSING", input.work_id);
  }

  const ts = nowIso(input.now);
  const status: AttemptStatus = input.process_session_id ? "BOUND" : "PENDING";
  const attempt: CanonicalAttempt = {
    kind: "CanonicalAttempt",
    attempt_id: newAttemptId(),
    work_id: input.work_id,
    task_id: prev.task_id,
    status,
    process_session_id: input.process_session_id,
    executor_id: input.executor_id ?? prev.executor_id,
    idempotency_key: input.idempotency_key,
    previous_attempt_id: input.previous_attempt_id,
    checkpoint_id: input.checkpoint_id,
    created_at: ts,
    updated_at: ts,
    limitations: [
      `successor_of:${input.previous_attempt_id}`,
      `checkpoint:${input.checkpoint_id}`,
    ],
  };
  return store.upsertAttempt(attempt);
}
