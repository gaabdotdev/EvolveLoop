/**
 * useCommandInput — workspace @file autocomplete + session command history helpers.
 */

import { readdirSync } from "node:fs";
import { join, relative } from "node:path";

const IGNORE_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  ".evolveloop",
  "coverage",
]);

/** Fast bounded workspace file scan for `@` autocomplete (max 200 files, depth 4). */
export function scanWorkspaceFiles(
  workspace: string,
  maxFiles = 200,
  maxDepth = 4,
): string[] {
  const out: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (out.length >= maxFiles || depth > maxDepth) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (out.length >= maxFiles) return;
      if (ent.name.startsWith(".") && ent.name !== ".env.example") continue;
      if (IGNORE_DIRS.has(ent.name)) continue;
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else {
        out.push(relative(workspace, full));
      }
    }
  };
  walk(workspace, 0);
  return out.sort();
}

export function extractAtMentionQuery(value: string): string | null {
  const m = value.match(/(?:^|\s)@([^\s]*)$/);
  return m ? m[1]! : null;
}

export function filterAtFiles(
  files: readonly string[],
  query: string,
  limit = 5,
): string[] {
  const q = query.toLowerCase();
  if (!q) return files.slice(0, limit);
  return files.filter((f) => f.toLowerCase().includes(q)).slice(0, limit);
}

export function applyAtCompletion(value: string, filePath: string): string {
  return value.replace(/@([^\s]*)$/, `@${filePath} `);
}
