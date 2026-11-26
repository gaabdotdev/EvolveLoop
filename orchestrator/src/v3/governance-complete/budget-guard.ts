/**
 * V5.1 M09B — Hierarchical Budget Guard.
 * Controla e bloqueia execuções quando limites de tokens, custo, chamadas ou duração são violados.
 */

import type { BudgetLimits, BudgetUsage } from "./types.js";

export interface BudgetCheckResult {
  allowed: boolean;
  reason?: string;
  exceeded_metric?: "tool_invocations" | "tokens" | "cost_usd" | "duration_ms";
}

export class BudgetGuard {
  private usages = new Map<string, BudgetUsage>();

  public getOrCreateUsage(scopeKey: string): BudgetUsage {
    let usage = this.usages.get(scopeKey);
    if (!usage) {
      usage = {
        tool_invocations: 0,
        tokens: 0,
        cost_usd: 0,
        start_time_ms: Date.now(),
      };
      this.usages.set(scopeKey, usage);
    }
    return usage;
  }

  public recordUsage(
    scopeKey: string,
    delta: { tool_invocations?: number; tokens?: number; cost_usd?: number }
  ): BudgetUsage {
    const usage = this.getOrCreateUsage(scopeKey);
    if (delta.tool_invocations) usage.tool_invocations += delta.tool_invocations;
    if (delta.tokens) usage.tokens += delta.tokens;
    if (delta.cost_usd) usage.cost_usd += delta.cost_usd;
    return usage;
  }

  public checkBudget(scopeKey: string, limits?: BudgetLimits): BudgetCheckResult {
    if (!limits) {
      return { allowed: true };
    }

    const usage = this.getOrCreateUsage(scopeKey);
    const durationMs = Date.now() - usage.start_time_ms;

    if (limits.max_tool_invocations !== undefined && usage.tool_invocations >= limits.max_tool_invocations) {
      return {
        allowed: false,
        reason: `Tool invocations limit reached: ${usage.tool_invocations}/${limits.max_tool_invocations}`,
        exceeded_metric: "tool_invocations",
      };
    }

    if (limits.max_tokens !== undefined && usage.tokens >= limits.max_tokens) {
      return {
        allowed: false,
        reason: `Token limit reached: ${usage.tokens}/${limits.max_tokens}`,
        exceeded_metric: "tokens",
      };
    }

    if (limits.max_cost_usd !== undefined && usage.cost_usd >= limits.max_cost_usd) {
      return {
        allowed: false,
        reason: `Cost limit reached: $${usage.cost_usd.toFixed(2)}/$${limits.max_cost_usd.toFixed(2)}`,
        exceeded_metric: "cost_usd",
      };
    }

    if (limits.max_duration_ms !== undefined && durationMs >= limits.max_duration_ms) {
      return {
        allowed: false,
        reason: `Duration limit reached: ${durationMs}ms/${limits.max_duration_ms}ms`,
        exceeded_metric: "duration_ms",
      };
    }

    return { allowed: true };
  }
}
