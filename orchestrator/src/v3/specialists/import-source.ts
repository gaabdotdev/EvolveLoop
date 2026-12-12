import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";

export interface ImportReport {
  copied: number;
  unchanged: number;
  source_files: number;
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else out.push(path);
  }
  return out;
}

function sha(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

/**
 * Copy LICENSE, divisions, runbooks, and division profiles.
 * Does not run upstream install or convert scripts.
 * Existing destination files with the same hash are left untouched.
 */
export function importAgencySource(source: string, dest: string): ImportReport {
  const divisions = Object.keys(
    (JSON.parse(readFileSync(join(source, "divisions.json"), "utf-8")) as {
      divisions: Record<string, unknown>;
    }).divisions,
  );
  mkdirSync(dest, { recursive: true });
  const wanted = [
    join(source, "LICENSE"),
    join(source, "divisions.json"),
    join(source, "strategy", "runbooks.json"),
  ];
  for (const division of divisions) {
    const dir = join(source, division);
    if (!existsSync(dir)) continue;
    for (const file of walk(dir)) {
      if (file.endsWith(".md")) wanted.push(file);
    }
  }
  let copied = 0;
  let unchanged = 0;
  for (const file of wanted) {
    const rel = relative(source, file);
    const target = join(dest, rel);
    mkdirSync(dirname(target), { recursive: true });
    if (existsSync(target) && sha(target) === sha(file)) {
      unchanged += 1;
      continue;
    }
    copyFileSync(file, target);
    copied += 1;
  }
  return { copied, unchanged, source_files: wanted.length };
}
