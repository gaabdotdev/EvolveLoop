/**
 * V5.1 M08A — Partial-write reconciler for Attempt/session/graph persistence.
 * Extends the WorkOpen intent/commit pattern (same algorithm; separate step set).
 */

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { WorkOpenIntentStore } from "../work-open/index.js";
import type { AttemptPersistStepName } from "./types.js";

export type PersistStepStatus = "pending" | "done" | "failed";

export interface PersistWriteStep {
  name: AttemptPersistStepName;
  status: PersistStepStatus;
  error?: string;
  at?: string;
}

export type PersistWriteIntentStatus = "intent" | "committed" | "aborted" | "reconciling";

export interface PersistWriteIntent {
  kind: "PersistWriteIntent";
  intent_id: string;
  work_id: string;
  /** Stable idempotency key for this write batch. */
  idempotency_key: string;
  attempt_id?: string;
  status: PersistWriteIntentStatus;
  steps: PersistWriteStep[];
  created_at: string;
  updated_at: string;
}

export class PersistWriteError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "PersistWriteError";
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

function atomicWrite(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, body, "utf-8");
  renameSync(tmp, path);
}

const DEFAULT_STEPS: AttemptPersistStepName[] = [
  "attempt_row",
  "session_bind",
  "graph_index",
  "decision_log",
];

/**
 * Intent/commit store for Attempt persistence crash windows.
 * Same reconciler shape as WorkOpenIntentStore; keyed by idempotency_key.
 */
export class PersistWriteIntentStore {
  constructor(private readonly rootDir: string) {
    mkdirSync(rootDir, { recursive: true });
  }

  private pathFor(workId: string, idempotencyKey: string): string {
    const safe = idempotencyKey.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
    return join(this.rootDir, workId, `${safe}.json`);
  }

  begin(
    workId: string,
    idempotencyKey: string,
    opts?: { attempt_id?: string; steps?: AttemptPersistStepName[] },
  ): PersistWriteIntent {
    const existing = this.load(workId, idempotencyKey);
    if (existing && (existing.status === "intent" || existing.status === "reconciling")) {
      return existing;
    }
    if (existing?.status === "committed") {
      return existing; // idempotent replay
    }
    const ts = nowIso();
    const steps = opts?.steps ?? DEFAULT_STEPS;
    const intent: PersistWriteIntent = {
      kind: "PersistWriteIntent",
      intent_id: `pwi-${randomUUID()}`,
      work_id: workId,
      idempotency_key: idempotencyKey,
      attempt_id: opts?.attempt_id,
      status: "intent",
      steps: steps.map((name) => ({ name, status: "pending" })),
      created_at: ts,
      updated_at: ts,
    };
    this.save(intent);
    return intent;
  }

  load(workId: string, idempotencyKey: string): PersistWriteIntent | undefined {
    const path = this.pathFor(workId, idempotencyKey);
    if (!existsSync(path)) return undefined;
    return JSON.parse(readFileSync(path, "utf-8")) as PersistWriteIntent;
  }

  listPending(workId?: string): PersistWriteIntent[] {
    if (!existsSync(this.rootDir)) return [];
    const workDirs = workId
      ? [workId]
      : readdirSync(this.rootDir, { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => d.name);
    const out: PersistWriteIntent[] = [];
    for (const wid of workDirs) {
      const dir = join(this.rootDir, wid);
      if (!existsSync(dir)) continue;
      for (const f of readdirSync(dir)) {
        if (!f.endsWith(".json") || f.includes(".tmp")) continue;
        const intent = JSON.parse(readFileSync(join(dir, f), "utf-8")) as PersistWriteIntent;
        if (intent.status === "intent" || intent.status === "reconciling") {
          out.push(intent);
        }
      }
    }
    return out;
  }

  markStep(
    workId: string,
    idempotencyKey: string,
    step: AttemptPersistStepName,
    status: PersistStepStatus,
    error?: string,
  ): PersistWriteIntent {
    const intent = this.load(workId, idempotencyKey);
    if (!intent) throw new PersistWriteError("NOT_FOUND", `${workId}/${idempotencyKey}`);
    if (intent.status === "committed") throw new PersistWriteError("ALREADY_COMMITTED", workId);
    const row = intent.steps.find((s) => s.name === step);
    if (!row) throw new PersistWriteError("UNKNOWN_STEP", step);
    row.status = status;
    row.error = error;
    row.at = nowIso();
    intent.updated_at = row.at;
    if (status === "failed") intent.status = "aborted";
    this.save(intent);
    return intent;
  }

  commit(workId: string, idempotencyKey: string): PersistWriteIntent {
    const intent = this.load(workId, idempotencyKey);
    if (!intent) throw new PersistWriteError("NOT_FOUND", `${workId}/${idempotencyKey}`);
    const pending = intent.steps.filter((s) => s.status !== "done");
    if (pending.length) {
      throw new PersistWriteError(
        "STEPS_INCOMPLETE",
        pending.map((s) => s.name).join(","),
      );
    }
    intent.status = "committed";
    intent.updated_at = nowIso();
    this.save(intent);
    return intent;
  }

  /**
   * After crash: resume pending steps via idempotent effect callbacks.
   */
  reconcile(
    workId: string,
    idempotencyKey: string,
    effects: Partial<Record<AttemptPersistStepName, () => void>>,
  ): PersistWriteIntent {
    let intent = this.load(workId, idempotencyKey);
    if (!intent) throw new PersistWriteError("NOT_FOUND", `${workId}/${idempotencyKey}`);
    if (intent.status === "committed" || intent.status === "aborted") return intent;

    intent.status = "reconciling";
    intent.updated_at = nowIso();
    this.save(intent);

    for (const step of intent.steps) {
      if (step.status === "done") continue;
      const effect = effects[step.name];
      if (!effect) continue;
      try {
        effect();
        intent = this.markStep(workId, idempotencyKey, step.name, "done");
      } catch (err) {
        return this.markStep(
          workId,
          idempotencyKey,
          step.name,
          "failed",
          err instanceof Error ? err.message : String(err),
        );
      }
    }

    const stillPending = intent.steps.some((s) => s.status === "pending");
    if (stillPending) {
      intent = this.load(workId, idempotencyKey)!;
      intent.status = "intent";
      intent.updated_at = nowIso();
      this.save(intent);
      return intent;
    }
    return this.commit(workId, idempotencyKey);
  }

  private save(intent: PersistWriteIntent): void {
    atomicWrite(
      this.pathFor(intent.work_id, intent.idempotency_key),
      JSON.stringify(intent, null, 2),
    );
  }
}

/**
 * Startup helper: reconcile open WorkOpen intents + PersistWrite intents.
 * Does not run dangerous effects automatically — caller supplies effects maps.
 */
export function reconcilePendingWrites(input: {
  work_open_dir: string;
  persist_write_dir: string;
  work_open_effects?: Record<
    string,
    Partial<Record<"state_db_work" | "goal_contract" | "task_graph" | "work_ledger", () => void>>
  >;
  persist_effects?: Record<string, Partial<Record<AttemptPersistStepName, () => void>>>;
}): {
  work_open: Array<{ work_id: string; status: string }>;
  persist_writes: Array<{ work_id: string; idempotency_key: string; status: string }>;
} {
  const woStore = new WorkOpenIntentStore(input.work_open_dir);
  const pwStore = new PersistWriteIntentStore(input.persist_write_dir);
  const workOpenOut: Array<{ work_id: string; status: string }> = [];
  const persistOut: Array<{ work_id: string; idempotency_key: string; status: string }> = [];

  // Work-open intents are one file per work_id.
  if (existsSync(input.work_open_dir)) {
    for (const f of readdirSync(input.work_open_dir)) {
      if (!f.endsWith(".json") || f.includes(".tmp")) continue;
      const workId = f.replace(/\.json$/, "");
      const intent = woStore.load(workId);
      if (!intent || intent.status === "committed" || intent.status === "aborted") continue;
      const effects = input.work_open_effects?.[workId] ?? {};
      const done = woStore.reconcile(workId, effects);
      workOpenOut.push({ work_id: workId, status: done.status });
    }
  }

  for (const pending of pwStore.listPending()) {
    const effects =
      input.persist_effects?.[`${pending.work_id}::${pending.idempotency_key}`] ?? {};
    const done = pwStore.reconcile(pending.work_id, pending.idempotency_key, effects);
    persistOut.push({
      work_id: pending.work_id,
      idempotency_key: pending.idempotency_key,
      status: done.status,
    });
  }

  return { work_open: workOpenOut, persist_writes: persistOut };
}
