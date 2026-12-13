/**
 * EvolveLoop V6.2 — M01: Global Token Economy Gateway, Global Token Ledger
 * & Conservative Token Economy Feedback Loop (Shadow Mode + Rollback).
 *
 * ALL native inference calls MUST pass through `GlobalTokenEconomyGateway.invoke()`.
 * Direct provider invocations outside the gateway are prohibited by architectural test.
 */

import { estimateProxyTokens } from "../prune-retrieved.js";
import {
  HierarchicalBudgetPool,
  type TaskCategory,
  type V62AgentRole,
} from "./budget-inheritance.js";
import {
  ContextCompiler,
  type CompiledContext,
  type ContextItem,
  type ContextLevel,
} from "./context-compiler.js";
import {
  MultiLayerCacheManager,
  ROLE_OUTPUT_BUDGETS,
  detectOutputTruncation,
  sha256Hex,
  type CacheValiditySignature,
} from "./cache-and-artifacts.js";
import {
  HybridModelRouter,
  type ModelCandidate,
  type RouteDecision,
} from "./hybrid-router.js";

export type TokenProvenance =
  | "reported"
  | "estimated"
  | "unavailable"
  | "partially_observed";

export interface GatewayToolCall {
  id: string;
  name: string;
  arguments_raw: string;
}

export interface GatewayProviderResult {
  output: string;
  finish_reason?: string;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cached_input_tokens?: number;
    cost_usd?: number;
    provenance?: TokenProvenance;
  };
  /** Present only when the provider returned complete tool calls. Not executed here. */
  tool_calls?: GatewayToolCall[];
}

export type GatewayProviderExecutor = (req: {
  model: ModelCandidate;
  prompt: string;
  max_output_tokens: number;
  structured_json_required: boolean;
}) => Promise<GatewayProviderResult>;

export interface GlobalTokenLedgerEntry {
  entry_id: string;
  timestamp: string;
  run_id: string;
  scope_id: string;
  role: V62AgentRole;
  category: TaskCategory;
  model_id: string;
  provider_id: string;
  location: "local" | "cloud";
  input_tokens: number;
  output_tokens: number;
  cached_input_tokens: number;
  total_tokens: number;
  /** Null when the price or the usage is unknown. Never a stand-in zero. */
  cost_usd: number | null;
  cost_class: "reported" | "calculated" | "estimated" | "unknown";
  provenance: TokenProvenance;
  cache_hit: boolean;
  escalated: boolean;
  latency_ms: number;
  truncated: boolean;
  firewall_flags_count: number;
  secrets_redacted_count: number;
}

export interface GatewayInvokeRequest {
  scope_id: string;
  role: V62AgentRole;
  category: TaskCategory;
  items: ContextItem[];
  requested_level?: ContextLevel;
  complexity?: number;
  local_failures?: number;
  local_only?: boolean;
  local_first?: boolean;
  validity_signature?: CacheValiditySignature;
  bypass_cache?: boolean;
}

export interface GatewayInvokeResult {
  ok: boolean;
  blocked?: boolean;
  block_reason?: string;
  output: string;
  cache_hit: boolean;
  truncated: boolean;
  truncation_reason?: string;
  compiled_context?: CompiledContext;
  route_decision?: RouteDecision;
  ledger_entry?: GlobalTokenLedgerEntry;
  tool_calls?: GatewayToolCall[];
}

// ---------------------------------------------------------------------------
// Token Economy Feedback Loop (Shadow Mode + Rollback, Governed)
// ---------------------------------------------------------------------------

export interface FeedbackProposal {
  proposal_id: string;
  target: "context_level" | "cache_policy" | "routing_threshold";
  description: string;
  shadow_mode: boolean;
  approved: boolean;
  rolled_back: boolean;
  created_at: string;
}

export class TokenEconomyFeedbackLoop {
  private readonly proposals: FeedbackProposal[] = [];

  propose(input: {
    target: FeedbackProposal["target"];
    description: string;
  }): FeedbackProposal {
    const p: FeedbackProposal = {
      proposal_id: `fb_${this.proposals.length + 1}`,
      target: input.target,
      description: input.description,
      shadow_mode: true,
      approved: false,
      rolled_back: false,
      created_at: new Date().toISOString(),
    };
    this.proposals.push(p);
    return p;
  }

  approve(proposalId: string): boolean {
    const p = this.proposals.find((x) => x.proposal_id === proposalId);
    if (!p || p.rolled_back) return false;
    p.approved = true;
    p.shadow_mode = false;
    return true;
  }

  rollback(proposalId: string): boolean {
    const p = this.proposals.find((x) => x.proposal_id === proposalId);
    if (!p) return false;
    p.approved = false;
    p.rolled_back = true;
    p.shadow_mode = true;
    return true;
  }

  list(): FeedbackProposal[] {
    return [...this.proposals];
  }
}

// ---------------------------------------------------------------------------
// Global Token Economy Gateway
// ---------------------------------------------------------------------------

export class GlobalTokenEconomyGateway {
  private readonly runId: string;
  private readonly budgetPool: HierarchicalBudgetPool;
  private readonly router: HybridModelRouter;
  private readonly compiler: ContextCompiler;
  private readonly cache: MultiLayerCacheManager;
  private readonly executor: GatewayProviderExecutor;
  private readonly feedbackLoop: TokenEconomyFeedbackLoop;
  private readonly ledger: GlobalTokenLedgerEntry[];
  private seq = 0;

  constructor(opts: {
    run_id: string;
    budget_pool: HierarchicalBudgetPool;
    router: HybridModelRouter;
    executor: GatewayProviderExecutor;
    compiler?: ContextCompiler;
    cache?: MultiLayerCacheManager;
    feedback_loop?: TokenEconomyFeedbackLoop;
    /** Shared across gateways of one run so worker and verifier land in one ledger. */
    ledger?: GlobalTokenLedgerEntry[];
  }) {
    this.runId = opts.run_id;
    this.budgetPool = opts.budget_pool;
    this.router = opts.router;
    this.executor = opts.executor;
    this.compiler = opts.compiler ?? new ContextCompiler();
    this.cache = opts.cache ?? new MultiLayerCacheManager();
    this.feedbackLoop = opts.feedback_loop ?? new TokenEconomyFeedbackLoop();
    this.ledger = opts.ledger ?? [];
    this.seq = this.ledger.length;
  }

  getLedger(): GlobalTokenLedgerEntry[] {
    return [...this.ledger];
  }

  getCache(): MultiLayerCacheManager {
    return this.cache;
  }

  getBudgetPool(): HierarchicalBudgetPool {
    return this.budgetPool;
  }

  getRouter(): HybridModelRouter {
    return this.router;
  }

  getFeedbackLoop(): TokenEconomyFeedbackLoop {
    return this.feedbackLoop;
  }

  async invoke(req: GatewayInvokeRequest): Promise<GatewayInvokeResult> {
    const startedAt = Date.now();
    const outSpec = ROLE_OUTPUT_BUDGETS[req.role];

    // 1. Compile context with role profile + progressive level + firewall
    const compiled = this.compiler.compile({
      role: req.role,
      items: req.items,
      requested_level: req.requested_level,
      remote_egress: !req.local_only,
    });

    // 2. Check L1 Request Cache
    const cacheKey = sha256Hex(
      `${req.role}::${req.category}::${compiled.compiled_prompt}`,
    );
    const sig: CacheValiditySignature = req.validity_signature ?? {};
    if (!req.bypass_cache) {
      const cachedOutput = this.cache.get<string>("L1_request", cacheKey, sig);
      if (cachedOutput !== undefined) {
        this.seq += 1;
        const entry: GlobalTokenLedgerEntry = {
          entry_id: `tok_${this.seq}`,
          timestamp: new Date().toISOString(),
          run_id: this.runId,
          scope_id: req.scope_id,
          role: req.role,
          category: req.category,
          model_id: "cache:L1",
          provider_id: "cache",
          location: "local",
          input_tokens: 0,
          output_tokens: 0,
          cached_input_tokens: compiled.estimated_tokens,
          total_tokens: 0,
          cost_usd: 0,
          cost_class: "reported",
          provenance: "reported",
          cache_hit: true,
          escalated: false,
          latency_ms: Date.now() - startedAt,
          truncated: false,
          firewall_flags_count: compiled.firewall_flags.length,
          secrets_redacted_count: compiled.secrets_redacted_total,
        };
        this.ledger.push(entry);
        return {
          ok: true,
          output: cachedOutput,
          cache_hit: true,
          truncated: false,
          compiled_context: compiled,
          ledger_entry: entry,
        };
      }
    }

    // 3. Route model (local-first + auditable cloud escalation)
    const estimatedTotal = compiled.estimated_tokens + outSpec.max_output_tokens;
    const availForRole = this.budgetPool.getAvailableTokensForRole(
      req.scope_id,
      req.role,
    );
    const route = this.router.route({
      role: req.role,
      category: req.category,
      estimated_tokens: estimatedTotal,
      budget_remaining_tokens: availForRole,
      complexity: req.complexity ?? 2,
      local_failures: req.local_failures,
      local_only: req.local_only,
      local_first: req.local_first,
    });

    if (!route.selected) {
      return {
        ok: false,
        blocked: true,
        block_reason: route.reason,
        output: "",
        cache_hit: false,
        truncated: false,
        compiled_context: compiled,
        route_decision: route,
      };
    }

    // 4. Enforce Hierarchical Budget & Verification Reserve
    const priceKnown = route.selected.price_known !== false;
    const estCost = priceKnown
      ? (compiled.estimated_tokens / 1000) * route.selected.cost_per_1k_input_usd +
        (outSpec.max_output_tokens / 1000) * route.selected.cost_per_1k_output_usd
      : Number.POSITIVE_INFINITY;
    const check = this.budgetPool.canSpend(
      req.scope_id,
      req.role,
      estimatedTotal,
      estCost,
    );
    if (!check.allowed) {
      return {
        ok: false,
        blocked: true,
        block_reason: check.reason ?? "budget_blocked",
        output: "",
        cache_hit: false,
        truncated: false,
        compiled_context: compiled,
        route_decision: route,
      };
    }

    // 5. Execute authorized provider
    const raw = await this.executor({
      model: route.selected,
      prompt: compiled.compiled_prompt,
      max_output_tokens: outSpec.max_output_tokens,
      structured_json_required: outSpec.structured_json_required,
    });

    const latencyMs = Date.now() - startedAt;
    const trunc = detectOutputTruncation(raw.output, raw.finish_reason);

    // 6. Honest usage accounting (reported vs estimated)
    const hasReported =
      raw.usage?.input_tokens != null && raw.usage?.output_tokens != null;
    const inputTokens = hasReported
      ? raw.usage!.input_tokens!
      : compiled.estimated_tokens;
    const outputTokens = hasReported
      ? raw.usage!.output_tokens!
      : estimateProxyTokens(raw.output);
    const totalTokens = inputTokens + outputTokens;
    const provenance: TokenProvenance =
      raw.usage?.provenance ?? (hasReported ? "reported" : "estimated");
    const calculated =
      (inputTokens / 1000) * route.selected.cost_per_1k_input_usd +
      (outputTokens / 1000) * route.selected.cost_per_1k_output_usd;
    const reportedCost = raw.usage?.cost_usd;
    let costUsd: number | null;
    let costClass: GlobalTokenLedgerEntry["cost_class"];
    if (typeof reportedCost === "number" && Number.isFinite(reportedCost)) {
      costUsd = reportedCost;
      costClass = "reported";
    } else if (!priceKnown) {
      costUsd = null;
      costClass = "unknown";
    } else if (hasReported) {
      costUsd = calculated;
      costClass = "calculated";
    } else {
      costUsd = calculated;
      costClass = "estimated";
    }

    // 7. Record spend (single scope, zero double counting) & reconcile predictive model
    this.budgetPool.recordSpend({
      scope_id: req.scope_id,
      tokens: totalTokens,
      ...(costUsd != null ? { cost_usd: costUsd } : {}),
    });
    this.budgetPool.reconcile({
      scope_id: req.scope_id,
      category: req.category,
      model_id: route.selected.model_id,
      estimated_tokens: estimatedTotal,
      actual_tokens: totalTokens,
    });

    // 8. Populate L1 Request Cache if not truncated
    if (!trunc.truncated && !req.bypass_cache) {
      this.cache.set("L1_request", cacheKey, raw.output, sig, totalTokens);
    }

    // 9. Append to Global Token Ledger
    this.seq += 1;
    const entry: GlobalTokenLedgerEntry = {
      entry_id: `tok_${this.seq}`,
      timestamp: new Date().toISOString(),
      run_id: this.runId,
      scope_id: req.scope_id,
      role: req.role,
      category: req.category,
      model_id: route.selected.model_id,
      provider_id: route.selected.provider_id,
      location: route.selected.location,
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      cached_input_tokens: raw.usage?.cached_input_tokens ?? 0,
      total_tokens: totalTokens,
      cost_usd: costUsd == null ? null : Number(costUsd.toFixed(6)),
      cost_class: costClass,
      provenance,
      cache_hit: false,
      escalated: route.escalated,
      latency_ms: latencyMs,
      truncated: trunc.truncated,
      firewall_flags_count: compiled.firewall_flags.length,
      secrets_redacted_count: compiled.secrets_redacted_total,
    };
    this.ledger.push(entry);

    return {
      ok: true,
      output: raw.output,
      cache_hit: false,
      truncated: trunc.truncated,
      truncation_reason: trunc.reason,
      compiled_context: compiled,
      route_decision: route,
      ledger_entry: entry,
      ...(raw.tool_calls && raw.tool_calls.length > 0
        ? { tool_calls: raw.tool_calls }
        : {}),
    };
  }

  /**
   * Multidimensional efficiency summary (tokens, cost, cache, escalations, per-role breakdown).
   */
  summarizeMetrics(acceptedCriteriaCount = 1): {
    total_calls: number;
    cache_hits: number;
    cache_hit_rate: number;
    total_tokens: number;
    total_cost_usd: number;
    unknown_cost_entries: number;
    tokens_per_accepted_criterion: number;
    cost_per_accepted_criterion_usd: number;
    escalations_count: number;
    local_share: number;
    by_role: Record<string, { calls: number; tokens: number; cost_usd: number }>;
  } {
    const totalCalls = this.ledger.length;
    const cacheHits = this.ledger.filter((e) => e.cache_hit).length;
    const totalTokens = this.ledger.reduce((s, e) => s + e.total_tokens, 0);
    const totalCost = this.ledger.reduce(
      (s, e) => s + (e.cost_class === "unknown" || e.cost_usd == null ? 0 : e.cost_usd),
      0,
    );
    const unknownCostEntries = this.ledger.filter((e) => e.cost_class === "unknown").length;
    const localCalls = this.ledger.filter(
      (e) => !e.cache_hit && e.location === "local",
    ).length;
    const nonCacheCalls = Math.max(1, totalCalls - cacheHits);
    const denom = Math.max(1, acceptedCriteriaCount);

    const byRole: Record<
      string,
      { calls: number; tokens: number; cost_usd: number }
    > = {};
    for (const e of this.ledger) {
      const b = byRole[e.role] ?? { calls: 0, tokens: 0, cost_usd: 0 };
      b.calls += 1;
      b.tokens += e.total_tokens;
      const known = e.cost_class === "unknown" || e.cost_usd == null ? 0 : e.cost_usd;
      b.cost_usd = Number((b.cost_usd + known).toFixed(6));
      byRole[e.role] = b;
    }

    return {
      total_calls: totalCalls,
      cache_hits: cacheHits,
      cache_hit_rate:
        totalCalls > 0 ? Number((cacheHits / totalCalls).toFixed(4)) : 0,
      total_tokens: totalTokens,
      total_cost_usd: Number(totalCost.toFixed(6)),
      unknown_cost_entries: unknownCostEntries,
      tokens_per_accepted_criterion: Math.round(totalTokens / denom),
      cost_per_accepted_criterion_usd: Number((totalCost / denom).toFixed(6)),
      escalations_count: this.ledger.filter((e) => e.escalated).length,
      local_share: Number((localCalls / nonCacheCalls).toFixed(4)),
      by_role: byRole,
    };
  }
}
