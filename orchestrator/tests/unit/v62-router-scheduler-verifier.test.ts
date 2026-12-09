import { describe, it, expect } from "vitest";
import {
  HybridModelRouter,
  ModelIntelligenceStore,
  DynamicWorkerScheduler,
  evaluateEconomicDelegation,
  evaluateAdaptiveStop,
  HierarchicalBudgetPool,
  GlobalTokenEconomyGateway,
  MandatoryVerificationEngine,
  isVerificationStillValid,
  type ModelCandidate,
} from "../../src/v3/token-economy/v62/index.js";

const LOCAL: ModelCandidate = {
  model_id: "qwen3:8b",
  provider_id: "ollama",
  location: "local",
  version: "8b-v1",
  cost_per_1k_input_usd: 0,
  cost_per_1k_output_usd: 0,
  max_context_tokens: 32_000,
  supported_roles: ["orchestrator", "worker", "verifier"],
  available: true,
};

const CLOUD: ModelCandidate = {
  model_id: "anthropic/claude-sonnet-4",
  provider_id: "openrouter",
  location: "cloud",
  version: "4.0",
  cost_per_1k_input_usd: 0.003,
  cost_per_1k_output_usd: 0.015,
  max_context_tokens: 200_000,
  supported_roles: ["orchestrator", "worker", "verifier"],
  available: true,
};

describe("V6.2 M02/M03/M05 — Hybrid Router, Dynamic Scheduler & Mandatory Verification", () => {
  it("routes local-first and emits auditable escalation event when escalating to cloud", () => {
    const intel = new ModelIntelligenceStore();
    intel.recordOutcome({
      model_id: "qwen3:8b",
      model_version: "8b-v1",
      category: "simple_edit",
      success: true,
      verification_passed: true,
      tokens: 800,
      cost_usd: 0,
      latency_ms: 400,
    });
    expect(intel.score("qwen3:8b", "simple_edit")?.low_confidence).toBe(true);

    const router = new HybridModelRouter([LOCAL, CLOUD], intel);

    const localChoice = router.route({
      role: "worker",
      category: "simple_edit",
      estimated_tokens: 1500,
      budget_remaining_tokens: 10_000,
      complexity: 2,
    });
    expect(localChoice.selected?.location).toBe("local");
    expect(localChoice.escalated).toBe(false);

    const escalated = router.route({
      role: "worker",
      category: "refactor",
      estimated_tokens: 4000,
      budget_remaining_tokens: 10_000,
      complexity: 5,
    });
    expect(escalated.selected?.location).toBe("cloud");
    expect(escalated.escalated).toBe(true);
    expect(escalated.escalation_event?.from_model).toBe("qwen3:8b");
    expect(router.getEscalations().length).toBe(1);

    // Local-only policy blocks cloud egress
    const localOnly = router.route({
      role: "worker",
      category: "refactor",
      estimated_tokens: 4000,
      budget_remaining_tokens: 10_000,
      complexity: 5,
      local_only: true,
    });
    expect(localOnly.selected?.location).toBe("local");
  });

  it("blocks uneconomic microtask delegation and enforces file ownership + backpressure + adaptive stop", () => {
    // Trivial microtasks -> single-agent wins
    const micro = evaluateEconomicDelegation({
      tasks: [
        {
          task_id: "t1",
          description: "fix typo A",
          estimated_tokens: 300,
          owned_files: ["a.ts"],
          dependencies: [],
          complexity: 1,
        },
        {
          task_id: "t2",
          description: "fix typo B",
          estimated_tokens: 300,
          owned_files: ["b.ts"],
          dependencies: [],
          complexity: 1,
        },
      ],
      available_worker_slots: 4,
    });
    expect(micro.delegate_multi_agent).toBe(false);
    expect(micro.reason).toContain("microtasks_overhead_exceeds_benefit");

    // Independent substantial tasks -> multi-agent justified
    const substantial = evaluateEconomicDelegation({
      tasks: [
        {
          task_id: "t1",
          description: "implement module A",
          estimated_tokens: 2500,
          owned_files: ["src/a.ts"],
          dependencies: [],
          complexity: 3,
        },
        {
          task_id: "t2",
          description: "implement module B",
          estimated_tokens: 2500,
          owned_files: ["src/b.ts"],
          dependencies: [],
          complexity: 3,
        },
      ],
      available_worker_slots: 4,
    });
    expect(substantial.delegate_multi_agent).toBe(true);
    expect(substantial.recommended_workers).toBe(2);

    // Backpressure + file ownership conflict
    const sched = new DynamicWorkerScheduler({ floor: 1, ceiling: 3 });
    expect(sched.observeHostPressure({ localTelemetry: { cpuPercent: 98 } })).toBe(2);
    const w1 = sched.spawnWorker({ task_id: "t1", owned_files: ["src/a.ts"] });
    sched.transition(w1.worker_id, "ACTIVE");
    expect(() =>
      sched.spawnWorker({ task_id: "t2", owned_files: ["src/a.ts"] }),
    ).toThrow(/File ownership conflict/);

    // Adaptive Stopping Engine never produces false success
    const stopBlocked = evaluateAdaptiveStop({
      all_criteria_satisfied: false,
      deterministic_checks_passed: false,
      ai_verification_passed: false,
      attempts_used: 3,
      max_attempts: 3,
      tokens_used: 5000,
      max_tokens: 10000,
      elapsed_ms: 1000,
      max_wall_time_ms: 60000,
      consecutive_no_progress: 0,
    });
    expect(stopBlocked.should_stop).toBe(true);
    expect(stopBlocked.terminal_state).toBe("BLOCKED");
  });

  it("enforces Mandatory Verification: deterministic failure overrides positive AI opinion and diff change invalidates approval", async () => {
    const pool = new HierarchicalBudgetPool("run-ver", { max_tokens: 10_000 });
    const router = new HybridModelRouter([LOCAL]);
    const gw = new GlobalTokenEconomyGateway({
      run_id: "run-ver",
      budget_pool: pool,
      router,
      executor: async () => ({
        output: JSON.stringify({
          status: "PASS",
          confidence: 0.95,
          summary: "Looks good",
          findings: [],
          unsupported_claims: [],
        }),
        usage: { input_tokens: 200, output_tokens: 60, provenance: "reported" },
      }),
    });

    const engine = new MandatoryVerificationEngine(gw);

    // 1. Failing deterministic check MUST override positive AI verdict
    const failed = await engine.verify({
      scope_id: "run-ver",
      goal: "Add feature",
      acceptance_criteria: ["unit tests pass"],
      diff: "+export const a = 1;",
      environment_fingerprint: "node22",
      deterministic_checks: [
        { name: "vitest", passed: false, exit_code: 1, summary: "1 test failed" },
      ],
    });
    expect(failed.status).toBe("FAIL");
    expect(failed.ai_verdict_raw).toBe("PASS");
    expect(failed.requires_recovery).toBe(true);

    // 2. Passing deterministic + AI -> PASS bound to hashes
    const passed = await engine.verify({
      scope_id: "run-ver",
      goal: "Add feature",
      acceptance_criteria: ["unit tests pass"],
      diff: "+export const a = 2;",
      environment_fingerprint: "node22",
      deterministic_checks: [
        { name: "vitest", passed: true, exit_code: 0, summary: "all passed" },
      ],
    });
    expect(passed.status).toBe("PASS");

    // 3. Modifying diff automatically invalidates prior approval
    const validity = isVerificationStillValid(passed, {
      diff: "+export const a = 3;",
      acceptance_criteria: ["unit tests pass"],
      environment_fingerprint: "node22",
      deterministic_checks: [
        { name: "vitest", passed: true, exit_code: 0, summary: "all passed" },
      ],
    });
    expect(validity.valid).toBe(false);
    expect(validity.invalidated_by).toContain("diff_hash");
  });
});
