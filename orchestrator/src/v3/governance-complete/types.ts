/**
 * V5.1 M09B — Governance Complete, Evidence Bus & Delivery Gate Types.
 */

export type EvidenceLevel = "L0_CLAIM" | "L1_LOGS" | "L2_EXEC_EXIT" | "L3_DIFF_ARTIFACT" | "L4_OPERATOR_SIGN";

export interface EvidenceRecord {
  evidence_id: string;
  work_id: string;
  task_id: string;
  attempt_id: string;
  level: EvidenceLevel;
  source: string;
  command?: string;
  exit_code?: number;
  output_redacted?: string;
  artifact_paths?: string[];
  git_diff_stat?: string;
  claim?: string;
  verified: boolean;
  timestamp: string;
}

export interface BudgetLimits {
  max_tool_invocations?: number;
  max_tokens?: number;
  max_cost_usd?: number;
  max_duration_ms?: number;
}

export interface BudgetUsage {
  tool_invocations: number;
  tokens: number;
  cost_usd: number;
  start_time_ms: number;
}

export interface DeliveryCriterion {
  id: string;
  description: string;
  required_evidence_level: EvidenceLevel;
  satisfied: boolean;
  evidence_refs: string[];
}

export interface DeliveryEvaluation {
  verdict: "PASSED" | "REJECTED" | "EXCEPTION_APPROVED";
  criteria_results: Array<{
    criterion_id: string;
    description: string;
    satisfied: boolean;
    highest_evidence_level?: EvidenceLevel;
    reason?: string;
  }>;
  blocking_reasons: string[];
  exception?: {
    approved_by: string;
    reason: string;
    timestamp: string;
  };
}
