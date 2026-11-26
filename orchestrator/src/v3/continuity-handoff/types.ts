/**
 * V5.1 M08B — Types para Continuidade, Memória Estruturada e Handoff entre Executores.
 */

import type { CapabilityAction } from "../governance-foundation/types.js";

export type ProvenanceKind = "fact" | "inference" | "hypothesis";

export interface DecisionRecord {
  id: string;
  topic: string;
  decision: string;
  rationale: string;
  kind: ProvenanceKind;
  evidence_refs: string[];
  timestamp: string;
}

export interface TestExecutionRecord {
  command: string;
  exit_code: number;
  summary: string;
  passed: boolean;
  timestamp: string;
}

export interface ModifiedArtifactRecord {
  path: string;
  change_type: "created" | "modified" | "deleted";
  hash?: string;
  summary?: string;
}

export interface ContinuityMemory {
  work_id: string;
  task_id: string;
  attempt_id: string;
  goal: string;
  acceptance_criteria: string[];
  completed_milestones: Array<{
    title: string;
    evidence: string;
    completed_at: string;
  }>;
  pending_items: string[];
  modified_artifacts: ModifiedArtifactRecord[];
  decisions: DecisionRecord[];
  test_results: TestExecutionRecord[];
  blocks_and_risks: string[];
  instructions_for_successor: string[];
  updated_at: string;
}

export interface HandoffPackage {
  schema_version: "v5.1";
  handoff_id: string;
  work_id: string;
  task_id: string;
  source_attempt_id: string;
  source_executor: {
    kind: "native_runtime" | "external_adapter";
    id: string;
  };
  target_executor?: {
    kind: "native_runtime" | "external_adapter";
    id: string;
  };
  checkpoint_id: string;
  remaining_plan: string[];
  continuity_memory: ContinuityMemory;
  applied_skills: Array<{
    name: string;
    version: string;
  }>;
  required_capabilities: CapabilityAction[];
  inherited_grants: CapabilityAction[];
  requires_secrets_revalidation: boolean;
  transfer_limitations: string[];
  created_at: string;
}

export interface HandoffTransitionResult {
  success: boolean;
  handoff_package?: HandoffPackage;
  new_attempt_id?: string;
  denial_reason?: string;
}
