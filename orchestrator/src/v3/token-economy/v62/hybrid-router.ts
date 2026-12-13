/**
 * EvolveLoop V6.2 — M02: Hybrid Inference Router (Local-First + Auditable Cloud Escalation)
 * & Model Intelligence Store with Calibration.
 */

import type { TaskCategory, V62AgentRole } from "./budget-inheritance.js";

export type ModelLocation = "local" | "cloud";

export interface ModelCandidate {
  model_id: string;
  provider_id: string;
  location: ModelLocation;
  version: string;
  cost_per_1k_input_usd: number;
  cost_per_1k_output_usd: number;
  max_context_tokens: number;
  supported_roles: V62AgentRole[];
  available: boolean;
  /**
   * False when the price table is missing. A zero rate is a known free price,
   * not a stand-in for an unknown cloud price.
   */
  price_known?: boolean;
}

export interface ModelPerformanceStats {
  model_id: string;
  model_version: string;
  category: TaskCategory;
  attempts: number;
  successes: number;
  verification_passes: number;
  retries: number;
  total_tokens: number;
  total_cost_usd: number;
  total_latency_ms: number;
}

export interface ModelScoreCard {
  model_id: string;
  category: TaskCategory;
  success_rate: number;
  verification_pass_rate: number;
  tokens_per_accepted_criterion: number;
  cost_per_accepted_criterion_usd: number;
  avg_latency_ms: number;
  sample_count: number;
  low_confidence: boolean;
}

export interface EscalationEvent {
  timestamp: string;
  role: V62AgentRole;
  category: TaskCategory;
  from_model: string;
  to_model: string;
  reason: string;
  budget_remaining_tokens: number;
}

export interface RouteRequest {
  role: V62AgentRole;
  category: TaskCategory;
  estimated_tokens: number;
  budget_remaining_tokens: number;
  /** Complexity 1..5 */
  complexity: number;
  /** Number of prior failed attempts on local model. */
  local_failures?: number;
  /** Disallow remote egress (privacy/security policy). */
  local_only?: boolean;
  /** Prefer local-first (default true). */
  local_first?: boolean;
}

export interface RouteDecision {
  selected: ModelCandidate | null;
  escalated: boolean;
  escalation_event?: EscalationEvent;
  reason: string;
  candidates_evaluated: string[];
}

export const MIN_CALIBRATION_SAMPLES = 5;

export class ModelIntelligenceStore {
  private readonly stats = new Map<string, ModelPerformanceStats>();

  private key(modelId: string, category: TaskCategory): string {
    return `${modelId}::${category}`;
  }

  recordOutcome(input: {
    model_id: string;
    model_version: string;
    category: TaskCategory;
    success: boolean;
    verification_passed: boolean;
    is_retry?: boolean;
    tokens: number;
    cost_usd: number;
    latency_ms: number;
  }): void {
    const k = this.key(input.model_id, input.category);
    const prev = this.stats.get(k);
    // Recalibrate if model version changed
    if (!prev || prev.model_version !== input.model_version) {
      this.stats.set(k, {
        model_id: input.model_id,
        model_version: input.model_version,
        category: input.category,
        attempts: 1,
        successes: input.success ? 1 : 0,
        verification_passes: input.verification_passed ? 1 : 0,
        retries: input.is_retry ? 1 : 0,
        total_tokens: Math.max(0, input.tokens),
        total_cost_usd: Math.max(0, input.cost_usd),
        total_latency_ms: Math.max(0, input.latency_ms),
      });
      return;
    }

    prev.attempts += 1;
    if (input.success) prev.successes += 1;
    if (input.verification_passed) prev.verification_passes += 1;
    if (input.is_retry) prev.retries += 1;
    prev.total_tokens += Math.max(0, input.tokens);
    prev.total_cost_usd += Math.max(0, input.cost_usd);
    prev.total_latency_ms += Math.max(0, input.latency_ms);
  }

  score(modelId: string, category: TaskCategory): ModelScoreCard | null {
    const s = this.stats.get(this.key(modelId, category));
    if (!s || s.attempts === 0) return null;
    const accepted = Math.max(1, s.verification_passes);
    return {
      model_id: s.model_id,
      category: s.category,
      success_rate: Number((s.successes / s.attempts).toFixed(4)),
      verification_pass_rate: Number(
        (s.verification_passes / s.attempts).toFixed(4),
      ),
      tokens_per_accepted_criterion: Math.round(s.total_tokens / accepted),
      cost_per_accepted_criterion_usd: Number(
        (s.total_cost_usd / accepted).toFixed(6),
      ),
      avg_latency_ms: Math.round(s.total_latency_ms / s.attempts),
      sample_count: s.attempts,
      low_confidence: s.attempts < MIN_CALIBRATION_SAMPLES,
    };
  }

  listAll(): ModelScoreCard[] {
    const out: ModelScoreCard[] = [];
    for (const s of this.stats.values()) {
      const sc = this.score(s.model_id, s.category);
      if (sc) out.push(sc);
    }
    return out;
  }
}

export class HybridModelRouter {
  private readonly candidates: ModelCandidate[];
  private readonly intelligence: ModelIntelligenceStore;
  private readonly escalations: EscalationEvent[] = [];

  constructor(
    candidates: ModelCandidate[],
    intelligence?: ModelIntelligenceStore,
  ) {
    this.candidates = candidates;
    this.intelligence = intelligence ?? new ModelIntelligenceStore();
  }

  getIntelligence(): ModelIntelligenceStore {
    return this.intelligence;
  }

  getEscalations(): EscalationEvent[] {
    return [...this.escalations];
  }

  route(req: RouteRequest): RouteDecision {
    const localFirst = req.local_first ?? true;
    const eligible = this.candidates.filter(
      (c) =>
        c.available &&
        c.supported_roles.includes(req.role) &&
        c.max_context_tokens >= req.estimated_tokens &&
        (!req.local_only || c.location === "local"),
    );

    const evaluated = eligible.map((c) => c.model_id);
    if (eligible.length === 0) {
      return {
        selected: null,
        escalated: false,
        reason: req.local_only
          ? "no_local_model_available_under_egress_policy"
          : "no_eligible_model_available",
        candidates_evaluated: evaluated,
      };
    }

    const locals = eligible.filter((c) => c.location === "local");
    const clouds = eligible.filter((c) => c.location === "cloud");

    // Determine if escalation from local to cloud is warranted
    const needsEscalation =
      (req.local_failures ?? 0) >= 1 ||
      req.complexity >= 4 ||
      locals.length === 0;

    if (localFirst && locals.length > 0 && !needsEscalation) {
      const bestLocal = this.pickBest(locals, req.category);
      return {
        selected: bestLocal,
        escalated: false,
        reason: `local_first_selected:${bestLocal.model_id}`,
        candidates_evaluated: evaluated,
      };
    }

    if (clouds.length > 0 && !req.local_only) {
      const bestCloud = this.pickBest(clouds, req.category);
      const fromModel = locals[0]?.model_id ?? "none_local";
      const escReason =
        (req.local_failures ?? 0) >= 1
          ? `local_failures=${req.local_failures}`
          : req.complexity >= 4
            ? `high_complexity=${req.complexity}`
            : "local_unavailable_or_insufficient_context";
      const ev: EscalationEvent = {
        timestamp: new Date().toISOString(),
        role: req.role,
        category: req.category,
        from_model: fromModel,
        to_model: bestCloud.model_id,
        reason: escReason,
        budget_remaining_tokens: req.budget_remaining_tokens,
      };
      this.escalations.push(ev);
      return {
        selected: bestCloud,
        escalated: true,
        escalation_event: ev,
        reason: `escalated_to_cloud:${bestCloud.model_id}(${escReason})`,
        candidates_evaluated: evaluated,
      };
    }

    // Local-only policy or no cloud available: use best local
    const fallbackLocal = this.pickBest(locals, req.category);
    return {
      selected: fallbackLocal,
      escalated: false,
      reason: `local_retained:${fallbackLocal.model_id}`,
      candidates_evaluated: evaluated,
    };
  }

  private pickBest(
    pool: ModelCandidate[],
    category: TaskCategory,
  ): ModelCandidate {
    return [...pool].sort((a, b) => {
      const sa = this.intelligence.score(a.model_id, category);
      const sb = this.intelligence.score(b.model_id, category);
      // Prefer high-confidence higher verification_pass_rate, then lower cost
      if (sa && sb && !sa.low_confidence && !sb.low_confidence) {
        if (sb.verification_pass_rate !== sa.verification_pass_rate) {
          return sb.verification_pass_rate - sa.verification_pass_rate;
        }
        return (
          sa.cost_per_accepted_criterion_usd -
          sb.cost_per_accepted_criterion_usd
        );
      }
      return (
        a.cost_per_1k_input_usd +
        a.cost_per_1k_output_usd -
        (b.cost_per_1k_input_usd + b.cost_per_1k_output_usd)
      );
    })[0]!;
  }
}
