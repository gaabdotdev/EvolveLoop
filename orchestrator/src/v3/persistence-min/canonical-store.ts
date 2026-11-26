/**
 * V5.1 M08A — File-backed canonical Work ↔ Task ↔ Attempt ↔ ProcessSession graph.
 */

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AttemptStatus } from "../attempt/types.js";
import type {
  CanonicalAttempt,
  CanonicalSessionRef,
  CanonicalTask,
  CanonicalWorkGraph,
  RecoveryClass,
  PartialEffectClass,
} from "./types.js";

function nowIso(override?: string): string {
  return override ?? new Date().toISOString();
}

function atomicWrite(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, body, "utf-8");
  renameSync(tmp, path);
}

export class CanonicalStoreError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "CanonicalStoreError";
  }
}

export class CanonicalWorkStore {
  constructor(private readonly rootDir: string) {
    mkdirSync(rootDir, { recursive: true });
  }

  private pathFor(workId: string): string {
    return join(this.rootDir, `${workId}.json`);
  }

  listWorkIds(): string[] {
    if (!existsSync(this.rootDir)) return [];
    return readdirSync(this.rootDir)
      .filter((f) => f.endsWith(".json") && !f.includes(".tmp"))
      .map((f) => f.replace(/\.json$/, ""));
  }

  load(workId: string): CanonicalWorkGraph | undefined {
    const path = this.pathFor(workId);
    if (!existsSync(path)) return undefined;
    return JSON.parse(readFileSync(path, "utf-8")) as CanonicalWorkGraph;
  }

  save(graph: CanonicalWorkGraph): CanonicalWorkGraph {
    graph.updated_at = nowIso();
    atomicWrite(this.pathFor(graph.work_id), JSON.stringify(graph, null, 2));
    return graph;
  }

  /** Open or return existing Work graph (idempotent by work_id). */
  openWork(workId: string, now?: string): CanonicalWorkGraph {
    const existing = this.load(workId);
    if (existing) return existing;
    const ts = nowIso(now);
    const graph: CanonicalWorkGraph = {
      kind: "CanonicalWorkGraph",
      work_id: workId,
      work_status: "open",
      tasks: [],
      attempts: [],
      sessions: [],
      sequence: 0,
      created_at: ts,
      updated_at: ts,
    };
    return this.save(graph);
  }

  ensureTask(workId: string, taskId: string, now?: string): CanonicalTask {
    const graph = this.openWork(workId, now);
    const found = graph.tasks.find((t) => t.task_id === taskId);
    if (found) return found;
    const ts = nowIso(now);
    const task: CanonicalTask = {
      kind: "CanonicalTask",
      task_id: taskId,
      work_id: workId,
      status: "open",
      created_at: ts,
      updated_at: ts,
    };
    graph.tasks.push(task);
    graph.sequence += 1;
    this.save(graph);
    return task;
  }

  upsertSession(ref: CanonicalSessionRef): CanonicalSessionRef {
    const graph = this.openWork(ref.work_id);
    this.ensureTask(ref.work_id, ref.task_id);
    const idx = graph.sessions.findIndex((s) => s.session_id === ref.session_id);
    if (idx >= 0) graph.sessions[idx] = ref;
    else graph.sessions.push(ref);
    graph.sequence += 1;
    this.save(graph);
    return ref;
  }

  upsertAttempt(attempt: CanonicalAttempt): CanonicalAttempt {
    const graph = this.openWork(attempt.work_id);
    this.ensureTask(attempt.work_id, attempt.task_id);
    const idx = graph.attempts.findIndex((a) => a.attempt_id === attempt.attempt_id);
    if (idx >= 0) graph.attempts[idx] = { ...attempt };
    else graph.attempts.push({ ...attempt });
    graph.sequence += 1;
    this.save(graph);
    return attempt;
  }

  getAttempt(workId: string, attemptId: string): CanonicalAttempt | undefined {
    return this.load(workId)?.attempts.find((a) => a.attempt_id === attemptId);
  }

  findByIdempotencyKey(workId: string, key: string): CanonicalAttempt | undefined {
    return this.load(workId)?.attempts.find((a) => a.idempotency_key === key);
  }

  listNonTerminalAttempts(workId?: string): CanonicalAttempt[] {
    const ids = workId ? [workId] : this.listWorkIds();
    const out: CanonicalAttempt[] = [];
    for (const id of ids) {
      const g = this.load(id);
      if (!g) continue;
      for (const a of g.attempts) {
        if (
          a.status === "PENDING" ||
          a.status === "BOUND" ||
          a.status === "RUNNING" ||
          a.status === "PAUSED"
        ) {
          out.push(a);
        }
      }
    }
    return out;
  }

  updateAttemptStatus(
    workId: string,
    attemptId: string,
    status: AttemptStatus,
    patch?: Partial<
      Pick<
        CanonicalAttempt,
        "recovery_class" | "partial_effect" | "last_heartbeat_at" | "limitations"
      >
    >,
    now?: string,
  ): CanonicalAttempt {
    const graph = this.load(workId);
    if (!graph) throw new CanonicalStoreError("WORK_NOT_FOUND", workId);
    const att = graph.attempts.find((a) => a.attempt_id === attemptId);
    if (!att) throw new CanonicalStoreError("ATTEMPT_NOT_FOUND", attemptId);
    att.status = status;
    att.updated_at = nowIso(now);
    if (patch?.recovery_class !== undefined) att.recovery_class = patch.recovery_class;
    if (patch?.partial_effect !== undefined) att.partial_effect = patch.partial_effect;
    if (patch?.last_heartbeat_at !== undefined) att.last_heartbeat_at = patch.last_heartbeat_at;
    if (patch?.limitations) att.limitations = [...att.limitations, ...patch.limitations];
    graph.sequence += 1;
    this.save(graph);
    return att;
  }

  /**
   * Close Work only via explicit call — never from timeout/recovery.
   */
  closeWork(workId: string, now?: string): CanonicalWorkGraph {
    const graph = this.load(workId);
    if (!graph) throw new CanonicalStoreError("WORK_NOT_FOUND", workId);
    graph.work_status = "closed";
    graph.updated_at = nowIso(now);
    graph.sequence += 1;
    return this.save(graph);
  }

  /**
   * Persist recovery classification without assuming process liveness.
   * Status changes only for lost/closed (Attempt terminal); Work stays open.
   */
  applyRecoveryClass(
    workId: string,
    attemptId: string,
    recovery_class: RecoveryClass,
    partial_effect: PartialEffectClass,
    now?: string,
  ): CanonicalAttempt {
    const graph = this.load(workId);
    if (!graph) throw new CanonicalStoreError("WORK_NOT_FOUND", workId);
    const att = graph.attempts.find((a) => a.attempt_id === attemptId);
    if (!att) throw new CanonicalStoreError("ATTEMPT_NOT_FOUND", attemptId);
    att.recovery_class = recovery_class;
    att.partial_effect = partial_effect;
    att.updated_at = nowIso(now);
    if (recovery_class === "lost" || recovery_class === "closed") {
      if (att.status !== "COMPLETED" && att.status !== "CANCELLED" && att.status !== "TIMED_OUT") {
        att.status = "FAILED";
      }
    }
    graph.sequence += 1;
    this.save(graph);
    return att;
  }
}

export function newAttemptId(): string {
  return `att-${randomUUID()}`;
}

export function newCheckpointId(): string {
  return `chk-${randomUUID()}`;
}

export function newDecisionId(): string {
  return `rd-${randomUUID()}`;
}
