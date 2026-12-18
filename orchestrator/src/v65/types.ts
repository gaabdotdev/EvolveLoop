/**
 * EvolveLoop V6.5 — shared contracts (interaction vs execution dimensions).
 * Schema family: evolveloop.io/v6.5/*
 */

export const V65_SCHEMA_FAMILY = "evolveloop.io/v6.5" as const;

export type InteractionMode = "CHAT" | "BUILD";

export type ExecutionState =
  | "IDLE"
  | "PLANNING"
  | "RUNNING"
  | "VERIFYING"
  | "BLOCKED"
  | "PAUSING"
  | "PAUSED"
  | "RESUMING"
  | "COMPLETED"
  | "FAILED"
  | "STOPPING"
  | "STOPPED";

export type AutonomyProfile = "SUPERVISED" | "AUTONOMOUS" | "UNRESTRICTED";

export type DecisionStatus = "provisional" | "confirmed";

export type ContextProvenance =
  | "user_declared"
  | "decision_approved"
  | "repo_extracted"
  | "agent_claim"
  | "evidence_validated";

export type EvidenceAcceptanceStatus = "COMPLETED" | "VERIFIED" | "ACCEPTED" | "REJECTED";

export type TokenMeasureKind = "reported" | "estimated" | "unavailable";

export interface ProvenancedValue<T = string> {
  value: T;
  provenance: ContextProvenance;
  source_ref?: string;
  updated_at: string;
}

export interface ArchitecturalDecision {
  id: string;
  statement: string;
  status: DecisionStatus;
  provenance: ContextProvenance;
  rationale?: string;
  updated_at: string;
}

export interface BuildBriefReference {
  path: string;
  kind: "file" | "doc" | "url" | "evidence";
  note?: string;
}

export interface BuildBrief {
  apiVersion: `${typeof V65_SCHEMA_FAMILY}/build-brief@1`;
  kind: "BuildBrief";
  brief_id: string;
  version: number;
  created_at: string;
  updated_at: string;
  project: {
    name: string;
    objective: string;
    workspace?: string;
  };
  scope: {
    in: string[];
    out: string[];
  };
  functional_requirements: ProvenancedValue[];
  non_functional_requirements: ProvenancedValue[];
  architecture: Record<string, ProvenancedValue>;
  technologies: ProvenancedValue[];
  dependencies: ProvenancedValue[];
  constraints: ProvenancedValue[];
  security_requirements: ProvenancedValue[];
  decisions: ArchitecturalDecision[];
  acceptance_criteria: Array<{
    id: string;
    description: string;
    mandatory: boolean;
    status: DecisionStatus;
  }>;
  verification_plan: string[];
  outstanding_questions: string[];
  risks: ProvenancedValue[];
  references: BuildBriefReference[];
  /** When set, this brief was frozen for a specific execution. */
  frozen_for_execution_id?: string;
  supersedes_version?: number;
}

export interface BuildBriefPatch {
  project?: Partial<BuildBrief["project"]>;
  scope?: Partial<BuildBrief["scope"]>;
  functional_requirements?: ProvenancedValue[];
  non_functional_requirements?: ProvenancedValue[];
  architecture?: Record<string, ProvenancedValue>;
  technologies?: ProvenancedValue[];
  dependencies?: ProvenancedValue[];
  constraints?: ProvenancedValue[];
  security_requirements?: ProvenancedValue[];
  decisions?: ArchitecturalDecision[];
  acceptance_criteria?: BuildBrief["acceptance_criteria"];
  verification_plan?: string[];
  outstanding_questions?: string[];
  risks?: ProvenancedValue[];
  references?: BuildBriefReference[];
}

export interface ModeTransitionRequest {
  target: InteractionMode;
  reason: string;
  brief_id?: string;
  brief_version?: number;
  /** Operator-confirmed force when questions remain (SUPERVISED still gates). */
  force?: boolean;
  requested_by: "user" | "model" | "system";
}

export type ModeTransitionResult =
  | {
      ok: true;
      from: InteractionMode;
      to: InteractionMode;
      frozen_brief_path?: string;
      frozen_brief_version?: number;
      message: string;
    }
  | {
      ok: false;
      code:
        | "missing_objective"
        | "insufficient_context"
        | "outstanding_questions"
        | "permission_denied"
        | "invalid_target"
        | "brief_invalid"
        | "already_in_mode";
      message: string;
      outstanding_questions?: string[];
    };

export interface V65SessionState {
  apiVersion: `${typeof V65_SCHEMA_FAMILY}/session@1`;
  session_id: string;
  workspace: string;
  interaction_mode: InteractionMode;
  execution_state: ExecutionState;
  autonomy_profile: AutonomyProfile;
  active_brief_id?: string;
  active_brief_version?: number;
  active_execution_id?: string;
  frozen_brief_path?: string;
  created_at: string;
  updated_at: string;
  last_checkpoint_at?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  created_at: string;
  tool_name?: string;
  tool_call_id?: string;
}

export interface ProjectContextFact {
  id: string;
  category:
    | "objective"
    | "architecture"
    | "technology"
    | "requirement"
    | "feature"
    | "task"
    | "issue"
    | "execution"
    | "evidence"
    | "other";
  statement: string;
  provenance: ContextProvenance;
  status?: "pending" | "done" | "blocked" | "unknown";
  refs?: string[];
  updated_at: string;
}

export interface ProjectContextSnapshot {
  apiVersion: `${typeof V65_SCHEMA_FAMILY}/project-context@1`;
  workspace: string;
  updated_at: string;
  facts: ProjectContextFact[];
  last_execution_id?: string;
  last_verified_at?: string;
}

export interface TaskEvidenceRecord {
  task_id: string;
  execution_id: string;
  status: EvidenceAcceptanceStatus;
  completed_at?: string;
  verified_at?: string;
  accepted_at?: string;
  rejection_reason?: string;
  files_changed: string[];
  tests: Array<{ name: string; passed: boolean; log_ref?: string }>;
  commands: Array<{ command: string; exit_code: number; log_ref?: string }>;
  verifier?: { verdict: string; session_id?: string };
  evidence_ids: string[];
  provenance: ContextProvenance[];
}

export interface BudgetSnapshot {
  execution_id?: string;
  task_budget_tokens?: number;
  worker_budget_tokens?: number;
  execution_budget_tokens?: number;
  retry_budget?: number;
  consumed_input_tokens: number;
  consumed_output_tokens: number;
  input_kind: TokenMeasureKind;
  output_kind: TokenMeasureKind;
  latency_ms?: number;
  cost_usd?: number | null;
}
