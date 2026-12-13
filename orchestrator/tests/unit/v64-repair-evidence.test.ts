/**
 * The repair prompt points at a stored diff and a git-state hash.
 * It does not embed the repository or untracked file bodies.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ClassifiedFailure } from "../../src/v3/closed-loop/classify.js";
import {
  buildRepairContext,
  collectWorkspaceRepairEvidence,
} from "../../src/v3/closed-loop/repair.js";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function git(cwd: string, args: string[]): void {
  const run = spawnSync("git", args, { cwd, encoding: "utf-8" });
  if (run.status !== 0) {
    throw new Error(run.stderr || run.stdout || `git ${args.join(" ")} failed`);
  }
}

function failure(): ClassifiedFailure {
  return {
    class: "test",
    symptom: "npm test exited 1",
    evidence: ["command_failed:test:EXIT"],
    hypothesis: "the assertion no longer matches the fixture",
    confirmed_cause: null,
    recoverable: true,
    signature: "test:npm-test",
  };
}

describe("repair evidence", () => {
  it("stores the tracked diff and a git-state hash without the untracked body", () => {
    const root = mkdtempSync(join(tmpdir(), "el-repair-diff-"));
    dirs.push(root);
    const hooks = join(root, "empty-hooks");
    mkdirSync(hooks);
    git(root, ["init"]);
    writeFileSync(join(root, "src.ts"), "export const n = 1\n");
    git(root, ["add", "src.ts"]);
    git(root, [
      "-c",
      "user.email=repair-test@example.com",
      "-c",
      "user.name=repair-test",
      "-c",
      `core.hooksPath=${hooks}`,
      "commit",
      "-m",
      "init",
    ]);
    writeFileSync(join(root, "src.ts"), "export const n = 2\n");
    writeFileSync(join(root, "notes.txt"), "UNTRACKED_BODY_SHOULD_STAY_OUT\n");

    const evidence = collectWorkspaceRepairEvidence(root, "sess-1-attempt-1");
    const repair = buildRepairContext({
      contract_id: "gc-repair",
      contract_version: 1,
      objective: "keep the exported constant correct",
      criteria: ["npm test passes"],
      failure: failure(),
      evidence,
      validation_command: "npm test",
      exit_code: 1,
      output_excerpt: "expected 1 received 2",
      test_results: "unit exit=1 failed",
      prior_attempts: ["test:npm-test"],
      constraints: ["stay in the workspace"],
    });

    expect(evidence.workspace_hash_kind).toBe("git_head_diff_and_untracked");
    expect(evidence.workspace_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(evidence.head).toMatch(/^[0-9a-f]{40}$/);
    const snapshot = evidence.untracked_artifacts.find((artifact) => artifact.path === "notes.txt");
    expect(snapshot?.snapshot_ref).toBeTruthy();
    expect(readFileSync(snapshot!.snapshot_ref!, "utf-8")).toContain("UNTRACKED_BODY_SHOULD_STAY_OUT");
    expect(evidence.affected).toContain("src.ts:1");
    expect(evidence.untracked).toEqual(["notes.txt"]);
    expect(evidence.diff_ref).toBeTruthy();
    const stored = readFileSync(evidence.diff_ref!, "utf-8");
    expect(stored).toContain("export const n = 2");
    expect(stored).not.toContain("UNTRACKED_BODY_SHOULD_STAY_OUT");
    expect(repair.text).toContain("logical_resume");
    expect(repair.text).toContain(evidence.diff_ref!);
    expect(repair.text).toContain(evidence.workspace_hash!);
    expect(repair.text).toContain("npm test");
    expect(repair.text).toContain("unit exit=1 failed");
    expect(repair.text).toContain("src.ts:1");
    expect(repair.text).toContain(snapshot!.snapshot_ref!);
    expect(repair.text).not.toContain("UNTRACKED_BODY_SHOULD_STAY_OUT");
    expect(repair.affected).toEqual(evidence.affected);
  });

  it("does not invent a hash outside a git work tree", () => {
    const root = mkdtempSync(join(tmpdir(), "el-repair-nogit-"));
    dirs.push(root);
    const evidence = collectWorkspaceRepairEvidence(root, "sess-2");
    expect(evidence.workspace_hash).toBeNull();
    expect(evidence.workspace_hash_kind).toBe("unavailable");
    expect(evidence.diff_ref).toBeNull();
    expect(evidence.affected).toEqual([]);
  });

  it("recovers a failing untracked module from the snapshot and the test passes", () => {
    const root = mkdtempSync(join(tmpdir(), "el-repair-product-"));
    dirs.push(root);
    const hooks = join(root, "empty-hooks");
    mkdirSync(hooks);
    git(root, ["init"]);
    writeFileSync(
      join(root, "test.mjs"),
      [
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        "import { add } from './lib.mjs';",
        "test('add', () => { assert.equal(add(2, 3), 5); });",
        "",
      ].join("\n"),
    );
    git(root, ["add", "test.mjs"]);
    git(root, [
      "-c",
      "user.email=repair-test@example.com",
      "-c",
      "user.name=repair-test",
      "-c",
      `core.hooksPath=${hooks}`,
      "commit",
      "-m",
      "test",
    ]);
    writeFileSync(join(root, "lib.mjs"), "export function add(a, b) {\n  return a - b;\n}\n");
    const failed = spawnSync(process.execPath, ["--test", "test.mjs"], { cwd: root, encoding: "utf8" });
    expect(failed.status).not.toBe(0);

    const evidence = collectWorkspaceRepairEvidence(root, "product-1");
    const artifact = evidence.untracked_artifacts.find((row) => row.path === "lib.mjs");
    expect(artifact?.snapshot_ref).toBeTruthy();
    const broken = readFileSync(artifact!.snapshot_ref!, "utf8");
    expect(broken).toContain("a - b");
    expect(evidence.workspace_hash_kind).toBe("git_head_diff_and_untracked");
    writeFileSync(join(root, "lib.mjs"), broken.replace("a - b", "a + b"));
    const passed = spawnSync(process.execPath, ["--test", "test.mjs"], { cwd: root, encoding: "utf8" });
    expect(passed.status).toBe(0);
  });
});
