/**
 * Repair package for the same logical session.
 * The prompt carries a short excerpt. The full tracked diff, when git can
 * produce one, is a file in the workspace. The repository itself is not copied.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ClassifiedFailure } from "./classify.js";

export interface RepairContext {
  contract_id: string;
  contract_version: number;
  objective: string;
  criteria: string[];
  affected: string[];
  diff_excerpt: string;
  /** Path of the stored diff, or null when git produced nothing to store. */
  diff_ref: string | null;
  diff_truncated: boolean;
  /**
   * SHA-256 of HEAD, the stored diff bytes, and porcelain status.
   * Null when this directory is not a git work tree. Never a stand-in count.
   */
  workspace_hash: string | null;
  workspace_hash_kind: "git_head_and_diff" | "unavailable";
  validation_command: string;
  exit_code: number | null;
  output_excerpt: string;
  test_results: string;
  validator_findings: string[];
  prior_attempts: string[];
  hypothesis: string;
  constraints: string[];
  continuation: "logical_resume";
  text: string;
}

export interface WorkspaceRepairEvidence {
  affected: string[];
  diff_excerpt: string;
  diff_ref: string | null;
  diff_truncated: boolean;
  workspace_hash: string | null;
  workspace_hash_kind: "git_head_and_diff" | "unavailable";
  untracked: string[];
}

const DIFF_STORE_CAP = 256 * 1024;

const EXCERPT = 1200;

function clip(value: string, max = EXCERPT): string {
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max)}…`;
}

function unavailableEvidence(): WorkspaceRepairEvidence {
  return {
    affected: [],
    diff_excerpt: "",
    diff_ref: null,
    diff_truncated: false,
    workspace_hash: null,
    workspace_hash_kind: "unavailable",
    untracked: [],
  };
}

function git(workspace: string, args: string[], maxBuffer = DIFF_STORE_CAP + 65_536): { status: number | null; stdout: string } {
  const run = spawnSync("git", args, { cwd: workspace, encoding: "utf-8", maxBuffer });
  return { status: run.status, stdout: run.stdout ?? "" };
}

/** `file:newStartLine` from unified hunks, capped so the prompt cannot list the tree. */
export function affectedFromDiff(diff: string, limit = 40): string[] {
  const out: string[] = [];
  let file = "";
  for (const line of diff.split("\n")) {
    const header = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
    if (header) {
      file = header[2] === "/dev/null" ? header[1] : header[2];
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(line);
    if (hunk && file) {
      out.push(`${file}:${hunk[1]}`);
      if (out.length >= limit) break;
    }
  }
  return out;
}

/**
 * Tracked `git diff HEAD` plus porcelain names. Untracked file bodies stay on disk.
 * The hash is HEAD + stored diff + porcelain. It is not a hash of every file.
 */
export function collectWorkspaceRepairEvidence(workspace: string, label: string): WorkspaceRepairEvidence {
  const inside = git(workspace, ["rev-parse", "--is-inside-work-tree"]);
  if (inside.status !== 0 || inside.stdout.trim() !== "true") return unavailableEvidence();

  const head = git(workspace, ["rev-parse", "HEAD"]);
  if (head.status !== 0 || !/^[0-9a-f]{40}$/i.test(head.stdout.trim())) return unavailableEvidence();

  const diffRun = git(workspace, ["diff", "--no-ext-diff", "--unified=3", "HEAD"]);
  const diffFailed = diffRun.status == null || diffRun.status > 1;
  const rawDiff = diffFailed ? "" : diffRun.stdout;
  const diffTruncated = diffFailed || Buffer.byteLength(rawDiff) > DIFF_STORE_CAP;
  const storedDiff = diffTruncated ? rawDiff.slice(0, DIFF_STORE_CAP) : rawDiff;

  const porcelain = git(workspace, ["status", "--porcelain"]);
  const untracked = (porcelain.status === 0 ? porcelain.stdout : "")
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.startsWith("?? "))
    .map((line) => line.slice(3).trim())
    .filter(Boolean)
    .slice(0, 40);

  const headSha = head.stdout.trim();
  const workspaceHash = createHash("sha256")
    .update(headSha)
    .update("\0")
    .update(storedDiff)
    .update("\0")
    .update(porcelain.status === 0 ? porcelain.stdout : "")
    .digest("hex");

  let diffRef: string | null = null;
  if (storedDiff.length > 0 || untracked.length > 0) {
    const safe = label.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 120) || "repair";
    const dir = join(workspace, ".evolveloop", "repair-diffs");
    mkdirSync(dir, { recursive: true });
    diffRef = join(dir, `${safe}.diff`);
    const body = [
      `# git diff --no-ext-diff --unified=3 HEAD`,
      `# truncated=${diffTruncated}`,
      untracked.length ? `# untracked names only: ${untracked.join(", ")}` : "# untracked: none",
      storedDiff,
    ].join("\n");
    writeFileSync(diffRef, body, "utf-8");
  }

  return {
    affected: affectedFromDiff(storedDiff),
    diff_excerpt: clip(storedDiff),
    diff_ref: diffRef,
    diff_truncated: diffTruncated,
    workspace_hash: workspaceHash,
    workspace_hash_kind: "git_head_and_diff",
    untracked,
  };
}

export function buildRepairContext(input: {
  contract_id: string;
  contract_version: number;
  objective: string;
  criteria: string[];
  failure: ClassifiedFailure;
  diff_excerpt?: string;
  evidence?: WorkspaceRepairEvidence;
  validation_command?: string;
  exit_code?: number | null;
  output_excerpt?: string;
  test_results?: string;
  prior_attempts: string[];
  constraints?: string[];
}): RepairContext {
  const findings = input.failure.evidence.slice(0, 6);
  const evidence = input.evidence;
  const diff = clip(evidence?.diff_excerpt || input.diff_excerpt || "");
  const output = clip(input.output_excerpt ?? "");
  const command = input.validation_command ?? "(none recorded)";
  const tests = input.test_results?.trim() || "(none recorded)";
  const affected = evidence?.affected ?? [];
  const hashKind = evidence?.workspace_hash_kind ?? "unavailable";
  const hash = evidence?.workspace_hash ?? null;
  const lines = [
    "Repair instruction for the same EvolveLoop session. The previous prompt is unchanged.",
    `Continuation: logical_resume. This is a new invocation, not a native provider resume.`,
    `Contract: ${input.contract_id} version ${input.contract_version}`,
    `Objective: ${clip(input.objective, 500)}`,
    `Failure class: ${input.failure.class}`,
    `Symptom: ${input.failure.symptom}`,
    `Hypothesis (unconfirmed): ${input.failure.hypothesis}`,
    `Validation command: ${command}`,
    `Exit code: ${input.exit_code ?? "null"}`,
    `Test results: ${clip(tests, 500)}`,
    `Findings:`,
    ...findings.map((f) => `- ${f}`),
    affected.length ? `Affected: ${affected.join(", ")}` : "Affected: (none collected)",
    diff ? `Diff excerpt: ${diff}` : "Diff excerpt: (none collected)",
    evidence?.diff_ref
      ? `Full diff reference: ${evidence.diff_ref}`
      : "Full diff reference: unavailable",
    `Diff truncated: ${evidence?.diff_truncated ?? false}`,
    hash
      ? `Workspace hash (${hashKind}): ${hash}`
      : "Workspace hash: unavailable",
    evidence?.untracked.length
      ? `Untracked names: ${evidence.untracked.join(", ")}`
      : "Untracked names: (none)",
    output ? `Output excerpt: ${output}` : "Output excerpt: (none collected)",
    input.prior_attempts.length
      ? `Prior attempt signatures: ${input.prior_attempts.join(", ")}`
      : "Prior attempt signatures: (none)",
    "Change only what the finding requires. Do not rewrite unrelated files.",
    "Read the diff reference in this workspace. Do not expect the repository body in this prompt.",
  ];
  return {
    contract_id: input.contract_id,
    contract_version: input.contract_version,
    objective: input.objective,
    criteria: input.criteria.slice(0, 12),
    affected,
    diff_excerpt: diff,
    diff_ref: evidence?.diff_ref ?? null,
    diff_truncated: evidence?.diff_truncated ?? false,
    workspace_hash: hash,
    workspace_hash_kind: hashKind,
    validation_command: command,
    exit_code: input.exit_code ?? null,
    output_excerpt: output,
    test_results: tests,
    validator_findings: findings,
    prior_attempts: input.prior_attempts,
    hypothesis: input.failure.hypothesis,
    constraints: input.constraints ?? [],
    continuation: "logical_resume",
    text: lines.join("\n"),
  };
}
