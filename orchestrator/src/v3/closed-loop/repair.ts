/**
 * Repair package for the same logical session.
 * The prompt carries a short excerpt. The full tracked diff, when git can
 * produce one, is a file in the workspace. The repository itself is not copied.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { ClassifiedFailure } from "./classify.js";
import {
  loadUntrackedExcerpts,
  type RepairAttemptRecord,
  type RepairStrategyId,
} from "./repair-effect.js";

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
 * SHA-256 of HEAD, the stored diff bytes, porcelain status, workspace path,
 * and the bytes of untracked snapshots. Null outside a git work tree.
 */
  workspace_hash: string | null;
  workspace_hash_kind: "git_head_and_diff" | "git_head_diff_and_untracked" | "unavailable";
  validation_command: string;
  exit_code: number | null;
  output_excerpt: string;
  test_results: string;
  validator_findings: string[];
  prior_attempts: string[];
  hypothesis: string;
  constraints: string[];
  continuation: "logical_resume";
  strategy: RepairStrategyId;
  text: string;
}

export interface UntrackedRepairArtifact {
  path: string;
  sha256: string;
  snapshot_ref: string | null;
  bytes: number;
  omitted_reason?: string;
}

export interface WorkspaceRepairEvidence {
  head: string | null;
  git_status: string;
  affected: string[];
  diff_excerpt: string;
  diff_ref: string | null;
  diff_truncated: boolean;
  workspace_hash: string | null;
  workspace_hash_kind: "git_head_and_diff" | "git_head_diff_and_untracked" | "unavailable";
  untracked: string[];
  untracked_artifacts: UntrackedRepairArtifact[];
}

const DIFF_STORE_CAP = 256 * 1024;
const SNAPSHOT_CAP = 64 * 1024;

const EXCERPT = 1200;

function clip(value: string, max = EXCERPT): string {
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max)}…`;
}

function unavailableEvidence(): WorkspaceRepairEvidence {
  return {
    head: null,
    git_status: "",
    affected: [],
    diff_excerpt: "",
    diff_ref: null,
    diff_truncated: false,
    workspace_hash: null,
    workspace_hash_kind: "unavailable",
    untracked: [],
    untracked_artifacts: [],
  };
}

function snapshotUntracked(workspace: string, label: string, paths: string[]): UntrackedRepairArtifact[] {
  const safe = label.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 80) || "repair";
  const dir = join(workspace, ".evolveloop", "repair-snapshots", safe);
  const out: UntrackedRepairArtifact[] = [];
  for (const rel of paths) {
    const abs = resolve(workspace, rel);
    const inside = relative(resolve(workspace), abs);
    if (inside.startsWith("..") || inside.includes("..")) {
      out.push({ path: rel, sha256: "", snapshot_ref: null, bytes: 0, omitted_reason: "outside_workspace" });
      continue;
    }
    let info: ReturnType<typeof statSync>;
    try {
      info = statSync(abs);
    } catch {
      out.push({ path: rel, sha256: "", snapshot_ref: null, bytes: 0, omitted_reason: "unreadable" });
      continue;
    }
    if (!info.isFile()) {
      out.push({
        path: rel,
        sha256: createHash("sha256").update(`directory:${rel}`).digest("hex"),
        snapshot_ref: null,
        bytes: 0,
        omitted_reason: "not_a_file",
      });
      continue;
    }
    if (info.size > SNAPSHOT_CAP) {
      out.push({
        path: rel,
        sha256: createHash("sha256").update(`oversized:${rel}:${info.size}`).digest("hex"),
        snapshot_ref: null,
        bytes: info.size,
        omitted_reason: "over_64kib",
      });
      continue;
    }
    const body = readFileSync(abs);
    const sha = createHash("sha256").update(body).digest("hex");
    mkdirSync(dir, { recursive: true });
    const snapName = rel.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 120) || "file";
    const snapPath = join(dir, `${sha.slice(0, 12)}-${snapName}`);
    writeFileSync(snapPath, body);
    out.push({ path: rel, sha256: sha, snapshot_ref: snapPath, bytes: body.length });
  }
  return out;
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
 * Tracked `git diff HEAD`, porcelain, and capped snapshots of untracked files.
 * The prompt lists snapshot paths. It does not inline those bodies.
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
  // Ignore EvolveLoop's own evidence store so collecting a snapshot does not
  // look like a user workspace change on the next collect.
  const porcelainLines = (porcelain.status === 0 ? porcelain.stdout : "")
    .split("\n")
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .filter((line) => {
      const path = line.slice(3).trim();
      return path !== ".evolveloop" && !path.startsWith(".evolveloop/");
    });
  const untracked = porcelainLines
    .filter((line) => line.startsWith("?? "))
    .map((line) => line.slice(3).trim())
    .filter(Boolean)
    .slice(0, 40);

  const headSha = head.stdout.trim();
  const artifacts = snapshotUntracked(workspace, label, untracked);
  const statusText = porcelainLines.join("\n");
  const hasher = createHash("sha256");
  hasher.update(resolve(workspace)).update("\0").update(headSha).update("\0").update(storedDiff).update("\0").update(statusText);
  for (const artifact of artifacts) {
    hasher.update("\0").update(artifact.path).update("\0").update(artifact.sha256);
    if (artifact.snapshot_ref) {
      try {
        hasher.update(readFileSync(artifact.snapshot_ref));
      } catch {
        hasher.update("missing-snapshot");
      }
    }
  }
  const workspaceHash = hasher.digest("hex");
  const hashKind = artifacts.length > 0 ? "git_head_diff_and_untracked" : "git_head_and_diff";

  let diffRef: string | null = null;
  if (storedDiff.length > 0 || untracked.length > 0) {
    const safe = label.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 120) || "repair";
    const dir = join(workspace, ".evolveloop", "repair-diffs");
    mkdirSync(dir, { recursive: true });
    diffRef = join(dir, `${safe}.diff`);
    const body = [
      `# git diff --no-ext-diff --unified=3 HEAD`,
      `# truncated=${diffTruncated}`,
      untracked.length
        ? `# untracked names: ${untracked.join(", ")} (bodies are snapshots, not this diff)`
        : "# untracked: none",
      storedDiff,
    ].join("\n");
    writeFileSync(diffRef, body, "utf-8");
  }

  return {
    head: headSha,
    git_status: statusText.trim(),
    affected: affectedFromDiff(storedDiff),
    diff_excerpt: clip(storedDiff),
    diff_ref: diffRef,
    diff_truncated: diffTruncated,
    workspace_hash: workspaceHash,
    workspace_hash_kind: hashKind,
    untracked,
    untracked_artifacts: artifacts,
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
  prior_outcomes?: RepairAttemptRecord[];
  strategy?: RepairStrategyId;
  constraints?: string[];
  workspace_writable?: boolean;
}): RepairContext {
  const findings = input.failure.evidence.slice(0, 6);
  const evidence = input.evidence;
  const strategy: RepairStrategyId = input.strategy ?? "baseline";
  const diff = clip(evidence?.diff_excerpt || input.diff_excerpt || "");
  const output = clip(input.output_excerpt ?? "");
  const command = input.validation_command ?? "(none recorded)";
  const tests = input.test_results?.trim() || "(none recorded)";
  const affected = evidence?.affected ?? [];
  const hashKind = evidence?.workspace_hash_kind ?? "unavailable";
  const hash = evidence?.workspace_hash ?? null;
  const includeSource =
    strategy === "include_source_excerpt" ||
    strategy === "include_assertion_and_source" ||
    strategy === "rebuild_context_with_permissions";
  const sourceExcerpts =
    includeSource && evidence ? loadUntrackedExcerpts(evidence) : [];

  const lines = [
    "Repair instruction for the same EvolveLoop session. The previous prompt is unchanged.",
    `Continuation: logical_resume. This is a new invocation, not a native provider resume.`,
    `Repair strategy: ${strategy}`,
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
    evidence?.head ? `HEAD: ${evidence.head}` : "HEAD: unavailable",
    evidence?.git_status
      ? `Git status: ${clip(evidence.git_status, 500)}`
      : "Git status: clean or unavailable",
    hash
      ? `Workspace hash (${hashKind}): ${hash}`
      : "Workspace hash: unavailable",
    evidence?.untracked.length
      ? `Untracked names: ${evidence.untracked.join(", ")}`
      : "Untracked names: (none)",
    ...(evidence?.untracked_artifacts ?? []).map((artifact) =>
      artifact.snapshot_ref
        ? `Untracked snapshot ${artifact.path} sha256=${artifact.sha256} ref=${artifact.snapshot_ref} bytes=${artifact.bytes}`
        : `Untracked snapshot ${artifact.path} omitted (${artifact.omitted_reason ?? "unavailable"})`,
    ),
    output ? `Output excerpt: ${output}` : "Output excerpt: (none collected)",
    input.prior_attempts.length
      ? `Prior attempt signatures: ${input.prior_attempts.join(", ")}`
      : "Prior attempt signatures: (none)",
    ...(input.prior_outcomes?.length
      ? [
          "Prior repair outcomes:",
          ...input.prior_outcomes.map(
            (row) =>
              `- attempt ${row.attempt}: ${row.outcome} strategy=${row.strategy} hash_before=${row.hash_before?.slice(0, 12) ?? "null"} hash_after=${row.hash_after?.slice(0, 12) ?? "null"}`,
          ),
        ]
      : []),
    ...(sourceExcerpts.length
      ? [
          "Source excerpts from recoverable untracked snapshots (edit these files in the workspace):",
          ...sourceExcerpts,
        ]
      : []),
    ...(strategy === "include_assertion_and_source" ||
    strategy === "rebuild_context_with_permissions"
      ? [
          "Exact assertion context is in the output excerpt above. Apply one fs.write or fs.patch to the failing source so expected and actual match.",
        ]
      : []),
    ...(strategy === "rebuild_context_with_permissions"
      ? [
          `Workspace write access: ${input.workspace_writable === false ? "UNAVAILABLE — report REPAIR_NO_EFFECT if you cannot write" : "available via fs.write / fs.patch"}`,
          "Re-read the failing file with fs.read, then overwrite the incorrect implementation. Do not only describe the fix.",
        ]
      : []),
    "Change only what the finding requires. Do not rewrite unrelated files.",
    "When the output shows an assertion, edit that file with one fs.write or fs.patch. A test failure is not a missing file.",
    "A reply without a workspace change is REPAIR_NO_EFFECT. You must modify the failing source.",
    "Read the diff reference and snapshot refs in this workspace. Do not expect the full repository body in this prompt.",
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
    strategy,
    text: lines.join("\n"),
  };
}
