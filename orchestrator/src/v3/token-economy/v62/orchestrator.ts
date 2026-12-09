/**
 * EvolveLoop V6.2 — M06: End-to-End Token-Efficient Multi-Agent Orchestrator.
 *
 * Connects M01–M05 in a single deterministic, auditable pipeline:
 * Goal → Analysis/Decomposition → Budget Allocation (with Verification Reserve)
 * → Economic Delegation Gate → Dynamic Worker Scheduler → Global Token Economy Gateway
 * → Hybrid Model Router + Context Compiler → Worker Execution → Artifact Exchange
 * → Deterministic Validation → Mandatory Independent AI Verification
 * → Adaptive Stopping / Recovery → Core Acceptance (COMPLETED | BLOCKED | INCONCLUSIVE)
 */

import {
  HierarchicalBudgetPool,
  type BudgetLimits,
} from "./budget-inheritance.js";
import {
  ArtifactStore,
  type ArtifactReference,
} from "./cache-and-artifacts.js";
import {
  DynamicWorkerScheduler,
  evaluateAdaptiveStop,
  evaluateEconomicDelegation,
  type DelegationGateDecision,
  type SchedulableTask,
} from "./dynamic-scheduler.js";
import { GlobalTokenEconomyGateway } from "./gateway.js";
import {
  MandatoryVerificationEngine,
  type DeterministicCheckResult,
  type VerificationRecord,
} from "./verification-engine.js";

export interface V62OrchestrationGoal {
  run_id: string;
  goal: string;
  acceptance_criteria: string[];
  tasks: SchedulableTask[];
  budget: BudgetLimits;
  max_worker_slots: number;
  environment_fingerprint: string;
  local_only?: boolean;
}

export interface V62WorkerExecutionHook {
  runTask(input: {
    worker_id: string;
    task: SchedulableTask;
    gateway: GlobalTokenEconomyGateway;
    scope_id: string;
    attempt: number;
  }): Promise<{
    diff: string;
    summary: string;
    deterministic_checks: DeterministicCheckResult[];
  }>;
}

export interface V62OrchestrationResult {
  run_id: string;
  terminal_state: "COMPLETED" | "BLOCKED" | "INCONCLUSIVE";
  reason: string;
  delegation_decision: DelegationGateDecision;
  verifications: VerificationRecord[];
  artifacts: ArtifactReference[];
  metrics: ReturnType<GlobalTokenEconomyGateway["summarizeMetrics"]>;
  budget_snapshot: ReturnType<HierarchicalBudgetPool["snapshot"]>;
  attempts_total: number;
}

export class V62MultiAgentOrchestrator {
  private readonly gateway: GlobalTokenEconomyGateway;
  private readonly scheduler: DynamicWorkerScheduler;
  private readonly artifacts: ArtifactStore;
  private readonly verifier: MandatoryVerificationEngine;

  constructor(opts: {
    gateway: GlobalTokenEconomyGateway;
    max_worker_slots?: number;
  }) {
    this.gateway = opts.gateway;
    this.scheduler = new DynamicWorkerScheduler({
      floor: 1,
      ceiling: opts.max_worker_slots ?? 4,
    });
    this.artifacts = new ArtifactStore();
    this.verifier = new MandatoryVerificationEngine(opts.gateway);
  }

  async execute(
    goal: V62OrchestrationGoal,
    workerHook: V62WorkerExecutionHook,
  ): Promise<V62OrchestrationResult> {
    const startedAt = Date.now();
    const budgetPool = this.gateway.getBudgetPool();
    const runScopeId = budgetPool.getRunScopeId();

    // 1. Economic Delegation Gate
    const delegation = evaluateEconomicDelegation({
      tasks: goal.tasks,
      available_worker_slots: Math.min(
        goal.max_worker_slots,
        this.scheduler.getMaxConcurrentWorkers(),
      ),
    });

    const verifications: VerificationRecord[] = [];
    let attemptsTotal = 0;
    const maxAttempts = goal.budget.max_attempts ?? 3;
    const maxWallTimeMs = goal.budget.max_wall_time_ms ?? 120_000;
    let consecutiveNoProgress = 0;
    let lastDiffHash = "";

    // Allocate a dedicated verifier scope under root (can use verification reserve)
    const verifierScopeId = `${runScopeId}:verifier`;
    budgetPool.allocateChild({
      scope_id: verifierScopeId,
      parent_scope_id: runScopeId,
      role: "verifier",
      requested_limits: {
        max_tokens: budgetPool.getVerificationReserveTokens(),
        max_attempts: maxAttempts + 2,
      },
    });

    // Execute tasks (respecting delegation decision)
    let allPassed = false;
    let lastReason = "initialized";
    let terminalState: V62OrchestrationResult["terminal_state"] = "BLOCKED";

    while (attemptsTotal < maxAttempts) {
      attemptsTotal += 1;
      let combinedDiff = "";
      const allDeterministicChecks: DeterministicCheckResult[] = [];

      const workerLimit = delegation.delegate_multi_agent
        ? delegation.recommended_workers
        : 1;

      // Process tasks in batches respecting workerLimit and file ownership
      for (let i = 0; i < goal.tasks.length; i += workerLimit) {
        const batch = goal.tasks.slice(i, i + workerLimit);
        await Promise.all(
          batch.map(async (task) => {
            const workerScopeId = `${runScopeId}:task:${task.task_id}:att:${attemptsTotal}`;
            budgetPool.allocateChild({
              scope_id: workerScopeId,
              parent_scope_id: runScopeId,
              role: "worker",
              requested_limits: {
                max_tokens: Math.max(task.estimated_tokens * 2, 1500),
                max_attempts: 2,
              },
            });

            const worker = this.scheduler.spawnWorker({
              task_id: task.task_id,
              owned_files: task.owned_files,
              depth: 1,
            });
            this.scheduler.transition(worker.worker_id, "ACTIVE");

            const execOut = await workerHook.runTask({
              worker_id: worker.worker_id,
              task,
              gateway: this.gateway,
              scope_id: workerScopeId,
              attempt: attemptsTotal,
            });

            this.scheduler.transition(worker.worker_id, "SUBMITTED");
            this.artifacts.put({
              kind: "diff",
              producer_role: "worker",
              producer_id: worker.worker_id,
              summary: execOut.summary,
              content: execOut.diff,
            });
            combinedDiff += `\n${execOut.diff}`;
            allDeterministicChecks.push(...execOut.deterministic_checks);
            this.scheduler.transition(worker.worker_id, "COMPLETED");
          }),
        );
      }

      // Mandatory Verification (Deterministic + Independent AI via Gateway)
      const ver = await this.verifier.verify({
        scope_id: verifierScopeId,
        goal: goal.goal,
        acceptance_criteria: goal.acceptance_criteria,
        diff: combinedDiff.trim(),
        environment_fingerprint: goal.environment_fingerprint,
        deterministic_checks: allDeterministicChecks,
        local_only: goal.local_only,
      });
      verifications.push(ver);
      this.artifacts.put({
        kind: "verification_record",
        producer_role: "verifier",
        producer_id: ver.verification_id,
        summary: `${ver.status}: ${ver.summary}`,
        content: JSON.stringify(ver),
      });

      if (ver.bindings.diff_hash === lastDiffHash && ver.status !== "PASS") {
        consecutiveNoProgress += 1;
      } else {
        consecutiveNoProgress = 0;
        lastDiffHash = ver.bindings.diff_hash;
      }

      allPassed = ver.status === "PASS";
      const stop = evaluateAdaptiveStop({
        all_criteria_satisfied: allPassed,
        deterministic_checks_passed: ver.deterministic_all_passed,
        ai_verification_passed: ver.status === "PASS",
        attempts_used: attemptsTotal,
        max_attempts: maxAttempts,
        tokens_used: budgetPool.getSubtreeTokens(runScopeId),
        max_tokens: goal.budget.max_tokens,
        elapsed_ms: Date.now() - startedAt,
        max_wall_time_ms: maxWallTimeMs,
        consecutive_no_progress: consecutiveNoProgress,
      });

      if (stop.should_stop) {
        terminalState =
          stop.terminal_state === "CONTINUE" ? "BLOCKED" : stop.terminal_state;
        lastReason = stop.reason;
        break;
      }
    }

    const acceptedCriteria = allPassed ? goal.acceptance_criteria.length : 0;
    return {
      run_id: goal.run_id,
      terminal_state: terminalState,
      reason: lastReason,
      delegation_decision: delegation,
      verifications,
      artifacts: this.artifacts.listReferences(),
      metrics: this.gateway.summarizeMetrics(Math.max(1, acceptedCriteria)),
      budget_snapshot: budgetPool.snapshot(),
      attempts_total: attemptsTotal,
    };
  }
}
