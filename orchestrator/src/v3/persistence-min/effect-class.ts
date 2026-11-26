/**
 * V5.1 M08A — Classify partial effects before retry (Spec M08 §7).
 * Never promises exactly-once; UNKNOWN_EFFECT blocks blind retry.
 */

import type { PartialEffectClass } from "./types.js";

export interface EffectObservation {
  /** Process confirmed exited cleanly with success exit code. */
  completed_clean?: boolean;
  /** Process ran but exit/result unconfirmed. */
  completed_unconfirmed?: boolean;
  /** Observable side effects (dirty worktree, tool calls, commits). */
  side_effects_observed?: boolean;
  /** Explicit evidence that no mutation occurred. */
  no_mutation_evidence?: boolean;
  /** Insufficient signal to decide. */
  insufficient_signal?: boolean;
}

/**
 * Deterministic classification from observations.
 * Precedence:
 *   insufficient_signal → UNKNOWN_EFFECT
 *   completed_unconfirmed → COMPLETED_UNCONFIRMED
 *   side_effects_observed → PARTIAL_EFFECT
 *   no_mutation_evidence | completed_clean without sides → NO_EFFECT
 *   else → UNKNOWN_EFFECT
 */
export function classifyPartialEffect(obs: EffectObservation): PartialEffectClass {
  if (obs.insufficient_signal) return "UNKNOWN_EFFECT";
  if (obs.completed_unconfirmed) return "COMPLETED_UNCONFIRMED";
  if (obs.side_effects_observed) return "PARTIAL_EFFECT";
  if (obs.no_mutation_evidence) return "NO_EFFECT";
  if (obs.completed_clean) return "NO_EFFECT";
  return "UNKNOWN_EFFECT";
}

/** True when a new Attempt may auto-start without human review. */
export function mayAutoRetryAfterEffect(cls: PartialEffectClass): boolean {
  return cls === "NO_EFFECT";
}
