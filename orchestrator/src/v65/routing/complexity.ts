/**
 * Task complexity assessment + budget tracking for smart routing.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { appendV65Event } from "../events.js";
import { budgetsPath, ensureV65Dirs } from "../paths.js";
import type { BudgetSnapshot, TokenMeasureKind } from "../types.js";

export type TaskComplexity = "trivial" | "small" | "medium" | "complex" | "review" | "deterministic";

export interface ComplexityAssessment {
  complexity: TaskComplexity;
  prefer_deterministic: boolean;
  suggested_model_tier: "economy" | "standard" | "high";
  reasons: string[];
}

export function assessTaskComplexity(input: {
  objective: string;
  files_touched?: number;
  requires_architecture?: boolean;
  is_test_only?: boolean;
  is_search_only?: boolean;
}): ComplexityAssessment {
  const reasons: string[] = [];
  const obj = input.objective.toLowerCase();

  if (input.is_search_only || /^(busca|search|find|list|mostrar)\b/i.test(obj)) {
    reasons.push("operação de busca/listagem");
    return {
      complexity: "deterministic",
      prefer_deterministic: true,
      suggested_model_tier: "economy",
      reasons,
    };
  }
  if (input.is_test_only || /\b(test|teste|typecheck|lint|build)\b/i.test(obj)) {
    reasons.push("verificação determinística");
    return {
      complexity: "deterministic",
      prefer_deterministic: true,
      suggested_model_tier: "economy",
      reasons,
    };
  }
  if (input.requires_architecture || /\b(arquitectura|architecture|redesign|migrat)/i.test(obj)) {
    reasons.push("mudança arquitectural");
    return {
      complexity: "complex",
      prefer_deterministic: false,
      suggested_model_tier: "high",
      reasons,
    };
  }
  if ((input.files_touched ?? 0) <= 2 && obj.length < 120) {
    reasons.push("alteração pequena");
    return {
      complexity: "small",
      prefer_deterministic: false,
      suggested_model_tier: "economy",
      reasons,
    };
  }
  if (/\b(review|revisão|auditoria)\b/i.test(obj)) {
    reasons.push("revisão");
    return {
      complexity: "review",
      prefer_deterministic: false,
      suggested_model_tier: "standard",
      reasons,
    };
  }
  reasons.push("desenvolvimento médio");
  return {
    complexity: "medium",
    prefer_deterministic: false,
    suggested_model_tier: "standard",
    reasons,
  };
}

export function loadBudgets(workspace: string): BudgetSnapshot {
  const path = budgetsPath(workspace);
  if (!existsSync(path)) {
    return {
      consumed_input_tokens: 0,
      consumed_output_tokens: 0,
      input_kind: "unavailable",
      output_kind: "unavailable",
      cost_usd: null,
    };
  }
  return JSON.parse(readFileSync(path, "utf8")) as BudgetSnapshot;
}

export function recordTokenUsage(
  workspace: string,
  usage: {
    execution_id?: string;
    input_tokens?: number | null;
    output_tokens?: number | null;
    input_kind?: TokenMeasureKind;
    output_kind?: TokenMeasureKind;
    latency_ms?: number;
    cost_usd?: number | null;
  },
): BudgetSnapshot {
  ensureV65Dirs(workspace);
  const prev = loadBudgets(workspace);
  const inputKind: TokenMeasureKind =
    usage.input_tokens == null
      ? "unavailable"
      : usage.input_kind ?? "reported";
  const outputKind: TokenMeasureKind =
    usage.output_tokens == null
      ? "unavailable"
      : usage.output_kind ?? "reported";

  const next: BudgetSnapshot = {
    ...prev,
    execution_id: usage.execution_id ?? prev.execution_id,
    consumed_input_tokens:
      prev.consumed_input_tokens + Math.max(0, usage.input_tokens ?? 0),
    consumed_output_tokens:
      prev.consumed_output_tokens + Math.max(0, usage.output_tokens ?? 0),
    input_kind: inputKind,
    output_kind: outputKind,
    latency_ms: usage.latency_ms ?? prev.latency_ms,
    cost_usd:
      usage.cost_usd == null
        ? prev.cost_usd ?? null
        : (prev.cost_usd ?? 0) + usage.cost_usd,
  };
  writeFileSync(budgetsPath(workspace), JSON.stringify(next, null, 2), "utf8");
  appendV65Event(workspace, "BUDGET_UPDATED", {
    ...next,
    note: "reported≠estimated — kinds gravados explicitamente",
  }, { execution_id: next.execution_id });
  return next;
}
