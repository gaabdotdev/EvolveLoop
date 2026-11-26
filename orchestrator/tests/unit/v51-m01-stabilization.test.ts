/**
 * V5.1 M01 — Stabilization acceptance suite (invariants + honesty).
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

import { AgentRegistryStore, AgentRegistryError } from "../../src/v3/agent-registry/index.js";
import {
  createAndBindAttempt,
  MemoryAttemptStore,
} from "../../src/v3/attempt/index.js";
import {
  LIFECYCLE_CONTRACTS,
  assertNoForbiddenAlias,
  LifecycleSemanticsError,
  declareAdapterLifecycle,
  isLifecycleSupported,
  pauseOwnedRuns,
  cancelOwnedRuns,
} from "../../src/v3/lifecycle/index.js";
import {
  evaluateTrueFullPassHonest,
  refusePlaceholderCriteria,
  GoalContractStore,
  GoalContractError,
  type GoalContract,
} from "../../src/v3/goal-contract/index.js";
import { WorkOpenIntentStore, WorkOpenError } from "../../src/v3/work-open/index.js";
import {
  captureGitBaseline,
  computeAttributableDiff,
} from "../../src/v3/workspace/dirty-baseline.js";
import {
  resolveAttemptTimeouts,
  DefaultExecutionRunner,
} from "../../src/v3/execution-runner/index.js";
import { getAdapterDriver } from "../../src/v3/adapters/drivers/registry.js";
import { resolveV3DataPaths } from "../../src/v3/paths.js";
import { ProcessSessionStore } from "../../src/v3/adapters/drivers/process-sessions.js";
import { classifyEnvGate } from "../helpers/env-gate.js";
import { taskControlMessage } from "../../src/cli/tui/task-controls.js";

describe("V5.1 M01 — delegated permissions", () => {
  let tmp: string;
  let store: AgentRegistryStore;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "m01-perm-"));
    store = new AgentRegistryStore(tmp);
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it("records permission_origins on final grant set", () => {
    store.create("w");
    store.register({
      agent_id: "m",
      role: "master",
      work_id: "w",
      permissions: { allowWrite: true, allowSpawn: true },
    });
    const child = store.register({
      agent_id: "c",
      role: "worker",
      work_id: "w",
      parent_agent_id: "m",
      task_id: "t1",
      permissions: { allowWrite: true },
      delegation: {
        delegation_id: "d1",
        role: "worker",
        objective: "x",
        scope: [],
        out_of_scope: [],
        task_id: "t1",
        authorized_inputs: [],
        deliverables: [],
        criteria_ids: [],
        permissions: { allowWrite: true },
        budget: {},
        expected_evidence: [],
        termination_condition: "x",
      },
    });
    const agent = child.agents.find((a) => a.agent_id === "c")!;
    expect(agent.permission_origins?.allowWrite).toBe("delegation");
  });

  it("blocks escalation via merge, override reorder, and partial update", () => {
    store.create("w");
    store.register({
      agent_id: "m",
      role: "master",
      work_id: "w",
      permissions: { allowWrite: true },
    });

    // merge escalation
    expect(() =>
      store.register({
        agent_id: "a",
        role: "worker",
        work_id: "w",
        parent_agent_id: "m",
        task_id: "t",
        permissions: { allowWrite: true },
        delegation: {
          delegation_id: "d",
          role: "worker",
          objective: "x",
          scope: [],
          out_of_scope: [],
          task_id: "t",
          authorized_inputs: [],
          deliverables: [],
          criteria_ids: [],
          permissions: { allowShell: true },
          budget: {},
          expected_evidence: [],
          termination_condition: "x",
        },
      }),
    ).toThrow(AgentRegistryError);

    // override: permissions fragment alone claims shell while parent lacks it
    expect(() =>
      store.register({
        agent_id: "b",
        role: "worker",
        work_id: "w",
        parent_agent_id: "m",
        task_id: "t2",
        permissions: { allowShell: true, allowWrite: true },
        delegation: {
          delegation_id: "d2",
          role: "worker",
          objective: "x",
          scope: [],
          out_of_scope: [],
          task_id: "t2",
          authorized_inputs: [],
          deliverables: [],
          criteria_ids: [],
          permissions: { allowWrite: true },
          budget: {},
          expected_evidence: [],
          termination_condition: "x",
        },
      }),
    ).toThrow(AgentRegistryError);
  });
});

describe("V5.1 M01 — Attempt + Process Session bind", () => {
  it("rejects missing session, other Task, and supports idempotent replay", () => {
    const store = new MemoryAttemptStore();

    const missing = createAndBindAttempt(store, {
      work_id: "w1",
      task_id: "t1",
      process_session_id: "s-missing",
      session_work_id: "w1",
      session_task_id: "t1",
      session_exists: false,
      idempotency_key: "k1",
    });
    expect(missing.status).toBe("rejected");
    if (missing.status === "rejected") expect(missing.code).toBe("SESSION_NOT_FOUND");

    const wrongTask = createAndBindAttempt(store, {
      work_id: "w1",
      task_id: "t1",
      process_session_id: "s1",
      session_work_id: "w1",
      session_task_id: "t-OTHER",
      session_exists: true,
      idempotency_key: "k2",
    });
    expect(wrongTask.status).toBe("rejected");
    if (wrongTask.status === "rejected") expect(wrongTask.code).toBe("SESSION_TASK_MISMATCH");

    const created = createAndBindAttempt(store, {
      work_id: "w1",
      task_id: "t1",
      process_session_id: "s1",
      session_work_id: "w1",
      session_task_id: "t1",
      session_exists: true,
      idempotency_key: "k-idem",
    });
    expect(created.status).toBe("created");

    const replay = createAndBindAttempt(store, {
      work_id: "w1",
      task_id: "t1",
      process_session_id: "s1",
      session_work_id: "w1",
      session_task_id: "t1",
      session_exists: true,
      idempotency_key: "k-idem",
    });
    expect(replay.status).toBe("replay");
    if (created.status === "created" && replay.status === "replay") {
      expect(replay.attempt.attempt_id).toBe(created.attempt.attempt_id);
    }

    const conflict = createAndBindAttempt(store, {
      work_id: "w1",
      task_id: "t1",
      process_session_id: "s1",
      session_work_id: "w1",
      session_task_id: "t1",
      session_exists: true,
      idempotency_key: "k-other",
    });
    expect(conflict.status).toBe("rejected");
    if (conflict.status === "rejected") expect(conflict.code).toBe("SESSION_ALREADY_BOUND");
  });
});

describe("V5.1 M01 — lifecycle pause ≠ cancel", () => {
  it("forbids pause implemented as cancel", () => {
    expect(() => assertNoForbiddenAlias("pause", "cancel")).toThrow(LifecycleSemanticsError);
    expect(() => assertNoForbiddenAlias("pause", "pause")).not.toThrow();
    expect(LIFECYCLE_CONTRACTS.pause.forbidden_aliases).toContain("cancel");
    expect(LIFECYCLE_CONTRACTS.pause.destructive).toBe(false);
    expect(LIFECYCLE_CONTRACTS.cancel.destructive).toBe(true);
  });

  it("TUI pause message is non-destructive; cancel is destructive", () => {
    expect(taskControlMessage("pause").destructive).toBe(false);
    expect(taskControlMessage("cancel").destructive).toBe(true);
    expect(taskControlMessage("pause").message_pt.toLowerCase()).not.toMatch(/kill|matar/);
  });

  it("adapter can declare pause unsupported without aliasing cancel", () => {
    const caps = declareAdapterLifecycle("cursor-cli", {
      pause: false,
      cancel: true,
      detach: true,
    });
    expect(isLifecycleSupported(caps, "pause")).toBe(false);
    expect(isLifecycleSupported(caps, "cancel")).toBe(true);
  });

  it("pauseOwnedRuns and cancelOwnedRuns are distinct APIs (not aliases)", () => {
    expect(pauseOwnedRuns).not.toBe(cancelOwnedRuns);
    const tmpPause = pauseOwnedRuns({ workspace: os.tmpdir(), work_id: "no-such-work" });
    const tmpCancel = cancelOwnedRuns({ workspace: os.tmpdir(), work_id: "no-such-work" });
    expect(tmpPause.action).toBe("pause");
    expect(tmpCancel.action).toBe("cancel");
    expect(tmpPause.message_pt.toLowerCase()).toMatch(/pause|sigstop|jornada/);
    expect(tmpCancel.message_pt.toLowerCase()).toMatch(/cancel|encerr/);
  });
});

describe("V5.1 M01 — dry-run without vendor CLI", () => {
  let tmp: string;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "m01-dry-"));
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it("writes prompt only — no process spawn when CLI absent", async () => {
    const prevPath = process.env.PATH;
    process.env.PATH = "/usr/bin:/bin"; // unlikely to contain claude
    try {
      const paths = resolveV3DataPaths(tmp);
      const driver = getAdapterDriver("claude-code");
      const result = await driver.invoke(paths, {
        work_id: "w-dry",
        task_id: "t-dry",
        provider_mode: "mock",
        note: "dry-run probe",
      });
      expect(result.status).toBe("accepted");
      expect(result.code).toBe("DRY_RUN_PROMPT_WRITTEN");
      expect(result.bridge_ref).toBeTruthy();
      const sessions = new ProcessSessionStore(path.join(paths.root, "process-sessions"));
      const rec = sessions.get("w-dry", result.bridge_ref!);
      expect(rec?.status).toBe("dry_run");
      expect(rec?.pid).toBeUndefined();
      expect(existsSync(rec!.prompt_path!)).toBe(true);
    } finally {
      process.env.PATH = prevPath;
    }
  });
});

describe("V5.1 M01 — acceptance criteria honesty", () => {
  let tmp: string;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "m01-crit-"));
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it("refuses placeholder-only criteria on create", () => {
    const store = new GoalContractStore(tmp);
    expect(() =>
      store.create({
        goal_contract_id: "g-ph",
        objective: "x",
        criteria: [
          {
            id: "c1",
            description: "placeholder",
            mandatory: true,
            verification: [],
            evidence_required: [],
          },
        ],
      }),
    ).toThrow(GoalContractError);
  });

  it("empty criteria → criteria_undefined; no fictitious TRUE_FULL_PASS", () => {
    const contract: GoalContract = {
      kind: "GoalContract",
      goal_contract_id: "g-empty",
      version: 1,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      objective: "no criteria yet",
      scope: [],
      out_of_scope: [],
      functional_requirements: [],
      non_functional_requirements: [],
      constraints: [],
      dependencies: [],
      risks: [],
      criteria: [],
    };
    const r = evaluateTrueFullPassHonest(contract);
    expect(r.eligible).toBe(false);
    expect(r.criteria_defined).toBe(false);
    expect(r.work_state).toBe("NOT_PASS");
    expect(r.reasons).toContain("criteria_undefined_or_placeholder");
  });

  it("suggested unapproved criteria are refused", () => {
    const { kept, refused } = refusePlaceholderCriteria([
      {
        id: "s1",
        description: "real suggested criterion",
        mandatory: true,
        verification: [],
        evidence_required: [],
        origin: "suggested",
        approved: false,
      },
    ]);
    expect(kept).toHaveLength(0);
    expect(refused[0]?.reason).toBe("suggested_unapproved");
  });
});

describe("V5.1 M01 — timeout layers + cooperative cancel", () => {
  it("resolveAttemptTimeouts separates spawn/progress/total", () => {
    const t = resolveAttemptTimeouts({
      timeouts: { spawn_boot_ms: 5_000, progress_idle_ms: 20_000, total_ms: 60_000 },
    });
    expect(t.spawn_boot_ms).toBe(5_000);
    expect(t.progress_idle_ms).toBe(20_000);
    expect(t.total_ms).toBe(60_000);
  });

  it("timeout uses total_ms and escalates SIGTERM→SIGKILL (partial evidence)", async () => {
    const runner = new DefaultExecutionRunner();
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "m01-to-"));
    try {
      const result = await runner.run({
        argv: ["/bin/sleep", "30"],
        cwd: tmp,
        workspace_root: tmp,
        timeouts: { total_ms: 400, spawn_boot_ms: 200, progress_idle_ms: 400 },
        kill_grace_ms: 100,
      });
      expect(result.status).toBe("timeout");
      expect(result.duration_ms).toBeGreaterThanOrEqual(300);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});

describe("V5.1 M01 — workspace dirty baseline", () => {
  let tmp: string;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "m01-dirty-"));
    spawnSync("git", ["init"], { cwd: tmp, encoding: "utf-8" });
    spawnSync("git", ["config", "user.email", "m01@test"], { cwd: tmp });
    spawnSync("git", ["config", "user.name", "m01"], { cwd: tmp });
    writeFileSync(path.join(tmp, "pre.txt"), "pre");
    spawnSync("git", ["add", "pre.txt"], { cwd: tmp });
    spawnSync("git", ["commit", "-m", "init"], { cwd: tmp });
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it("does not attribute pre-existing dirty paths to Attempt", () => {
    writeFileSync(path.join(tmp, "pre.txt"), "dirty-before");
    const baseline = captureGitBaseline(tmp, "warn");
    expect(baseline.dirty).toBe(true);
    expect(baseline.pre_existing_paths).toContain("pre.txt");

    writeFileSync(path.join(tmp, "new-from-attempt.txt"), "after");
    const diff = computeAttributableDiff(tmp, baseline, { attempt_id: "att-1" });
    expect(diff.attributable_paths).toContain("new-from-attempt.txt");
    expect(diff.attributable_paths).not.toContain("pre.txt");
    expect(diff.pre_existing_unchanged_or_still_dirty).toContain("pre.txt");
  });

  it("refuse policy blocks dirty proceed", () => {
    writeFileSync(path.join(tmp, "pre.txt"), "x");
    const baseline = captureGitBaseline(tmp, "refuse");
    expect(baseline.policy_decision).toBe("refuse");
  });
});

describe("V5.1 M01 — Work open crash reconcile", () => {
  let tmp: string;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "m01-wo-"));
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it("crash mid-steps leaves reconcilable intent; reconcile commits", () => {
    const store = new WorkOpenIntentStore(tmp);
    const intent = store.begin("w-open");
    expect(intent.status).toBe("intent");
    store.markStep("w-open", "state_db_work", "done");
    store.markStep("w-open", "goal_contract", "done");
    // crash before task_graph + work_ledger
    const mid = store.load("w-open")!;
    expect(mid.steps.filter((s) => s.status === "pending")).toHaveLength(2);

    const done = store.reconcile("w-open", {
      task_graph: () => {
        mkdirSync(path.join(tmp, "graph"), { recursive: true });
      },
      work_ledger: () => {
        writeFileSync(path.join(tmp, "ledger.json"), "{}");
      },
    });
    expect(done.status).toBe("committed");
    expect(done.steps.every((s) => s.status === "done")).toBe(true);
  });

  it("failed step aborts without leaving committed inconsistent state", () => {
    const store = new WorkOpenIntentStore(tmp);
    store.begin("w-fail");
    store.markStep("w-fail", "state_db_work", "done");
    const aborted = store.reconcile("w-fail", {
      goal_contract: () => {
        throw new Error("disk full");
      },
    });
    expect(aborted.status).toBe("aborted");
    expect(() => store.commit("w-fail")).toThrow(WorkOpenError);
  });
});

describe("V5.1 M01 — env gate classification", () => {
  it("classifyEnvGate returns blocked_by_environment when missing", () => {
    expect(
      classifyEnvGate([{ id: "bwrap", available: false }]),
    ).toBe("blocked_by_environment");
    expect(classifyEnvGate([{ id: "bwrap", available: true }])).toBe("passed");
  });
});
