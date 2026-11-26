/**
 * V5.1 M12 — Reliability Report Generator.
 * Compila o relatório formal de confiabilidade e rastreabilidade por Work.
 */

import type { ReliabilityReport, SelfHostingMaturityLevel } from "./types.js";
import type { ContinuityMemory } from "../continuity-handoff/types.js";

export class ReliabilityReportGenerator {
  public static generate(
    mem: ContinuityMemory,
    maturityLevel: SelfHostingMaturityLevel,
    stats: {
      total_tasks: number;
      total_attempts: number;
      timeouts_observed: number;
      retries_executed: number;
      checkpoints_recorded: number;
      unknown_effects?: number;
      final_verdict?: "PASSED" | "BLOCKED" | "HUMAN_REVIEW_REQUIRED";
    }
  ): ReliabilityReport {
    const allTestsPassed =
      mem.test_results.length > 0 && mem.test_results.every((t) => t.passed);
    const hasUnknown = (stats.unknown_effects ?? 0) > 0;

    let verdict: "PASSED" | "BLOCKED" | "HUMAN_REVIEW_REQUIRED" = stats.final_verdict || "PASSED";
    if (hasUnknown) {
      verdict = "HUMAN_REVIEW_REQUIRED";
    } else if (!allTestsPassed && mem.test_results.length > 0) {
      verdict = "BLOCKED";
    }

    return {
      work_id: mem.work_id,
      goal: mem.goal,
      maturity_level: maturityLevel,
      total_tasks: stats.total_tasks,
      total_attempts: stats.total_attempts,
      timeouts_observed: stats.timeouts_observed,
      retries_executed: stats.retries_executed,
      checkpoints_recorded: stats.checkpoints_recorded,
      artifacts_modified: mem.modified_artifacts.map((a) => a.path),
      tests_executed: mem.test_results.map((t) => ({
        command: t.command,
        passed: t.passed,
        exit_code: t.exit_code,
      })),
      grants_applied: ["filesystem.read", "filesystem.write"],
      unknown_effects: stats.unknown_effects ?? 0,
      final_verdict: verdict,
      generated_at: new Date().toISOString(),
    };
  }
}
