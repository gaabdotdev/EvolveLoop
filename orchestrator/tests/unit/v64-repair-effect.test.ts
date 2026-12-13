import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import {
  buildRepairContext,
  collectWorkspaceRepairEvidence,
} from "../../src/v3/closed-loop/repair.js";
import {
  canAdaptRepairStrategy,
  detectRepairEffect,
  nextRepairStrategy,
} from "../../src/v3/closed-loop/repair-effect.js";
import { classifyFailure } from "../../src/v3/closed-loop/classify.js";

function gitInit(ws: string): void {
  execFileSync("git", ["init"], { cwd: ws, stdio: "pipe" });
  execFileSync("git", ["config", "user.email", "rr@local"], { cwd: ws, stdio: "pipe" });
  execFileSync("git", ["config", "user.name", "rr"], { cwd: ws, stdio: "pipe" });
  writeFileSync(join(ws, "package.json"), JSON.stringify({ name: "rr", scripts: { test: "node --test" } }));
  writeFileSync(
    join(ws, "test.mjs"),
    `import test from "node:test";
import assert from "node:assert/strict";
import { add } from "./lib.mjs";
test("add", () => assert.equal(add(2, 3), 5));
`,
  );
  execFileSync("git", ["add", "package.json", "test.mjs"], { cwd: ws, stdio: "pipe" });
  execFileSync("git", ["commit", "-m", "base"], { cwd: ws, stdio: "pipe" });
}

describe("V6.4 repair effect detection", () => {
  it("detects REPAIR_NO_EFFECT when workspace hash is unchanged", () => {
    const ws = mkdtempSync(join(tmpdir(), "v64-rr-noeff-"));
    gitInit(ws);
    writeFileSync(join(ws, "lib.mjs"), "export function add(a,b){return a-b}\n");
    const before = collectWorkspaceRepairEvidence(ws, "a0");
    const after = collectWorkspaceRepairEvidence(ws, "a1");
    const effect = detectRepairEffect({ before, after, failure_persists: false });
    expect(effect.outcome).toBe("REPAIR_NO_EFFECT");
  });

  it("detects an effective change when an untracked file is fixed", () => {
    const ws = mkdtempSync(join(tmpdir(), "v64-rr-eff-"));
    gitInit(ws);
    writeFileSync(join(ws, "lib.mjs"), "export function add(a,b){return a-b}\n");
    const before = collectWorkspaceRepairEvidence(ws, "b0");
    writeFileSync(join(ws, "lib.mjs"), "export function add(a,b){return a+b}\n");
    const after = collectWorkspaceRepairEvidence(ws, "b1");
    const effect = detectRepairEffect({ before, after, failure_persists: false });
    expect(effect.outcome).toBe("REPAIR_EFFECTIVE");
    expect(before.workspace_hash).not.toBe(after.workspace_hash);
    expect(after.untracked_artifacts[0]?.snapshot_ref).toBeTruthy();
    const body = readFileSync(after.untracked_artifacts[0]!.snapshot_ref!, "utf-8");
    expect(body).toContain("a+b");
  });

  it("adapts strategy after no-effect and embeds source excerpts", () => {
    expect(nextRepairStrategy("baseline", "REPAIR_NO_EFFECT")).toBe("include_source_excerpt");
    expect(nextRepairStrategy("include_source_excerpt", "REPAIR_NO_EFFECT")).toBe(
      "include_assertion_and_source",
    );
    expect(canAdaptRepairStrategy("rebuild_context_with_permissions", "REPAIR_NO_EFFECT")).toBe(
      false,
    );

    const ws = mkdtempSync(join(tmpdir(), "v64-rr-strat-"));
    gitInit(ws);
    writeFileSync(join(ws, "lib.mjs"), "export function add(a,b){return a-b}\n");
    const evidence = collectWorkspaceRepairEvidence(ws, "s0");
    const failure = classifyFailure({
      validator_status: "NOT_PASS",
      validator_code: "EXIT_NONZERO",
      reasons: ["command_failed:test:EXIT_NONZERO expected 5 actual -1"],
      exit_code: 1,
    });
    const repair = buildRepairContext({
      contract_id: "gc-test",
      contract_version: 1,
      objective: "add must return plus",
      criteria: ["add(2,3)===5"],
      failure,
      evidence,
      validation_command: "npm test",
      exit_code: 1,
      output_excerpt: "AssertionError: expected -1 to equal 5",
      test_results: "test exit=1 FAIL",
      prior_attempts: [failure.signature],
      prior_outcomes: [
        {
          attempt: 1,
          outcome: "REPAIR_NO_EFFECT",
          strategy: "baseline",
          hash_before: evidence.workspace_hash,
          hash_after: evidence.workspace_hash,
          signature: failure.signature,
          at: new Date().toISOString(),
        },
      ],
      strategy: "include_source_excerpt",
    });
    expect(repair.strategy).toBe("include_source_excerpt");
    expect(repair.text).toContain("Repair strategy: include_source_excerpt");
    expect(repair.text).toContain("REPAIR_NO_EFFECT");
    expect(repair.text).toContain("Source excerpts");
    expect(repair.text).toContain("return a-b");
  });

  it("marks persistent same-error after an unrelated change", () => {
    const ws = mkdtempSync(join(tmpdir(), "v64-rr-same-"));
    gitInit(ws);
    writeFileSync(join(ws, "lib.mjs"), "export function add(a,b){return a-b}\n");
    const before = collectWorkspaceRepairEvidence(ws, "c0");
    writeFileSync(join(ws, "notes.txt"), "noise\n");
    const after = collectWorkspaceRepairEvidence(ws, "c1");
    const effect = detectRepairEffect({
      before,
      after,
      failure_persists: true,
      affected_paths: ["lib.mjs"],
    });
    expect(effect.outcome).toBe("REPAIR_UNRELATED");
  });
});
