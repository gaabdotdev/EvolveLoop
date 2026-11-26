/**
 * V5.1 M01 — Work open intent/commit reconciler (multi-store crash windows).
 * When stores share StateDb, prefer withTransaction; this covers independent
 * steps (GoalContract file + TaskGraph + ledger) with idempotent intent.
 */

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export type WorkOpenStepName =
  | "state_db_work"
  | "goal_contract"
  | "task_graph"
  | "work_ledger";

export type StepStatus = "pending" | "done" | "failed";

export interface WorkOpenStep {
  name: WorkOpenStepName;
  status: StepStatus;
  error?: string;
  at?: string;
}

export type WorkOpenIntentStatus = "intent" | "committed" | "aborted" | "reconciling";

export interface WorkOpenIntent {
  kind: "WorkOpenIntent";
  intent_id: string;
  work_id: string;
  status: WorkOpenIntentStatus;
  steps: WorkOpenStep[];
  created_at: string;
  updated_at: string;
}

export class WorkOpenError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "WorkOpenError";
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

const DEFAULT_STEPS: WorkOpenStepName[] = [
  "state_db_work",
  "goal_contract",
  "task_graph",
  "work_ledger",
];

export class WorkOpenIntentStore {
  constructor(private readonly rootDir: string) {
    mkdirSync(rootDir, { recursive: true });
  }

  private pathFor(workId: string): string {
    return join(this.rootDir, `${workId}.json`);
  }

  begin(workId: string, steps: WorkOpenStepName[] = DEFAULT_STEPS): WorkOpenIntent {
    const existing = this.load(workId);
    if (existing && (existing.status === "intent" || existing.status === "reconciling")) {
      return existing;
    }
    if (existing?.status === "committed") {
      throw new WorkOpenError("ALREADY_COMMITTED", workId);
    }
    const ts = nowIso();
    const intent: WorkOpenIntent = {
      kind: "WorkOpenIntent",
      intent_id: `woi-${randomUUID()}`,
      work_id: workId,
      status: "intent",
      steps: steps.map((name) => ({ name, status: "pending" })),
      created_at: ts,
      updated_at: ts,
    };
    this.save(intent);
    return intent;
  }

  load(workId: string): WorkOpenIntent | undefined {
    const path = this.pathFor(workId);
    if (!existsSync(path)) return undefined;
    return JSON.parse(readFileSync(path, "utf-8")) as WorkOpenIntent;
  }

  markStep(workId: string, step: WorkOpenStepName, status: StepStatus, error?: string): WorkOpenIntent {
    const intent = this.load(workId);
    if (!intent) throw new WorkOpenError("NOT_FOUND", workId);
    if (intent.status === "committed") throw new WorkOpenError("ALREADY_COMMITTED", workId);
    const row = intent.steps.find((s) => s.name === step);
    if (!row) throw new WorkOpenError("UNKNOWN_STEP", step);
    row.status = status;
    row.error = error;
    row.at = nowIso();
    intent.updated_at = row.at;
    if (status === "failed") intent.status = "aborted";
    this.save(intent);
    return intent;
  }

  commit(workId: string): WorkOpenIntent {
    const intent = this.load(workId);
    if (!intent) throw new WorkOpenError("NOT_FOUND", workId);
    const pending = intent.steps.filter((s) => s.status !== "done");
    if (pending.length) {
      throw new WorkOpenError(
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
   * After crash: resume pending steps via effect callbacks (idempotent).
   * Failed steps → abort; all done → commit.
   */
  reconcile(
    workId: string,
    effects: Partial<Record<WorkOpenStepName, () => void>>,
  ): WorkOpenIntent {
    let intent = this.load(workId);
    if (!intent) throw new WorkOpenError("NOT_FOUND", workId);
    if (intent.status === "committed") return intent;
    if (intent.status === "aborted") return intent;

    intent.status = "reconciling";
    intent.updated_at = nowIso();
    this.save(intent);

    for (const step of intent.steps) {
      if (step.status === "done") continue;
      const effect = effects[step.name];
      if (!effect) {
        // No effect registered — leave pending; caller must supply or abort.
        continue;
      }
      try {
        effect();
        intent = this.markStep(workId, step.name, "done");
      } catch (err) {
        intent = this.markStep(
          workId,
          step.name,
          "failed",
          err instanceof Error ? err.message : String(err),
        );
        return intent;
      }
    }

    const stillPending = intent.steps.some((s) => s.status === "pending");
    if (stillPending) {
      intent = this.load(workId)!;
      intent.status = "intent";
      intent.updated_at = nowIso();
      this.save(intent);
      return intent;
    }
    return this.commit(workId);
  }

  private save(intent: WorkOpenIntent): void {
    atomicWrite(this.pathFor(intent.work_id), JSON.stringify(intent, null, 2));
  }
}
