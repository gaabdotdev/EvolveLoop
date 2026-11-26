/**
 * V5.1 M08A — Persistência/reconciliação mínima (crash/restart + recovery scan).
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CanonicalWorkStore,
  PersistWriteIntentStore,
  registerAttemptWithReconcile,
  classifyPartialEffect,
  mayAutoRetryAfterEffect,
  createCheckpoint,
  createSuccessorAttempt,
  RecoveryManager,
  diagnoseRecovery,
  createPersistenceMinStack,
  reconcilePendingWrites,
} from "../../src/v3/persistence-min/index.js";
import { WorkOpenIntentStore } from "../../src/v3/work-open/index.js";

describe("V5.1 M08A — canonical Work↔Task↔Attempt↔Session", () => {
  let tmp: string;
  let store: CanonicalWorkStore;
  let writes: PersistWriteIntentStore;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "m08a-"));
    store = new CanonicalWorkStore(join(tmp, "canonical"));
    writes = new PersistWriteIntentStore(join(tmp, "writes"));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it("persists stable relations and IDs", () => {
    const r = registerAttemptWithReconcile(store, writes, {
      work_id: "w1",
      task_id: "t1",
      idempotency_key: "ik-1",
      process_session_id: "sess-1",
      session: { session_id: "sess-1", pid: 1234, starttime: "999" },
      executor_id: "exec-a",
    });
    expect(r.status).toBe("created");
    const g = store.load("w1")!;
    expect(g.work_id).toBe("w1");
    expect(g.work_status).toBe("open");
    expect(g.tasks[0]!.task_id).toBe("t1");
    expect(g.attempts[0]!.attempt_id).toBe(r.attempt.attempt_id);
    expect(g.attempts[0]!.process_session_id).toBe("sess-1");
    expect(g.sessions[0]!.session_id).toBe("sess-1");
    expect(g.sequence).toBeGreaterThan(0);
  });

  it("idempotency key replays without duplicating Attempt", () => {
    const a = registerAttemptWithReconcile(store, writes, {
      work_id: "w1",
      task_id: "t1",
      idempotency_key: "ik-dup",
      process_session_id: "s1",
    });
    const b = registerAttemptWithReconcile(store, writes, {
      work_id: "w1",
      task_id: "t1",
      idempotency_key: "ik-dup",
      process_session_id: "s1",
    });
    expect(b.status).toBe("replay");
    expect(b.attempt.attempt_id).toBe(a.attempt.attempt_id);
    expect(store.load("w1")!.attempts).toHaveLength(1);
  });
});

describe("V5.1 M08A — partial write reconcile (crash windows)", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "m08a-crash-"));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it("reconciles PersistWriteIntent after crash mid-steps", () => {
    const writes = new PersistWriteIntentStore(join(tmp, "writes"));
    const store = new CanonicalWorkStore(join(tmp, "canonical"));
    const key = "ik-crash";
    writes.begin("w1", key, { attempt_id: "att-x" });
    writes.markStep("w1", key, "attempt_row", "done");
    store.openWork("w1");
    store.ensureTask("w1", "t1");
    store.upsertAttempt({
      kind: "CanonicalAttempt",
      attempt_id: "att-x",
      work_id: "w1",
      task_id: "t1",
      status: "PENDING",
      idempotency_key: key,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      limitations: [],
    });

    const done = writes.reconcile("w1", key, {
      session_bind: () => {
        store.upsertSession({
          kind: "CanonicalSessionRef",
          session_id: "s-crash",
          work_id: "w1",
          task_id: "t1",
        });
      },
      graph_index: () => {
        expect(store.load("w1")).toBeTruthy();
      },
      decision_log: () => {},
    });
    expect(done.status).toBe("committed");
    expect(store.load("w1")!.sessions.some((s) => s.session_id === "s-crash")).toBe(true);
  });

  it("extends work-open reconciler via reconcilePendingWrites", () => {
    const woDir = join(tmp, "work-open");
    const pwDir = join(tmp, "writes");
    const wo = new WorkOpenIntentStore(woDir);
    wo.begin("w-open");
    wo.markStep("w-open", "state_db_work", "done");

    const applied: string[] = [];
    const report = reconcilePendingWrites({
      work_open_dir: woDir,
      persist_write_dir: pwDir,
      work_open_effects: {
        "w-open": {
          goal_contract: () => applied.push("goal_contract"),
          task_graph: () => applied.push("task_graph"),
          work_ledger: () => applied.push("work_ledger"),
        },
      },
    });
    expect(report.work_open[0]!.status).toBe("committed");
    expect(applied).toEqual(["goal_contract", "task_graph", "work_ledger"]);
  });
});

describe("V5.1 M08A — recovery scan + timeout", () => {
  let tmp: string;
  let store: CanonicalWorkStore;
  let recovery: RecoveryManager;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "m08a-rec-"));
    const s = createPersistenceMinStack(tmp, {
      probe: (_attempt, session) => {
        if (!session?.pid || !session.starttime) {
          return {
            live: false,
            session_found: !!session,
            identity_present: false,
            note: "identity_fence_absent_not_assuming_live",
          };
        }
        const live = session.pid === 42;
        return {
          live,
          session_found: true,
          identity_present: true,
          note: live ? "process_live_fenced" : "process_not_live",
        };
      },
    });
    store = s.store;
    recovery = s.recovery;
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it("classifies recovered / awaiting / unknown / lost / closed without assuming alive", () => {
    store.openWork("w");
    store.ensureTask("w", "t");
    store.upsertSession({
      kind: "CanonicalSessionRef",
      session_id: "s-live",
      work_id: "w",
      task_id: "t",
      pid: 42,
      starttime: "1",
    });
    store.upsertAttempt({
      kind: "CanonicalAttempt",
      attempt_id: "att-live",
      work_id: "w",
      task_id: "t",
      status: "RUNNING",
      process_session_id: "s-live",
      created_at: "t0",
      updated_at: "t0",
      limitations: [],
    });

    store.upsertSession({
      kind: "CanonicalSessionRef",
      session_id: "s-noid",
      work_id: "w",
      task_id: "t",
    });
    store.upsertAttempt({
      kind: "CanonicalAttempt",
      attempt_id: "att-noid",
      work_id: "w",
      task_id: "t",
      status: "RUNNING",
      process_session_id: "s-noid",
      created_at: "t0",
      updated_at: "t0",
      limitations: [],
    });

    store.upsertAttempt({
      kind: "CanonicalAttempt",
      attempt_id: "att-lost",
      work_id: "w",
      task_id: "t",
      status: "RUNNING",
      process_session_id: "s-missing",
      created_at: "t0",
      updated_at: "t0",
      limitations: [],
    });

    store.upsertSession({
      kind: "CanonicalSessionRef",
      session_id: "s-dead",
      work_id: "w",
      task_id: "t",
      pid: 7,
      starttime: "2",
    });
    store.upsertAttempt({
      kind: "CanonicalAttempt",
      attempt_id: "att-dead",
      work_id: "w",
      task_id: "t",
      status: "RUNNING",
      process_session_id: "s-dead",
      created_at: "t0",
      updated_at: "t0",
      limitations: [],
    });

    store.upsertAttempt({
      kind: "CanonicalAttempt",
      attempt_id: "att-pause",
      work_id: "w",
      task_id: "t",
      status: "PAUSED",
      process_session_id: "s-live",
      created_at: "t0",
      updated_at: "t0",
      limitations: [],
    });

    const report = recovery.scan({
      work_id: "w",
      effect_by_attempt: {
        "att-dead": { no_mutation_evidence: true },
      },
    });

    expect(report.non_terminal_examined).toBe(5);
    const byId = Object.fromEntries(report.decisions.map((d) => [d.attempt_id, d]));
    expect(byId["att-live"]!.recovery_class).toBe("recovered");
    expect(byId["att-pause"]!.recovery_class).toBe("awaiting");
    expect(byId["att-noid"]!.recovery_class).toBe("unknown");
    expect(byId["att-lost"]!.recovery_class).toBe("lost");
    expect(byId["att-dead"]!.recovery_class).toBe("closed");
    expect(report.decisions.every((d) => d.work_auto_closed === false)).toBe(true);
    expect(store.load("w")!.work_status).toBe("open");
    expect(recovery.listDecisions("w").length).toBe(5);
  });

  it("timeout classifies Attempt and does NOT close Work", () => {
    store.openWork("w-to");
    store.ensureTask("w-to", "t");
    store.upsertAttempt({
      kind: "CanonicalAttempt",
      attempt_id: "att-to",
      work_id: "w-to",
      task_id: "t",
      status: "RUNNING",
      created_at: "t0",
      updated_at: "t0",
      limitations: [],
    });

    const result = recovery.onTimeout({
      work_id: "w-to",
      attempt_id: "att-to",
      effect: { insufficient_signal: true },
    });
    expect(result.attempt.status).toBe("TIMED_OUT");
    expect(result.decision.recovery_class).toBe("closed");
    expect(result.decision.partial_effect).toBe("UNKNOWN_EFFECT");
    expect(result.work_status).toBe("open");
    expect(result.decision.work_auto_closed).toBe(false);
    expect(store.load("w-to")!.work_status).toBe("open");
  });
});

describe("V5.1 M08A — partial effect + successor Attempt", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "m08a-fx-"));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it("classifies NO_EFFECT | PARTIAL_EFFECT | COMPLETED_UNCONFIRMED | UNKNOWN_EFFECT", () => {
    expect(classifyPartialEffect({ no_mutation_evidence: true })).toBe("NO_EFFECT");
    expect(classifyPartialEffect({ side_effects_observed: true })).toBe("PARTIAL_EFFECT");
    expect(classifyPartialEffect({ completed_unconfirmed: true })).toBe("COMPLETED_UNCONFIRMED");
    expect(classifyPartialEffect({ insufficient_signal: true })).toBe("UNKNOWN_EFFECT");
    expect(mayAutoRetryAfterEffect("NO_EFFECT")).toBe(true);
    expect(mayAutoRetryAfterEffect("PARTIAL_EFFECT")).toBe(false);
    expect(mayAutoRetryAfterEffect("UNKNOWN_EFFECT")).toBe(false);
  });

  it("new Attempt references previous Attempt + checkpoint", () => {
    const { store, paths } = createPersistenceMinStack(tmp);
    store.openWork("w");
    store.ensureTask("w", "t");
    const prev = store.upsertAttempt({
      kind: "CanonicalAttempt",
      attempt_id: "att-prev",
      work_id: "w",
      task_id: "t",
      status: "TIMED_OUT",
      created_at: "t0",
      updated_at: "t0",
      limitations: [],
    });
    const cp = createCheckpoint(store, paths.checkpointsDir, {
      work_id: "w",
      attempt_id: prev.attempt_id,
      prompt_path: "/tmp/prompt.md",
      stdio_offset: 100,
      summary: "timeout mid-run",
    });
    expect(cp.checkpoint_id).toMatch(/^chk-/);
    expect(
      existsSync(join(paths.checkpointsDir, "w", "att-prev", `${cp.checkpoint_id}.json`)),
    ).toBe(true);

    const next = createSuccessorAttempt(store, {
      work_id: "w",
      previous_attempt_id: prev.attempt_id,
      checkpoint_id: cp.checkpoint_id,
      idempotency_key: "ik-succ",
    });
    expect(next.previous_attempt_id).toBe("att-prev");
    expect(next.checkpoint_id).toBe(cp.checkpoint_id);
    expect(store.load("w")!.work_status).toBe("open");
    expect(store.load("w")!.attempts).toHaveLength(2);

    const again = createSuccessorAttempt(store, {
      work_id: "w",
      previous_attempt_id: prev.attempt_id,
      checkpoint_id: cp.checkpoint_id,
      idempotency_key: "ik-succ",
    });
    expect(again.attempt_id).toBe(next.attempt_id);
  });
});

describe("V5.1 M08A — diagnostic API without Agent Runtime", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "m08a-diag-"));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it("diagnoseRecovery returns report with runtime_required=false", () => {
    const { store } = createPersistenceMinStack(tmp);
    store.openWork("w-d");
    store.ensureTask("w-d", "t");
    store.upsertAttempt({
      kind: "CanonicalAttempt",
      attempt_id: "att-d",
      work_id: "w-d",
      task_id: "t",
      status: "BOUND",
      created_at: "t0",
      updated_at: "t0",
      limitations: [],
    });

    const report = diagnoseRecovery(tmp, {
      probe: () => ({
        live: false,
        session_found: false,
        identity_present: false,
        note: "no_process_session_bound",
      }),
    });
    expect(report.kind).toBe("RecoveryDiagnosticReport");
    expect(report.runtime_required).toBe(false);
    expect(report.open_works).toContain("w-d");
    expect(report.scan.non_terminal_examined).toBeGreaterThanOrEqual(1);
    expect(report.decisions_persisted).toBeGreaterThanOrEqual(1);
  });
});

describe("V5.1 M08A — crash/restart critical phases", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "m08a-phase-"));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it("survives restart after each persist phase (register → checkpoint → timeout → scan)", () => {
    const data1 = join(tmp, "data");
    const s1 = createPersistenceMinStack(data1);
    const reg = registerAttemptWithReconcile(s1.store, s1.writeIntents, {
      work_id: "w-phase",
      task_id: "t1",
      idempotency_key: "ik-phase",
      process_session_id: "sess-p",
      session: { session_id: "sess-p", pid: 9, starttime: "3" },
      status: "RUNNING",
    });
    expect(reg.status).toBe("created");

    const s2 = createPersistenceMinStack(data1);
    const replay = registerAttemptWithReconcile(s2.store, s2.writeIntents, {
      work_id: "w-phase",
      task_id: "t1",
      idempotency_key: "ik-phase",
      process_session_id: "sess-p",
    });
    expect(replay.status).toBe("replay");
    expect(replay.attempt.attempt_id).toBe(reg.attempt.attempt_id);

    const cp = createCheckpoint(s2.store, s2.paths.checkpointsDir, {
      work_id: "w-phase",
      attempt_id: reg.attempt.attempt_id,
      summary: "pre-timeout",
    });

    const s3 = createPersistenceMinStack(data1, {
      probe: () => ({
        live: false,
        session_found: true,
        identity_present: true,
        note: "process_not_live",
      }),
    });
    const to = s3.recovery.onTimeout({
      work_id: "w-phase",
      attempt_id: reg.attempt.attempt_id,
      effect: { side_effects_observed: true },
    });
    expect(to.work_status).toBe("open");
    expect(to.attempt.status).toBe("TIMED_OUT");
    expect(to.decision.partial_effect).toBe("PARTIAL_EFFECT");

    const succ = createSuccessorAttempt(s3.store, {
      work_id: "w-phase",
      previous_attempt_id: reg.attempt.attempt_id,
      checkpoint_id: cp.checkpoint_id,
      idempotency_key: "ik-phase-2",
    });
    expect(succ.previous_attempt_id).toBe(reg.attempt.attempt_id);

    const diag = diagnoseRecovery(data1, {
      probe: () => ({
        live: false,
        session_found: false,
        identity_present: false,
        note: "no_process_session_bound",
      }),
    });
    expect(diag.runtime_required).toBe(false);
    expect(diag.open_works).toContain("w-phase");
    const g = diag.graphs.find((x) => x.work_id === "w-phase")!;
    expect(g.attempts.length).toBe(2);
    expect(g.work_status).toBe("open");

    const decisionsDir = join(data1, "persistence-min", "decisions", "w-phase");
    expect(existsSync(decisionsDir)).toBe(true);
    const decisionFile = readdirSync(decisionsDir).find((f) => f.endsWith(".json"));
    expect(decisionFile).toBeTruthy();
    const body = readFileSync(join(decisionsDir, decisionFile!), "utf-8");
    expect(body).toContain("RecoveryDecision");
  });
});
