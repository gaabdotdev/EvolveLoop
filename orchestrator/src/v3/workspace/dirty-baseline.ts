/**
 * V5.1 M01 — Workspace dirty baseline + attributable diff (minimal slice).
 * Never assign pre-existing dirty files to an Attempt. Never reset/clean tree.
 */

import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

export type DirtyPolicy = "warn" | "require_confirm" | "refuse" | "allow_recorded";

export interface GitBaselineSnapshot {
  kind: "GitBaselineSnapshot";
  workspace: string;
  captured_at: string;
  git_available: boolean;
  branch?: string;
  head?: string;
  dirty: boolean;
  /** porcelain paths present before Attempt. */
  pre_existing_paths: string[];
  status_porcelain: string[];
  policy: DirtyPolicy;
  policy_decision: "proceed" | "refuse" | "needs_confirm";
  notes: string[];
}

export interface AttributableDiff {
  kind: "AttributableDiff";
  attempt_id?: string;
  baseline_at: string;
  computed_at: string;
  /** Paths changed after baseline that were NOT in pre_existing set. */
  attributable_paths: string[];
  /** Paths that were already dirty — never auto-attributed. */
  pre_existing_unchanged_or_still_dirty: string[];
  notes: string[];
}

function runGit(cwd: string, args: string[]): { ok: boolean; stdout: string; stderr: string } {
  const r = spawnSync("git", args, {
    cwd,
    encoding: "utf-8",
    timeout: 15_000,
    env: { PATH: process.env.PATH, LANG: process.env.LANG ?? "C" },
  });
  return {
    ok: r.status === 0,
    stdout: (r.stdout ?? "").toString(),
    stderr: (r.stderr ?? "").toString(),
  };
}

function porcelainPaths(lines: string[]): string[] {
  const out: string[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    // porcelain v1: XY PATH or XY ORIG -> PATH
    const rest = line.slice(3);
    const arrow = rest.indexOf(" -> ");
    const path = arrow >= 0 ? rest.slice(arrow + 4) : rest;
    if (path) out.push(path.trim());
  }
  return out;
}

export function captureGitBaseline(
  workspaceRoot: string,
  policy: DirtyPolicy = "warn",
  opts?: { confirmed?: boolean },
): GitBaselineSnapshot {
  const workspace = resolve(workspaceRoot);
  const notes: string[] = [];
  const captured_at = new Date().toISOString();

  const rev = runGit(workspace, ["rev-parse", "--is-inside-work-tree"]);
  if (!rev.ok) {
    return {
      kind: "GitBaselineSnapshot",
      workspace,
      captured_at,
      git_available: false,
      dirty: false,
      pre_existing_paths: [],
      status_porcelain: [],
      policy,
      policy_decision: "proceed",
      notes: ["git_unavailable_or_not_a_repo"],
    };
  }

  const branch = runGit(workspace, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const head = runGit(workspace, ["rev-parse", "HEAD"]);
  const status = runGit(workspace, ["status", "--porcelain"]);
  const status_porcelain = status.stdout.split("\n").filter((l) => l.trim());
  const pre_existing_paths = porcelainPaths(status_porcelain);
  const dirty = pre_existing_paths.length > 0;

  let policy_decision: GitBaselineSnapshot["policy_decision"] = "proceed";
  if (dirty) {
    notes.push(`dirty_pre_existing:${pre_existing_paths.length}`);
    if (policy === "refuse") {
      policy_decision = "refuse";
      notes.push("policy_refuse_dirty");
    } else if (policy === "require_confirm") {
      policy_decision = opts?.confirmed ? "proceed" : "needs_confirm";
      notes.push(opts?.confirmed ? "confirmed_dirty_proceed" : "needs_confirm_dirty");
    } else if (policy === "allow_recorded") {
      notes.push("allow_recorded_dirty");
    } else {
      notes.push("warn_dirty");
    }
  }

  return {
    kind: "GitBaselineSnapshot",
    workspace,
    captured_at,
    git_available: true,
    branch: branch.ok ? branch.stdout.trim() : undefined,
    head: head.ok ? head.stdout.trim() : undefined,
    dirty,
    pre_existing_paths,
    status_porcelain,
    policy,
    policy_decision,
    notes,
  };
}

/**
 * Diff attributable to Attempt = current dirty paths minus baseline pre_existing.
 * Pre-existing paths are never auto-attributed even if still modified.
 */
export function computeAttributableDiff(
  workspaceRoot: string,
  baseline: GitBaselineSnapshot,
  opts?: { attempt_id?: string },
): AttributableDiff {
  const workspace = resolve(workspaceRoot);
  const computed_at = new Date().toISOString();
  const notes: string[] = [...baseline.notes];

  if (!baseline.git_available) {
    return {
      kind: "AttributableDiff",
      attempt_id: opts?.attempt_id,
      baseline_at: baseline.captured_at,
      computed_at,
      attributable_paths: [],
      pre_existing_unchanged_or_still_dirty: baseline.pre_existing_paths,
      notes: [...notes, "git_unavailable_no_attribution"],
    };
  }

  const status = runGit(workspace, ["status", "--porcelain"]);
  const current = porcelainPaths(status.stdout.split("\n").filter((l) => l.trim()));
  const pre = new Set(baseline.pre_existing_paths);
  const attributable_paths = current.filter((p) => !pre.has(p));
  const pre_existing_unchanged_or_still_dirty = current.filter((p) => pre.has(p));

  notes.push(`attributable=${attributable_paths.length}`);
  notes.push(`pre_existing_still=${pre_existing_unchanged_or_still_dirty.length}`);

  return {
    kind: "AttributableDiff",
    attempt_id: opts?.attempt_id,
    baseline_at: baseline.captured_at,
    computed_at,
    attributable_paths,
    pre_existing_unchanged_or_still_dirty,
    notes,
  };
}
