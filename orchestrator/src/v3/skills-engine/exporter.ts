/**
 * V5.1 M04 — Exportadores de compatibilidade de host.
 * Permite projetar pacotes de Skills canónicos para formatos específicos de hosts
 * (Cursor, Claude Code, etc.) mantendo `skills/` como a SSOT canónica.
 */

import { existsSync, mkdirSync, writeFileSync, copyFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { SkillPackage, SkillExportResult } from "./types.js";

export async function exportSkillToHost(
  skillPkg: SkillPackage,
  host: "cursor" | "claude_code" | "native" | "antigravity",
  targetBaseDir: string,
): Promise<SkillExportResult> {
  const result: SkillExportResult = {
    host,
    skill_id: skillPkg.manifest.id,
    target_dir: targetBaseDir,
    files_created: [],
    success: false,
  };

  try {
    const outDir = join(targetBaseDir, skillPkg.manifest.id);
    if (!existsSync(outDir)) {
      mkdirSync(outDir, { recursive: true });
    }

    // Copiar entrypoint
    const srcEntrypoint = join(skillPkg.dirPath, skillPkg.manifest.entrypoint);
    const destEntrypoint = join(outDir, skillPkg.manifest.entrypoint);
    if (existsSync(srcEntrypoint)) {
      copyFileSync(srcEntrypoint, destEntrypoint);
      result.files_created.push(destEntrypoint);
    }

    // Exportar provider.yaml compatível com Cursor se host for cursor
    if (host === "cursor") {
      const providerYaml = [
        `apiVersion: capability-orchestrator.io/v2`,
        `kind: Provider`,
        `metadata:`,
        `  name: ${skillPkg.manifest.id}`,
        `  version: "${skillPkg.manifest.version}"`,
        `  description: "${skillPkg.manifest.description.replace(/"/g, '\\"')}"`,
        `spec:`,
        `  plugin:`,
        `    type: cursor-skill`,
        `    entrypoint: ".cursor/skills/${skillPkg.manifest.id}/${skillPkg.manifest.entrypoint}"`,
      ].join("\n");
      const providerPath = join(outDir, "provider.yaml");
      writeFileSync(providerPath, providerYaml + "\n", "utf-8");
      result.files_created.push(providerPath);
    }

    // Copiar subpastas (references, templates, scripts, evals)
    const copyRecursive = (src: string, dest: string) => {
      if (!existsSync(src)) return;
      if (!existsSync(dest)) mkdirSync(dest, { recursive: true });
      for (const entry of readdirSync(src)) {
        const srcPath = join(src, entry);
        const destPath = join(dest, entry);
        if (statSync(srcPath).isDirectory()) {
          copyRecursive(srcPath, destPath);
        } else {
          copyFileSync(srcPath, destPath);
          result.files_created.push(destPath);
        }
      }
    };

    copyRecursive(join(skillPkg.dirPath, "references"), join(outDir, "references"));
    copyRecursive(join(skillPkg.dirPath, "templates"), join(outDir, "templates"));
    copyRecursive(join(skillPkg.dirPath, "scripts"), join(outDir, "scripts"));
    copyRecursive(join(skillPkg.dirPath, "evals"), join(outDir, "evals"));

    result.success = true;
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
  }

  return result;
}

export async function syncCanonicalToCursor(
  canonicalSkillsDir: string,
  cursorSkillsDir: string,
): Promise<{ synced: number; skipped: number; errors: string[] }> {
  const result = { synced: 0, skipped: 0, errors: [] as string[] };
  if (!existsSync(canonicalSkillsDir)) {
    result.errors.push(`Canonical skills directory '${canonicalSkillsDir}' does not exist`);
    return result;
  }

  if (!existsSync(cursorSkillsDir)) {
    mkdirSync(cursorSkillsDir, { recursive: true });
  }

  const entries = readdirSync(canonicalSkillsDir);
  for (const entry of entries) {
    const srcDir = join(canonicalSkillsDir, entry);
    if (!statSync(srcDir).isDirectory()) continue;

    try {
      const destDir = join(cursorSkillsDir, entry);
      if (!existsSync(destDir)) {
        mkdirSync(destDir, { recursive: true });
      }

      // Sincronizar recursivamente sem deletar outros arquivos
      const syncDir = (src: string, dest: string) => {
        if (!existsSync(src)) return;
        if (!existsSync(dest)) mkdirSync(dest, { recursive: true });
        for (const item of readdirSync(src)) {
          const s = join(src, item);
          const d = join(dest, item);
          if (statSync(s).isDirectory()) {
            syncDir(s, d);
          } else {
            copyFileSync(s, d);
          }
        }
      };

      syncDir(srcDir, destDir);
      result.synced++;
    } catch (err) {
      result.errors.push(`Failed to sync '${entry}': ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return result;
}
