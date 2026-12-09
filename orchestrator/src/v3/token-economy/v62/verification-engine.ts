/**
 * EvolveLoop V6.2 — M05: Mandatory Verification Engine (Deterministic + Independent AI)
 * & Recovery Coordination.
 *
 * Guarantees:
 * - Deterministic checks run FIRST; failing tests NEVER become PASS even if AI says PASS
 * - Independent AI verification runs via `GlobalTokenEconomyGateway` using the protected
 *   Verification Budget Reserve, in read-only mode, WITHOUT private worker conversation history
 * - Verification approval is cryptographically bound to hashes of diff, criteria, environment & evidence
 * - Any modification to diff/criteria/environment automatically invalidates prior approval
 */

import { sha256Hex } from "./cache-and-artifacts.js";
import type { GlobalTokenEconomyGateway } from "./gateway.js";
import type { ContextItem } from "./context-compiler.js";

export type VerificationStatus = "PASS" | "FAIL" | "INCONCLUSIVE";

export interface DeterministicCheckResult {
  name: string;
  passed: boolean;
  exit_code: number;
  summary: string;
}

export interface VerificationInput {
  scope_id: string;
  goal: string;
  acceptance_criteria: string[];
  diff: string;
  environment_fingerprint: string;
  deterministic_checks: DeterministicCheckResult[];
  local_only?: boolean;
}

export interface VerificationRecord {
  verification_id: string;
  status: VerificationStatus;
  confidence: number;
  summary: string;
  findings: string[];
  acceptance_checks: Array<{ criterion: string; satisfied: boolean }>;
  evidence_refs: string[];
  unsupported_claims: string[];
  requires_recovery: boolean;
  deterministic_all_passed: boolean;
  ai_verdict_raw?: VerificationStatus;
  /** Cryptographic binding — approval is ONLY valid for these exact hashes. */
  bindings: {
    diff_hash: string;
    criteria_hash: string;
    environment_hash: string;
    evidence_hash: string;
  };
  tokens_used: number;
  created_at: string;
}

export function computeVerificationBindings(input: {
  diff: string;
  acceptance_criteria: string[];
  environment_fingerprint: string;
  deterministic_checks: DeterministicCheckResult[];
}): VerificationRecord["bindings"] {
  return {
    diff_hash: sha256Hex(input.diff),
    criteria_hash: sha256Hex(JSON.stringify(input.acceptance_criteria)),
    environment_hash: sha256Hex(input.environment_fingerprint),
    evidence_hash: sha256Hex(JSON.stringify(input.deterministic_checks)),
  };
}

/**
 * Validates whether a previously issued VerificationRecord is still valid
 * for the current diff, criteria, environment and deterministic checks.
 */
export function isVerificationStillValid(
  record: VerificationRecord,
  current: {
    diff: string;
    acceptance_criteria: string[];
    environment_fingerprint: string;
    deterministic_checks: DeterministicCheckResult[];
  },
): { valid: boolean; invalidated_by: string[] } {
  const now = computeVerificationBindings(current);
  const invalidated_by: string[] = [];
  if (record.bindings.diff_hash !== now.diff_hash) invalidated_by.push("diff_hash");
  if (record.bindings.criteria_hash !== now.criteria_hash)
    invalidated_by.push("criteria_hash");
  if (record.bindings.environment_hash !== now.environment_hash)
    invalidated_by.push("environment_hash");
  if (record.bindings.evidence_hash !== now.evidence_hash)
    invalidated_by.push("evidence_hash");

  return {
    valid: record.status === "PASS" && invalidated_by.length === 0,
    invalidated_by,
  };
}

export class MandatoryVerificationEngine {
  private readonly gateway: GlobalTokenEconomyGateway;
  private seq = 0;

  constructor(gateway: GlobalTokenEconomyGateway) {
    this.gateway = gateway;
  }

  async verify(input: VerificationInput): Promise<VerificationRecord> {
    this.seq += 1;
    const verification_id = `ver_${this.seq}`;
    const bindings = computeVerificationBindings(input);
    const deterministicAllPassed =
      input.deterministic_checks.length > 0 &&
      input.deterministic_checks.every((c) => c.passed);

    const evidenceRefs = input.deterministic_checks.map(
      (c) => `${c.name}:exit=${c.exit_code}:${c.passed ? "PASS" : "FAIL"}`,
    );

    // Build minimal, isolated verifier context (NO private worker chat history)
    const items: ContextItem[] = [
      {
        id: "sys_verifier_policy",
        kind: "system_policy",
        level: "L0",
        trust: "authoritative",
        priority: 100,
        content:
          "You are an independent read-only verifier. Return JSON: {\"status\":\"PASS|FAIL|INCONCLUSIVE\",\"confidence\":0..1,\"summary\":\"...\",\"findings\":[],\"unsupported_claims\":[]}. Never approve if deterministic checks failed.",
      },
      {
        id: "criteria",
        kind: "acceptance_criteria",
        level: "L0",
        trust: "authoritative",
        priority: 95,
        content: input.acceptance_criteria.join("\n"),
      },
      {
        id: "det_evidence",
        kind: "artifact_ref",
        level: "L1",
        trust: "verified_artifact",
        priority: 90,
        content: input.deterministic_checks
          .map((c) => `${c.name} [${c.passed ? "PASS" : "FAIL"}]: ${c.summary}`)
          .join("\n"),
      },
      {
        id: "diff",
        kind: "diff",
        level: "L2",
        trust: "untrusted_data",
        priority: 85,
        is_code: true,
        content: input.diff,
      },
    ];

    const res = await this.gateway.invoke({
      scope_id: input.scope_id,
      role: "verifier",
      category: "verification",
      items,
      requested_level: "L2",
      complexity: 3,
      local_only: input.local_only,
      validity_signature: {
        diff_hash: bindings.diff_hash,
        criteria_hash: bindings.criteria_hash,
        environment_hash: bindings.environment_hash,
      },
    });

    const tokensUsed = res.ledger_entry?.total_tokens ?? 0;

    if (!res.ok) {
      return {
        verification_id,
        status: "INCONCLUSIVE",
        confidence: 0,
        summary: `AI verification blocked: ${res.block_reason ?? "gateway_error"}`,
        findings: [res.block_reason ?? "ai_verifier_unavailable"],
        acceptance_checks: input.acceptance_criteria.map((c) => ({
          criterion: c,
          satisfied: false,
        })),
        evidence_refs: evidenceRefs,
        unsupported_claims: [],
        requires_recovery: true,
        deterministic_all_passed: deterministicAllPassed,
        bindings,
        tokens_used: tokensUsed,
        created_at: new Date().toISOString(),
      };
    }

    // Parse structured AI verdict
    let aiStatus: VerificationStatus = "INCONCLUSIVE";
    let confidence = 0.5;
    let summary = "AI verification completed";
    let findings: string[] = [];
    let unsupportedClaims: string[] = [];

    try {
      const parsed = JSON.parse(res.output) as {
        status?: VerificationStatus;
        confidence?: number;
        summary?: string;
        findings?: string[];
        unsupported_claims?: string[];
      };
      if (
        parsed.status === "PASS" ||
        parsed.status === "FAIL" ||
        parsed.status === "INCONCLUSIVE"
      ) {
        aiStatus = parsed.status;
      }
      if (typeof parsed.confidence === "number") {
        confidence = Math.max(0, Math.min(1, parsed.confidence));
      }
      if (typeof parsed.summary === "string") summary = parsed.summary;
      if (Array.isArray(parsed.findings)) findings = parsed.findings.map(String);
      if (Array.isArray(parsed.unsupported_claims)) {
        unsupportedClaims = parsed.unsupported_claims.map(String);
      }
    } catch {
      aiStatus = "INCONCLUSIVE";
      findings.push("verifier_output_not_valid_json");
    }

    // HARD INVARIANT: Deterministic evidence ALWAYS overrides positive AI opinion
    let finalStatus: VerificationStatus = aiStatus;
    if (!deterministicAllPassed && finalStatus === "PASS") {
      finalStatus = "FAIL";
      findings.push(
        "deterministic_checks_failed_overriding_positive_ai_verdict",
      );
    }

    return {
      verification_id,
      status: finalStatus,
      confidence,
      summary,
      findings,
      acceptance_checks: input.acceptance_criteria.map((c) => ({
        criterion: c,
        satisfied: finalStatus === "PASS",
      })),
      evidence_refs: evidenceRefs,
      unsupported_claims: unsupportedClaims,
      requires_recovery: finalStatus !== "PASS",
      deterministic_all_passed: deterministicAllPassed,
      ai_verdict_raw: aiStatus,
      bindings,
      tokens_used: tokensUsed,
      created_at: new Date().toISOString(),
    };
  }
}
