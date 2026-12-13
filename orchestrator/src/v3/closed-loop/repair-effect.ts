/**
 * Detects ineffective repair attempts and adapts recovery strategy.
 * A model reply alone is never treated as a successful repair.
 */

import { readFileSync } from "node:fs";
import type { WorkspaceRepairEvidence } from "./repair.js";

export type RepairOutcomeCode =
  | "REPAIR_EFFECTIVE"
  | "REPAIR_NO_EFFECT"
  | "REPAIR_OUT_OF_SCOPE"
  | "REPAIR_UNRELATED"
  | "REPAIR_SAME_ERROR";

export type RepairStrategyId =
  | "baseline"
  | "include_source_excerpt"
  | "include_assertion_and_source"
  | "rebuild_context_with_permissions";

export interface RepairAttemptRecord {
  attempt: number;
  outcome: RepairOutcomeCode;
  strategy: RepairStrategyId;
  hash_before: string | null;
  hash_after: string | null;
  signature: string;
  at: string;
}

const STRATEGY_ORDER: RepairStrategyId[] = [
  "baseline",
  "include_source_excerpt",
  "include_assertion_and_source",
  "rebuild_context_with_permissions",
];

export function detectRepairEffect(input: {
  before: WorkspaceRepairEvidence;
  after: WorkspaceRepairEvidence;
  failure_persists: boolean;
  affected_paths?: string[];
}): { outcome: RepairOutcomeCode; detail: string } {
  const beforeHash = input.before.workspace_hash;
  const afterHash = input.after.workspace_hash;

  if (beforeHash && afterHash && beforeHash === afterHash) {
    return {
      outcome: "REPAIR_NO_EFFECT",
      detail: "Workspace hash unchanged after repair attempt",
    };
  }

  const beforeSnap = new Map(
    input.before.untracked_artifacts
      .filter((a) => a.snapshot_ref)
      .map((a) => [a.path, a.sha256]),
  );
  const afterSnap = new Map(
    input.after.untracked_artifacts
      .filter((a) => a.snapshot_ref)
      .map((a) => [a.path, a.sha256]),
  );
  let snapChanged = false;
  for (const [path, sha] of afterSnap) {
    if (beforeSnap.get(path) !== sha) {
      snapChanged = true;
      break;
    }
  }
  if (
    !snapChanged &&
    input.before.diff_excerpt === input.after.diff_excerpt &&
    input.before.git_status === input.after.git_status &&
    (!beforeHash || !afterHash || beforeHash === afterHash)
  ) {
    return {
      outcome: "REPAIR_NO_EFFECT",
      detail: "No tracked diff or untracked snapshot change",
    };
  }

  const affected = input.affected_paths ?? [];
  if (affected.length > 0) {
    const beforeSnapSha = new Map(input.before.untracked_artifacts.map((a) => [a.path, a.sha256]));
    const afterSnapSha = new Map(input.after.untracked_artifacts.map((a) => [a.path, a.sha256]));
    const trackedChanged = new Set(input.after.affected.map((a) => a.split(":")[0] ?? a));
    const relevantChanged = affected.some((p) => {
      if (trackedChanged.has(p) || [...trackedChanged].some((c) => c.endsWith(p))) return true;
      return beforeSnapSha.get(p) !== afterSnapSha.get(p);
    });
    if (!relevantChanged && (beforeHash !== afterHash || snapChanged)) {
      return {
        outcome: "REPAIR_UNRELATED",
        detail: "Workspace changed but not on paths related to the failure",
      };
    }
  }

  if (input.failure_persists) {
    return {
      outcome: "REPAIR_SAME_ERROR",
      detail: "Workspace changed but the original failure signature persists",
    };
  }

  return {
    outcome: "REPAIR_EFFECTIVE",
    detail: "Workspace changed after repair attempt",
  };
}

export function nextRepairStrategy(
  current: RepairStrategyId,
  outcome: RepairOutcomeCode,
): RepairStrategyId {
  if (outcome === "REPAIR_EFFECTIVE") return current;
  const idx = STRATEGY_ORDER.indexOf(current);
  if (idx < 0 || idx >= STRATEGY_ORDER.length - 1) return current;
  return STRATEGY_ORDER[idx + 1]!;
}

export function canAdaptRepairStrategy(
  current: RepairStrategyId,
  outcome: RepairOutcomeCode | null,
): boolean {
  if (!outcome) return true;
  if (outcome === "REPAIR_EFFECTIVE") return true;
  const idx = STRATEGY_ORDER.indexOf(current);
  return idx >= 0 && idx < STRATEGY_ORDER.length - 1;
}

/** Short excerpts from untracked snapshots for adapted repair prompts. */
export function loadUntrackedExcerpts(
  evidence: WorkspaceRepairEvidence,
  maxFiles = 4,
  maxBytes = 800,
): string[] {
  const lines: string[] = [];
  for (const artifact of evidence.untracked_artifacts.slice(0, maxFiles)) {
    if (!artifact.snapshot_ref) continue;
    try {
      const body = readFileSync(artifact.snapshot_ref, "utf-8");
      const excerpt = body.length <= maxBytes ? body : `${body.slice(0, maxBytes)}…`;
      lines.push(`--- ${artifact.path} (sha256=${artifact.sha256.slice(0, 12)}…) ---\n${excerpt}`);
    } catch {
      lines.push(`--- ${artifact.path}: snapshot unreadable ---`);
    }
  }
  return lines;
}
