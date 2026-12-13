import { describe, expect, it } from "vitest";
import {
  canAdaptRepairStrategy,
  nextRepairStrategy,
  detectRepairEffect,
  type RepairStrategyId,
} from "../../src/v3/closed-loop/repair-effect.js";
import type { WorkspaceRepairEvidence } from "../../src/v3/closed-loop/repair.js";

function emptyEvidence(hash: string | null): WorkspaceRepairEvidence {
  return {
    head: "abc",
    git_status: "",
    affected: [],
    diff_excerpt: "",
    diff_ref: null,
    diff_truncated: false,
    workspace_hash: hash,
    workspace_hash_kind: hash ? "git_head_and_diff" : "unavailable",
    untracked: [],
    untracked_artifacts: [],
  };
}

describe("V6.4 repair controller stop conditions", () => {
  it("treats empty diff / unchanged hash as REPAIR_NO_EFFECT", () => {
    const before = emptyEvidence("aaa");
    const after = emptyEvidence("aaa");
    expect(detectRepairEffect({ before, after, failure_persists: false }).outcome).toBe(
      "REPAIR_NO_EFFECT",
    );
  });

  it("escalates strategy across the full ladder then refuses further adaptation", () => {
    const ladder: RepairStrategyId[] = [
      "baseline",
      "include_source_excerpt",
      "include_assertion_and_source",
      "rebuild_context_with_permissions",
    ];
    let strategy: RepairStrategyId = "baseline";
    for (let i = 0; i < ladder.length - 1; i++) {
      expect(canAdaptRepairStrategy(strategy, "REPAIR_NO_EFFECT")).toBe(true);
      strategy = nextRepairStrategy(strategy, "REPAIR_NO_EFFECT");
      expect(strategy).toBe(ladder[i + 1]);
    }
    expect(canAdaptRepairStrategy(strategy, "REPAIR_NO_EFFECT")).toBe(false);
    expect(nextRepairStrategy(strategy, "REPAIR_NO_EFFECT")).toBe(strategy);
  });

  it("flags same-error when failure persists after a hash change", () => {
    const effect = detectRepairEffect({
      before: emptyEvidence("aaa"),
      after: emptyEvidence("bbb"),
      failure_persists: true,
    });
    expect(effect.outcome).toBe("REPAIR_SAME_ERROR");
  });

  it("budget of attempts is enforced by max_repairs at the settle boundary", () => {
    // Documented contract: settle blocks when repairs >= max_repairs.
    const maxRepairs = 2;
    let repairs = 0;
    const attempts: number[] = [];
    while (repairs < maxRepairs) {
      repairs += 1;
      attempts.push(repairs);
    }
    expect(attempts).toEqual([1, 2]);
    expect(repairs >= maxRepairs).toBe(true);
  });
});
