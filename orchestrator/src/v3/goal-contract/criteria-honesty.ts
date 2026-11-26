/**
 * V5.1 M01 — Acceptance criteria honesty.
 * Placeholder / auto-filled criteria must not unlock TRUE_FULL_PASS.
 */

import type { AcceptanceCriterion, GoalContract, WorkState } from "./types.js";

export type CriterionOrigin =
  | "user"
  | "suggested"
  | "placeholder"
  | "none"
  | "declared";

const PLACEHOLDER_RE =
  /^(placeholder|tbd|todo|n\/a|na|none|pass|ok|lorem|FIXME|XXX)(\b|$)/i;

export function isPlaceholderDescription(description: string | undefined): boolean {
  const d = (description ?? "").trim();
  if (!d) return true;
  if (PLACEHOLDER_RE.test(d)) return true;
  if (/^c(riterion)?[-_]?\d+$/i.test(d)) return true;
  return false;
}

export function classifyCriterionHonesty(c: AcceptanceCriterion & { origin?: CriterionOrigin }): {
  honest: boolean;
  origin: CriterionOrigin;
  reasons: string[];
} {
  const reasons: string[] = [];
  const origin: CriterionOrigin =
    c.origin ??
    (isPlaceholderDescription(c.description) ? "placeholder" : "declared");

  if (origin === "placeholder" || isPlaceholderDescription(c.description)) {
    reasons.push(`placeholder_description:${c.id}`);
  }
  if (origin === "suggested" && (c as { approved?: boolean }).approved !== true) {
    reasons.push(`suggested_unapproved:${c.id}`);
  }
  if (origin === "none") {
    reasons.push(`no_criterion:${c.id}`);
  }
  return { honest: reasons.length === 0, origin, reasons };
}

export function workHasDefinedCriteria(contract: GoalContract): boolean {
  return contract.criteria.some((c) => classifyCriterionHonesty(c).honest);
}

/**
 * TRUE_FULL_PASS eligibility with honesty gate.
 * Empty / placeholder-only criteria → NOT_PASS + explicit reason (never fictious PASS).
 */
export function evaluateTrueFullPassHonest(contract: GoalContract): {
  eligible: boolean;
  work_state: WorkState;
  reasons: string[];
  criteria_defined: boolean;
} {
  const reasons: string[] = [];
  const honesty = contract.criteria.map((c) => classifyCriterionHonesty(c));
  const criteria_defined = honesty.some((h) => h.honest);

  if (!criteria_defined) {
    reasons.push("criteria_undefined_or_placeholder");
    for (const h of honesty) reasons.push(...h.reasons);
    return {
      eligible: false,
      work_state: "NOT_PASS",
      reasons,
      criteria_defined: false,
    };
  }

  const applicable = contract.criteria.filter((c) => c.state !== "NOT_APPLICABLE");
  const mandatory = applicable.filter((c) => c.mandatory);

  if (mandatory.length === 0) {
    reasons.push("no_mandatory_applicable_criteria");
  }

  for (const c of mandatory) {
    const h = classifyCriterionHonesty(c);
    if (!h.honest) {
      reasons.push(...h.reasons);
      continue;
    }
    if (c.state === "BLOCKED") reasons.push(`mandatory_blocked:${c.id}`);
    if (c.state === "FAIL" || c.state === "NOT_PASS") reasons.push(`mandatory_not_pass:${c.id}`);
    if (c.state !== "PASS") reasons.push(`mandatory_incomplete:${c.id}:${c.state}`);
    if (c.evidence_required.length > 0 && c.evidence_ids.length === 0) {
      reasons.push(`mandatory_missing_evidence:${c.id}`);
    }
  }

  const eligible = reasons.length === 0 && mandatory.length > 0;
  return {
    eligible,
    work_state: eligible ? "TRUE_FULL_PASS" : "NOT_PASS",
    reasons,
    criteria_defined,
  };
}

/** Strip or mark artificial criteria before persistence. */
export function refusePlaceholderCriteria(
  criteria: Array<Omit<AcceptanceCriterion, "state" | "evidence_ids" | "updated_at"> & {
    state?: AcceptanceCriterion["state"];
    origin?: CriterionOrigin;
    approved?: boolean;
  }>,
): {
  kept: typeof criteria;
  refused: Array<{ id: string; reason: string }>;
} {
  const kept: typeof criteria = [];
  const refused: Array<{ id: string; reason: string }> = [];
  for (const c of criteria) {
    if (c.origin === "placeholder" || isPlaceholderDescription(c.description)) {
      refused.push({ id: c.id, reason: "placeholder" });
      continue;
    }
    if (c.origin === "suggested" && c.approved !== true) {
      refused.push({ id: c.id, reason: "suggested_unapproved" });
      continue;
    }
    kept.push(c);
  }
  return { kept, refused };
}
