/**
 * V5.1 M04 — Conformance e avaliação de Skills.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadSkillManifestFromDir } from "./manifest.js";

export interface SkillConformanceResult {
  skill_id: string;
  compliant: boolean;
  issues: string[];
}

export function verifySkillConformance(skillDir: string): SkillConformanceResult {
  const issues: string[] = [];
  const dirName = skillDir.split("/").filter(Boolean).pop() || "unknown";

  const manifestRes = loadSkillManifestFromDir(skillDir);
  if (!manifestRes.valid || !manifestRes.manifest) {
    issues.push(...manifestRes.errors);
    return { skill_id: dirName, compliant: false, issues };
  }

  const m = manifestRes.manifest;

  // Checar entrypoint
  const entryPath = join(skillDir, m.entrypoint);
  if (!existsSync(entryPath)) {
    issues.push(`Missing entrypoint file '${m.entrypoint}'`);
  }

  // Checar schema version
  if (m.schema_version !== "1.0.0") {
    issues.push(`Invalid schema_version '${m.schema_version}'`);
  }

  // Checar triggers
  if (!m.triggers || m.triggers.length === 0) {
    issues.push("Skill has no defined triggers");
  }

  return {
    skill_id: m.id,
    compliant: issues.length === 0,
    issues,
  };
}

export async function runSkillEvals(
  skillDir: string,
  evaluator?: (evalCase: Record<string, unknown>) => Promise<boolean>,
): Promise<{ passed: number; failed: number; total: number }> {
  const evalsDir = join(skillDir, "evals");
  if (!existsSync(evalsDir)) {
    return { passed: 0, failed: 0, total: 0 };
  }

  let passed = 0;
  let failed = 0;
  let total = 0;

  const files = readdirSync(evalsDir).filter((f) => f.endsWith(".json"));
  for (const f of files) {
    try {
      const content = JSON.parse(readFileSync(join(evalsDir, f), "utf-8"));
      const cases = Array.isArray(content) ? content : (Array.isArray(content.cases) ? content.cases : [content]);
      for (const c of cases) {
        total++;
        if (evaluator) {
          const ok = await evaluator(c);
          if (ok) passed++;
          else failed++;
        } else {
          // Default: syntactically valid eval case counts as passed
          passed++;
        }
      }
    } catch {
      total++;
      failed++;
    }
  }

  return { passed, failed, total };
}
