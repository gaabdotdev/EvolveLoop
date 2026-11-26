/**
 * V5.1 M03 — Runtime/executor/capability contracts + canonical Attempt scheduler.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  listKnownCapabilityIds,
  getCapabilityDescriptor,
  validateCapabilitySet,
  isKnownCapabilityId,
  validateProviderManifest,
  builtinStubManifest,
  builtinNoPauseAdapterManifest,
  ProviderRegistry,
  createDefaultProviderRegistry,
  canTransition,
  transitionLifecycle,
  lifecycleToPersistStatus,
  persistStatusToLifecycle,
  createExecutorFromManifest,
  StubExecutorHandle,
  CanonicalAttemptScheduler,
  runAdapterConformance,
  checkBudget,
  emptyBudget,
  RUNTIME_CONTRACT_VERSION,
  ATTEMPT_LIFECYCLE_STATUSES,
} from "../../src/v3/runtime-contracts/index.js";
import {
  CanonicalWorkStore,
  PersistWriteIntentStore,
} from "../../src/v3/persistence-min/index.js";

describe("V5.1 M03 — capability model", () => {
  it("exposes typed catalog with risk/permissions/limitations", () => {
    const ids = listKnownCapabilityIds();
    expect(ids).toContain("agent.reasoning");
    expect(ids).toContain("process.pause");
    expect(ids).toContain("mcp.tools.invoke");
    expect(ids.length).toBeGreaterThanOrEqual(12);

    const pause = getCapabilityDescriptor("process.pause");
    expect(pause.kind).toBe("CapabilityDescriptor");
    expect(pause.version).toBe(RUNTIME_CONTRACT_VERSION);
    expect(pause.risk).toBe("medium");
    expect(pause.required_permissions).toContain("process.pause");
    expect(pause.limitations.length).toBeGreaterThan(0);
  });

  it("rejects unknown capability ids", () => {
    expect(isKnownCapabilityId("vendor.cursor.magic")).toBe(false);
    const v = validateCapabilitySet(["process.start", "not.a.cap"]);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.unknown).toContain("not.a.cap");
  });
});

describe("V5.1 M03 — provider discovery", () => {
  it("validates manifests and rejects invalid without throw", () => {
    const bad = validateProviderManifest({
      kind: "ProviderManifest",
      contract_version: 1,
      executor_id: "",
      version: "1",
      entrypoint: "x",
      provider_kind: "adapter",
      capabilities: ["process.pause"],
      supported_operations: ["start"], // pause missing — dishonest
    });
    expect(bad.ok).toBe(false);

    const good = validateProviderManifest(builtinStubManifest());
    expect(good.ok).toBe(true);
  });

  it("discovery failure does not crash Core", () => {
    const reg = new ProviderRegistry();
    const report = reg.loadDirectory(join(tmpdir(), "m03-no-such-dir-xyz"));
    expect(report.core_continues).toBe(true);
    expect(report.rejected.length).toBeGreaterThan(0);
    expect(reg.list()).toHaveLength(0);
  });

  it("loads directory manifests; invalid file does not register", () => {
    const dir = mkdtempSync(join(tmpdir(), "m03-disc-"));
    try {
      writeFileSync(join(dir, "ok.json"), JSON.stringify(builtinStubManifest()));
      writeFileSync(join(dir, "bad.json"), "{not json");
      writeFileSync(
        join(dir, "invalid.json"),
        JSON.stringify({
          kind: "ProviderManifest",
          contract_version: 99,
          executor_id: "x",
          version: "1",
          entrypoint: "e",
          provider_kind: "adapter",
          capabilities: [],
          supported_operations: [],
        }),
      );
      const reg = new ProviderRegistry();
      const report = reg.loadDirectory(dir);
      expect(report.core_continues).toBe(true);
      expect(reg.get("evolveloop.stub")).toBeDefined();
      expect(report.rejected.length).toBeGreaterThanOrEqual(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("selects capable authorized executor; exposes rejections", () => {
    const reg = createDefaultProviderRegistry();
    const decision = reg.selectExecutor({
      work_id: "w1",
      task_id: "t1",
      required_capabilities: ["process.start", "process.cancel"],
      consent_ok: true,
      policy_authorized_executor_ids: ["evolveloop.stub", "evolveloop.adapter.nopause"],
    });
    expect(decision.selected_executor_id).toBe("evolveloop.stub");
    expect(decision.inspectable).toBe(true);
    expect(decision.reason).toBe("capable_authorized_ready");
  });

  it("does not silently switch executor when bound", () => {
    const reg = createDefaultProviderRegistry();
    const decision = reg.selectExecutor({
      work_id: "w1",
      task_id: "t1",
      required_capabilities: ["process.start"],
      bound_executor_id: "evolveloop.adapter.nopause",
      consent_ok: true,
    });
    expect(decision.selected_executor_id).toBe("evolveloop.adapter.nopause");
    expect(decision.continuity_bound).toBe(true);
    expect(decision.reason).toBe("continuity_bound_executor");
  });

  it("rejects when policy does not authorize", () => {
    const reg = createDefaultProviderRegistry();
    const decision = reg.selectExecutor({
      work_id: "w1",
      task_id: "t1",
      required_capabilities: ["process.start"],
      consent_ok: true,
      policy_authorized_executor_ids: ["nobody"],
    });
    expect(decision.selected_executor_id).toBeNull();
    expect(decision.rejections.length).toBeGreaterThan(0);
  });

  it("Core path does not require vendor ids Cursor/Claude/Codex", () => {
    const reg = createDefaultProviderRegistry();
    for (const id of reg.list().map((m) => m.executor_id)) {
      expect(id.toLowerCase()).not.toMatch(/cursor|claude|codex|antigravity/);
    }
    const d = reg.selectExecutor({
      work_id: "w",
      task_id: "t",
      required_capabilities: ["executor.health", "process.start"],
      consent_ok: true,
    });
    expect(d.selected_executor_id).toBeTruthy();
  });
});

describe("V5.1 M03 — lifecycle", () => {
  it("covers Spec minimum Attempt states", () => {
    const required = [
      "CREATED",
      "PREPARING",
      "RUNNING",
      "PAUSE_REQUESTED",
      "PAUSED",
      "CANCEL_REQUESTED",
      "CANCELLED",
      "SUCCEEDED",
      "FAILED",
      "TIMED_OUT",
      "INTERRUPTED",
      "UNKNOWN",
      "RECOVERY_REQUIRED",
    ] as const;
    for (const s of required) {
      expect(ATTEMPT_LIFECYCLE_STATUSES).toContain(s);
    }
  });

  it("enforces legal transitions", () => {
    expect(canTransition("CREATED", "PREPARING")).toBe(true);
    expect(canTransition("RUNNING", "SUCCEEDED")).toBe(true);
    expect(transitionLifecycle("SUCCEEDED", "RUNNING").ok).toBe(false);
    expect(lifecycleToPersistStatus("SUCCEEDED")).toBe("COMPLETED");
    expect(persistStatusToLifecycle("PENDING")).toBe("CREATED");
  });
});

describe("V5.1 M03 — async scheduler + persistence-min", () => {
  let tmp: string;
  let store: CanonicalWorkStore;
  let writes: PersistWriteIntentStore;
  let scheduler: CanonicalAttemptScheduler;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "m03-sched-"));
    store = new CanonicalWorkStore(join(tmp, "canonical"));
    writes = new PersistWriteIntentStore(join(tmp, "writes"));
    scheduler = new CanonicalAttemptScheduler(
      store,
      writes,
      createDefaultProviderRegistry(),
      { max_concurrent_attempts: 2, max_per_work: 1, default_time_ms_limit: 10_000 },
    );
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it("startAttempt persists id immediately without sync mission", () => {
    const r = scheduler.startAttempt({
      work_id: "w1",
      task_id: "t1",
      required_capabilities: ["process.start", "process.inspect"],
      idempotency_key: "ik-async-1",
      consent_ok: true,
    });
    expect("error" in r).toBe(false);
    if ("error" in r) return;
    expect(r.async).toBe(true);
    expect(r.persisted).toBe(true);
    expect(r.lifecycle).toBe("CREATED");
    expect(r.attempt_id).toMatch(/^att-/);
    const g = store.load("w1")!;
    expect(g.attempts[0]!.attempt_id).toBe(r.attempt_id);
    expect(g.attempts[0]!.status).toBe("PENDING");
    expect(g.work_status).toBe("open");
  });

  it("tick starts Attempt asynchronously; markSucceeded completes later", () => {
    const r = scheduler.startAttempt({
      work_id: "w1",
      task_id: "t1",
      required_capabilities: ["process.start"],
      idempotency_key: "ik-tick",
      consent_ok: true,
    });
    if ("error" in r) throw new Error(r.error);

    const t1 = scheduler.tick(1_000);
    expect(t1.started).toContain(r.attempt_id);
    expect(scheduler.getAttempt(r.attempt_id)!.lifecycle).toBe("RUNNING");
    expect(store.getAttempt("w1", r.attempt_id)!.status).toBe("RUNNING");

    scheduler.markSucceeded(r.attempt_id);
    const t2 = scheduler.tick(2_000);
    expect(t2.completed).toContain(r.attempt_id);
    expect(scheduler.getAttempt(r.attempt_id)!.lifecycle).toBe("SUCCEEDED");
    expect(store.getAttempt("w1", r.attempt_id)!.status).toBe("COMPLETED");
  });

  it("respects concurrency and avoids starvation (FIFO)", () => {
    const a = scheduler.startAttempt({
      work_id: "w1",
      task_id: "t1",
      required_capabilities: ["process.start"],
      idempotency_key: "ik-a",
      consent_ok: true,
    });
    const b = scheduler.startAttempt({
      work_id: "w2",
      task_id: "t2",
      required_capabilities: ["process.start"],
      idempotency_key: "ik-b",
      consent_ok: true,
    });
    const c = scheduler.startAttempt({
      work_id: "w3",
      task_id: "t3",
      required_capabilities: ["process.start"],
      idempotency_key: "ik-c",
      consent_ok: true,
    });
    if ("error" in a || "error" in b || "error" in c) throw new Error("enqueue");

    // max_concurrent=2 → third deferred
    const tick = scheduler.tick(100);
    expect(tick.started).toHaveLength(2);
    expect(tick.started[0]).toBe(a.attempt_id);
    expect(tick.started[1]).toBe(b.attempt_id);
    expect(tick.deferred).toContain(c.attempt_id);
  });

  it("invalid adapter registration does not corrupt Work", () => {
    store.openWork("w-safe");
    store.ensureTask("w-safe", "t-safe");
    const before = store.load("w-safe")!;
    const reg = createDefaultProviderRegistry();
    const ok = reg.register({
      kind: "ProviderManifest",
      contract_version: 1,
      executor_id: "",
      version: "1",
      entrypoint: "x",
      provider_kind: "adapter",
      capabilities: ["bogus"],
      supported_operations: [],
    });
    expect(ok).toBe(false);
    const after = store.load("w-safe")!;
    expect(after.sequence).toBe(before.sequence);
    expect(after.attempts).toEqual(before.attempts);
  });

  it("budget exhaustion → TIMED_OUT without closing Work", () => {
    const r = scheduler.startAttempt({
      work_id: "w-budget",
      task_id: "t1",
      required_capabilities: ["process.start"],
      idempotency_key: "ik-budget",
      consent_ok: true,
      budget: { time_ms_limit: 50 },
    });
    if ("error" in r) throw new Error(r.error);
    scheduler.tick(0);
    expect(scheduler.getAttempt(r.attempt_id)!.lifecycle).toBe("RUNNING");
    const t2 = scheduler.tick(5_000);
    expect(t2.timed_out).toContain(r.attempt_id);
    expect(scheduler.getAttempt(r.attempt_id)!.lifecycle).toBe("TIMED_OUT");
    expect(store.load("w-budget")!.work_status).toBe("open");
    expect(store.getAttempt("w-budget", r.attempt_id)!.status).toBe("TIMED_OUT");
  });

  it("cancel accepted ≠ cancelled completed", () => {
    const r = scheduler.startAttempt({
      work_id: "w-c",
      task_id: "t1",
      required_capabilities: ["process.start", "process.cancel"],
      idempotency_key: "ik-cancel",
      consent_ok: true,
    });
    if ("error" in r) throw new Error(r.error);
    scheduler.tick(10);
    const cancel = scheduler.requestCancel(r.attempt_id);
    expect(cancel.accepted).toBe(true);
    expect(cancel.observed_state).toBe("CANCEL_REQUESTED");
    expect(scheduler.getAttempt(r.attempt_id)!.lifecycle).toBe("CANCEL_REQUESTED");
  });

  it("heartbeat updates progress axes", () => {
    const r = scheduler.startAttempt({
      work_id: "w-hb",
      task_id: "t1",
      required_capabilities: ["process.start"],
      idempotency_key: "ik-hb",
      consent_ok: true,
    });
    if ("error" in r) throw new Error(r.error);
    const tick = scheduler.tick(100);
    expect(tick.heartbeats.length + tick.started.length).toBeGreaterThan(0);
    const att = store.getAttempt("w-hb", r.attempt_id)!;
    expect(att.last_heartbeat_at || scheduler.getAttempt(r.attempt_id)!.last_heartbeat_at).toBeTruthy();
  });
});

describe("V5.1 M03 — adapter conformance suite", () => {
  it("stub executor passes conformance", () => {
    const m = builtinStubManifest();
    const handle = createExecutorFromManifest(m);
    const report = runAdapterConformance(handle, m);
    expect(report.passed).toBe(true);
  });

  it("adapter without pause does not announce or simulate pause", () => {
    const m = builtinNoPauseAdapterManifest();
    expect(m.supported_operations.includes("pause")).toBe(false);
    expect(m.capabilities.includes("process.pause")).toBe(false);
    const handle = new StubExecutorHandle(m);
    const pause = handle.pause("x");
    expect(pause.supported).toBe(false);
    expect(pause.code).toBe("unsupported");
    expect(pause.completed).toBe(false);
    const report = runAdapterConformance(handle, m);
    expect(report.passed).toBe(true);
    const noFake = report.checks.find((c) => c.name === "no_fake_pause");
    expect(noFake?.passed).toBe(true);
  });

  it("checkBudget detects exhaustion dimensions", () => {
    expect(checkBudget(emptyBudget({ time_ms_limit: 10, time_ms_used: 10 })).exhausted).toBe(
      true,
    );
    expect(checkBudget(emptyBudget({ token_limit: 5, tokens_used: 1 })).exhausted).toBe(false);
  });
});

describe("V5.1 M03 — deprecation note surface", () => {
  it("documents that vendor driver registry is not the selection path", () => {
    // Selection uses ProviderRegistry executor_id — not AdapterId branches.
    const reg = createDefaultProviderRegistry();
    mkdirSync(join(tmpdir(), "m03-note"), { recursive: true });
    expect(reg.selectExecutor({
      work_id: "w",
      task_id: "t",
      required_capabilities: ["executor.discover"],
      consent_ok: true,
    }).selected_executor_id).not.toBeNull();
  });
});
