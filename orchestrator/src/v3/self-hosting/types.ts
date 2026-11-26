/**
 * V5.1 M12 — Self-Hosting & Reliability Types.
 */

export type SelfHostingMaturityLevel =
  | "LEVEL_0_INSPECTION"
  | "LEVEL_1_ISOLATED_CHANGE"
  | "LEVEL_2_MULTI_TASK"
  | "LEVEL_3_RECOVERY"
  | "LEVEL_4_HANDOFF"
  | "LEVEL_5_SUPERVISED_EVOLUTION";

export interface ReliabilityReport {
  work_id: string;
  goal: string;
  maturity_level: SelfHostingMaturityLevel;
  total_tasks: number;
  total_attempts: number;
  timeouts_observed: number;
  retries_executed: number;
  checkpoints_recorded: number;
  artifacts_modified: string[];
  tests_executed: Array<{
    command: string;
    passed: boolean;
    exit_code: number;
  }>;
  grants_applied: string[];
  unknown_effects: number;
  final_verdict: "PASSED" | "BLOCKED" | "HUMAN_REVIEW_REQUIRED";
  generated_at: string;
}
