/**
 * EvolveLoop V6.2 — M01: Hierarchical Budget Inheritance, Verification Reserve
 * & Predictive Token Budgeting.
 *
 * Enforces:
 * - Hierarchical budgets: Run → Role → Task → Agent → Subagent → Attempt
 * - Protected `verification_reserve_ratio` (default 0.15) that workers CANNOT consume
 * - Zero double-counting: child consumption rolls into parent without inflating global ledger
 * - Predictive estimation with estimate-vs-actual reconciliation and per-category calibration
 */

export type V62AgentRole =
  | "orchestrator"
  | "planner"
  | "scheduler"
  | "worker"
  | "subagent"
  | "verifier"
  | "recovery"
  | "research"
  | "memory";

export type TaskCategory =
  | "classification"
  | "decomposition"
  | "simple_edit"
  | "refactor"
  | "debugging"
  | "verification"
  | "synthesis"
  | "research";

export interface BudgetLimits {
  max_tokens: number;
  max_cost_usd?: number;
  max_attempts?: number;
  max_wall_time_ms?: number;
  max_children?: number;
  /** Fraction of run budget protected strictly for mandatory verification (default 0.15). */
  verification_reserve_ratio?: number;
  /**
   * Extra fraction withheld from workers and subagents for recovery.
   * Default 0, so existing pools keep the V6.2 verification-only reserve.
   * Recovery may use it. It cannot be spent by a worker. Verifiers keep the
   * verification reserve and are not blocked by this slice.
   */
  recovery_reserve_ratio?: number;
}

export interface BudgetScopeNode {
  scope_id: string;
  parent_scope_id?: string;
  role: V62AgentRole;
  limits: BudgetLimits;
  /** Direct consumption of this scope (never includes children to avoid double counting). */
  self_tokens: number;
  self_cost_usd: number;
  self_attempts: number;
  created_at: string;
}

export interface BudgetCheckResult {
  allowed: boolean;
  reason?: string;
  remaining_tokens: number;
  verification_reserve_tokens: number;
  available_for_role_tokens: number;
  estimated_cost_usd?: number;
}

export interface PredictiveBudgetEstimate {
  category: TaskCategory;
  model_id: string;
  estimated_input_tokens: number;
  estimated_output_tokens: number;
  estimated_total_tokens: number;
  confidence: "high" | "medium" | "low_confidence";
  sample_count: number;
  calibration_factor: number;
}

export interface BudgetReconciliationRecord {
  scope_id: string;
  category: TaskCategory;
  model_id: string;
  estimated_tokens: number;
  actual_tokens: number;
  variance_ratio: number;
  recorded_at: string;
}

export const DEFAULT_VERIFICATION_RESERVE_RATIO = 0.15;

export const BASE_CATEGORY_TOKEN_PRIORS: Record<
  TaskCategory,
  { input: number; output: number }
> = {
  classification: { input: 600, output: 150 },
  decomposition: { input: 1400, output: 500 },
  simple_edit: { input: 1800, output: 600 },
  refactor: { input: 3600, output: 1400 },
  debugging: { input: 2800, output: 900 },
  verification: { input: 2200, output: 600 },
  synthesis: { input: 1600, output: 700 },
  research: { input: 2400, output: 800 },
};

export class HierarchicalBudgetPool {
  private readonly scopes = new Map<string, BudgetScopeNode>();
  private readonly children = new Map<string, string[]>();
  private readonly calibration = new Map<
    string,
    { samples: number; ratioSum: number }
  >();
  private readonly reconciliations: BudgetReconciliationRecord[] = [];
  private readonly runScopeId: string;
  private readonly verificationReserveRatio: number;
  private readonly recoveryReserveRatio: number;

  constructor(runScopeId: string, runLimits: BudgetLimits) {
    this.runScopeId = runScopeId;
    const ratio =
      runLimits.verification_reserve_ratio ?? DEFAULT_VERIFICATION_RESERVE_RATIO;
    this.verificationReserveRatio = Math.max(0, Math.min(0.5, ratio));
    this.recoveryReserveRatio = Math.max(0, Math.min(0.5, runLimits.recovery_reserve_ratio ?? 0));
    this.scopes.set(runScopeId, {
      scope_id: runScopeId,
      role: "orchestrator",
      limits: {
        ...runLimits,
        verification_reserve_ratio: this.verificationReserveRatio,
        recovery_reserve_ratio: this.recoveryReserveRatio,
      },
      self_tokens: 0,
      self_cost_usd: 0,
      self_attempts: 0,
      created_at: new Date().toISOString(),
    });
    this.children.set(runScopeId, []);
  }

  getRunScopeId(): string {
    return this.runScopeId;
  }

  getVerificationReserveTokens(): number {
    const root = this.scopes.get(this.runScopeId)!;
    return Math.ceil(root.limits.max_tokens * this.verificationReserveRatio);
  }

  getRecoveryReserveTokens(): number {
    const root = this.scopes.get(this.runScopeId)!;
    return Math.ceil(root.limits.max_tokens * this.recoveryReserveRatio);
  }

  hasScope(scopeId: string): boolean {
    return this.scopes.has(scopeId);
  }

  /**
   * Allocate a child scope. Child limits are strictly clamped to parent remaining capacity.
   */
  allocateChild(input: {
    scope_id: string;
    parent_scope_id: string;
    role: V62AgentRole;
    requested_limits: BudgetLimits;
  }): BudgetScopeNode {
    const parent = this.scopes.get(input.parent_scope_id);
    if (!parent) {
      throw new Error(`Parent budget scope not found: ${input.parent_scope_id}`);
    }
    const existingChildren = this.children.get(input.parent_scope_id) ?? [];
    if (
      parent.limits.max_children != null &&
      existingChildren.length >= parent.limits.max_children
    ) {
      throw new Error(
        `Parent scope ${input.parent_scope_id} reached max_children (${parent.limits.max_children})`,
      );
    }

    const parentAvailable = this.getAvailableTokensForRole(
      input.parent_scope_id,
      input.role,
    );
    const clampedTokens = Math.max(
      0,
      Math.min(input.requested_limits.max_tokens, parentAvailable),
    );
    const clampedCost =
      parent.limits.max_cost_usd != null &&
      input.requested_limits.max_cost_usd != null
        ? Math.min(
            input.requested_limits.max_cost_usd,
            Math.max(
              0,
              parent.limits.max_cost_usd -
                this.getSubtreeCostUsd(input.parent_scope_id),
            ),
          )
        : input.requested_limits.max_cost_usd ?? parent.limits.max_cost_usd;

    const node: BudgetScopeNode = {
      scope_id: input.scope_id,
      parent_scope_id: input.parent_scope_id,
      role: input.role,
      limits: {
        ...input.requested_limits,
        max_tokens: clampedTokens,
        max_cost_usd: clampedCost,
      },
      self_tokens: 0,
      self_cost_usd: 0,
      self_attempts: 0,
      created_at: new Date().toISOString(),
    };
    this.scopes.set(input.scope_id, node);
    this.children.set(input.scope_id, []);
    existingChildren.push(input.scope_id);
    this.children.set(input.parent_scope_id, existingChildren);
    return node;
  }

  /**
   * Subtree total tokens (computes dynamically from self_tokens so zero double counting occurs).
   */
  getSubtreeTokens(scopeId: string): number {
    const node = this.scopes.get(scopeId);
    if (!node) return 0;
    let total = node.self_tokens;
    for (const childId of this.children.get(scopeId) ?? []) {
      total += this.getSubtreeTokens(childId);
    }
    return total;
  }

  getSubtreeCostUsd(scopeId: string): number {
    const node = this.scopes.get(scopeId);
    if (!node) return 0;
    let total = node.self_cost_usd;
    for (const childId of this.children.get(scopeId) ?? []) {
      total += this.getSubtreeCostUsd(childId);
    }
    return total;
  }

  /**
   * Computes remaining tokens available for a given role in a scope,
   * strictly protecting the verification reserve from non-verifier roles.
   */
  getAvailableTokensForRole(scopeId: string, role: V62AgentRole): number {
    const node = this.scopes.get(scopeId);
    if (!node) return 0;

    const root = this.scopes.get(this.runScopeId)!;
    const reserve = this.getVerificationReserveTokens();
    const recoveryReserve = this.getRecoveryReserveTokens();
    const runConsumed = this.getSubtreeTokens(this.runScopeId);
    const runRemaining = Math.max(0, root.limits.max_tokens - runConsumed);
    const runAvailableForRole =
      role === "verifier"
        ? runRemaining
        : role === "recovery"
          ? Math.max(0, runRemaining - reserve)
          : Math.max(0, runRemaining - reserve - recoveryReserve);

    // Also clamp by every ancestor's remaining budget
    let minAvailable = runAvailableForRole;
    let cursor: BudgetScopeNode | undefined = node;
    while (cursor) {
      const consumed = this.getSubtreeTokens(cursor.scope_id);
      const rem = Math.max(0, cursor.limits.max_tokens - consumed);
      minAvailable = Math.min(minAvailable, rem);
      cursor = cursor.parent_scope_id
        ? this.scopes.get(cursor.parent_scope_id)
        : undefined;
    }
    return minAvailable;
  }

  canSpend(
    scopeId: string,
    role: V62AgentRole,
    estimatedTokens: number,
    estimatedCostUsd = 0,
  ): BudgetCheckResult {
    const node = this.scopes.get(scopeId);
    const reserve = this.getVerificationReserveTokens();
    if (!node) {
      return {
        allowed: false,
        reason: `unknown_budget_scope:${scopeId}`,
        remaining_tokens: 0,
        verification_reserve_tokens: reserve,
        available_for_role_tokens: 0,
      };
    }

    const availableForRole = this.getAvailableTokensForRole(scopeId, role);
    const root = this.scopes.get(this.runScopeId)!;
    const totalRemaining = Math.max(
      0,
      root.limits.max_tokens - this.getSubtreeTokens(this.runScopeId),
    );

    if (
      node.limits.max_attempts != null &&
      node.self_attempts >= node.limits.max_attempts
    ) {
      return {
        allowed: false,
        reason: `max_attempts_exceeded:${node.self_attempts}/${node.limits.max_attempts}`,
        remaining_tokens: totalRemaining,
        verification_reserve_tokens: reserve,
        available_for_role_tokens: availableForRole,
      };
    }

    if (estimatedTokens > availableForRole) {
      const recoveryReserve = this.getRecoveryReserveTokens();
      const hitReserve =
        role !== "verifier" &&
        estimatedTokens <= totalRemaining &&
        totalRemaining - estimatedTokens < reserve;
      const hitRecovery =
        !hitReserve &&
        role !== "verifier" &&
        role !== "recovery" &&
        recoveryReserve > 0 &&
        estimatedTokens <= Math.max(0, totalRemaining - reserve);
      return {
        allowed: false,
        reason: hitReserve
          ? `verification_reserve_protected:reserve=${reserve},remaining=${totalRemaining}`
          : hitRecovery
            ? `recovery_reserve_protected:reserve=${recoveryReserve},remaining=${totalRemaining}`
            : `budget_exceeded:requested=${estimatedTokens},available=${availableForRole}`,
        remaining_tokens: totalRemaining,
        verification_reserve_tokens: reserve,
        available_for_role_tokens: availableForRole,
      };
    }

    if (
      node.limits.max_cost_usd != null &&
      this.getSubtreeCostUsd(scopeId) + estimatedCostUsd >
        node.limits.max_cost_usd
    ) {
      return {
        allowed: false,
        reason: `cost_budget_exceeded:limit=${node.limits.max_cost_usd}`,
        remaining_tokens: totalRemaining,
        verification_reserve_tokens: reserve,
        available_for_role_tokens: availableForRole,
        estimated_cost_usd: estimatedCostUsd,
      };
    }

    return {
      allowed: true,
      remaining_tokens: totalRemaining,
      verification_reserve_tokens: reserve,
      available_for_role_tokens: availableForRole,
      estimated_cost_usd: estimatedCostUsd,
    };
  }

  /**
   * Record actual consumption on a specific scope (only increments self_* so no double counting).
   */
  recordSpend(input: {
    scope_id: string;
    tokens: number;
    cost_usd?: number;
    count_attempt?: boolean;
  }): void {
    const node = this.scopes.get(input.scope_id);
    if (!node) {
      throw new Error(`Budget scope not found: ${input.scope_id}`);
    }
    node.self_tokens += Math.max(0, Math.trunc(input.tokens));
    if (typeof input.cost_usd === "number" && Number.isFinite(input.cost_usd)) {
      node.self_cost_usd += Math.max(0, input.cost_usd);
    }
    if (input.count_attempt !== false) {
      node.self_attempts += 1;
    }
  }

  /**
   * Predictive Token Budgeting: estimate tokens before execution using calibrated history.
   */
  predictTokens(
    category: TaskCategory,
    modelId: string,
    contextMultiplier = 1.0,
  ): PredictiveBudgetEstimate {
    const prior = BASE_CATEGORY_TOKEN_PRIORS[category];
    const key = `${category}::${modelId}`;
    const hist = this.calibration.get(key);
    const factor =
      hist && hist.samples > 0
        ? Math.max(0.5, Math.min(2.5, hist.ratioSum / hist.samples))
        : 1.0;
    const mult = Math.max(0.5, Math.min(3.0, contextMultiplier));
    const inputEst = Math.ceil(prior.input * factor * mult);
    const outputEst = Math.ceil(prior.output * factor);
    const sampleCount = hist?.samples ?? 0;
    const confidence =
      sampleCount >= 10
        ? "high"
        : sampleCount >= 3
          ? "medium"
          : "low_confidence";

    return {
      category,
      model_id: modelId,
      estimated_input_tokens: inputEst,
      estimated_output_tokens: outputEst,
      estimated_total_tokens: inputEst + outputEst,
      confidence,
      sample_count: sampleCount,
      calibration_factor: Number(factor.toFixed(3)),
    };
  }

  /**
   * Reconcile estimate vs actual consumption and update calibration model.
   */
  reconcile(input: {
    scope_id: string;
    category: TaskCategory;
    model_id: string;
    estimated_tokens: number;
    actual_tokens: number;
  }): BudgetReconciliationRecord {
    const est = Math.max(1, input.estimated_tokens);
    const actual = Math.max(0, input.actual_tokens);
    const ratio = actual / est;
    const key = `${input.category}::${input.model_id}`;
    const prev = this.calibration.get(key) ?? { samples: 0, ratioSum: 0 };
    this.calibration.set(key, {
      samples: prev.samples + 1,
      ratioSum: prev.ratioSum + ratio,
    });
    const rec: BudgetReconciliationRecord = {
      scope_id: input.scope_id,
      category: input.category,
      model_id: input.model_id,
      estimated_tokens: est,
      actual_tokens: actual,
      variance_ratio: Number(ratio.toFixed(3)),
      recorded_at: new Date().toISOString(),
    };
    this.reconciliations.push(rec);
    return rec;
  }

  snapshot(): {
    run_scope_id: string;
    total_consumed_tokens: number;
    total_consumed_cost_usd: number;
    verification_reserve_tokens: number;
    scopes: Array<
      BudgetScopeNode & { subtree_tokens: number; subtree_cost_usd: number }
    >;
    reconciliations: BudgetReconciliationRecord[];
  } {
    const scopes = Array.from(this.scopes.values()).map((s) => ({
      ...s,
      subtree_tokens: this.getSubtreeTokens(s.scope_id),
      subtree_cost_usd: Number(this.getSubtreeCostUsd(s.scope_id).toFixed(6)),
    }));
    return {
      run_scope_id: this.runScopeId,
      total_consumed_tokens: this.getSubtreeTokens(this.runScopeId),
      total_consumed_cost_usd: Number(
        this.getSubtreeCostUsd(this.runScopeId).toFixed(6),
      ),
      verification_reserve_tokens: this.getVerificationReserveTokens(),
      scopes,
      reconciliations: [...this.reconciliations],
    };
  }
}
