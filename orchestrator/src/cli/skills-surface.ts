/**
 * V5.1 M04 — Superfície de CLI para gestão e inspeção de Skills portáveis.
 * Comandos:
 *   evolve skills list
 *   evolve skills inspect <id>
 *   evolve skills validate [<id>]
 *   evolve skills export <id> --host <host> [--target <dir>]
 *   evolve skills sync-cursor
 */

import { resolve, join } from "node:path";
import { existsSync } from "node:fs";
import { SkillsEngine, syncCanonicalToCursor, exportSkillToHost } from "../v3/skills-engine/index.js";

export function normalizeSkillsGroup(group: string): string {
  return group === "skill" ? "skills" : group;
}

export async function handleSkillsSurface(
  args: Record<string, string>,
  ctx: { printJson: (data: unknown) => void; argv?: string[] },
): Promise<{ handled: boolean; exitCode?: number }> {
  const group = normalizeSkillsGroup(args.group || "");
  if (group !== "skills") {
    return { handled: false };
  }

  const workspace = resolve(args.workspace ?? args.cwd ?? process.cwd());
  let canonicalDir = join(workspace, "skills");
  let cursorDir = join(workspace, ".cursor", "skills");

  if (!existsSync(canonicalDir) && existsSync(join(workspace, "..", "skills"))) {
    canonicalDir = join(workspace, "..", "skills");
    cursorDir = join(workspace, "..", ".cursor", "skills");
  }

  const engine = new SkillsEngine({
    baseDir: workspace,
    searchPaths: [canonicalDir, cursorDir],
  });

  const cmd = args.command || args._positional?.[0] || "list";

  if (cmd === "list") {
    const report = await engine.discoverSkills();
    if (args.json) {
      ctx.printJson({
        ok: true,
        total: report.total_found,
        valid: report.valid_count,
        invalid: report.invalid_count,
        skills: report.skills,
        errors: report.errors,
      });
    } else {
      console.log(`\n📦 Skills EvolveLoop (${report.valid_count} válidas de ${report.total_found}):`);
      for (const s of report.skills) {
        console.log(`  - ${s.id.padEnd(26)} [v${s.version}] role=${s.role || "exec"} (${s.description.slice(0, 60)}...)`);
      }
      if (report.errors.length > 0) {
        console.log(`\n⚠ Erros encontrados (${report.errors.length}):`);
        for (const e of report.errors) {
          console.log(`  - ${e.path}: ${e.error}`);
        }
      }
    }
    return { handled: true, exitCode: 0 };
  }

  if (cmd === "inspect") {
    const skillId = args.id || args._positional?.[1] || args._positional?.[0];
    if (!skillId || skillId === "inspect") {
      console.error("Erro: 'evolve skills inspect <id>' requer o identificador da skill.");
      return { handled: true, exitCode: 1 };
    }

    const pkg = await engine.getSkill(skillId);
    if (!pkg) {
      console.error(`Erro: Skill '${skillId}' não encontrada.`);
      return { handled: true, exitCode: 1 };
    }

    const val = await engine.validateSkill(skillId);

    if (args.json) {
      ctx.printJson({
        ok: true,
        skill: pkg.manifest,
        dir: pkg.dirPath,
        validation: val,
      });
    } else {
      console.log(`\n🔍 Skill: ${pkg.manifest.name} (${pkg.manifest.id})`);
      console.log(`  Versão:     ${pkg.manifest.version}`);
      console.log(`  Diretório:  ${pkg.dirPath}`);
      console.log(`  Role:       ${pkg.manifest.role || "exec"}`);
      console.log(`  Entrypoint: ${pkg.manifest.entrypoint}`);
      console.log(`  Triggers:   ${(pkg.manifest.triggers || []).join(", ") || "nenhum"}`);
      console.log(`  Caps req:   ${(pkg.manifest.required_capabilities || []).join(", ") || "nenhuma"}`);
      console.log(`  Risco:      ${pkg.manifest.security?.risk_level || "low"}`);
      console.log(`  Descrição:  ${pkg.manifest.description}`);
      console.log(`  Status:     ${val.valid ? "✅ VÁLIDA" : "❌ INVÁLIDA"}`);
      if (val.errors.length > 0) {
        console.log(`  Erros:      ${val.errors.join(", ")}`);
      }
      if (val.warnings.length > 0) {
        console.log(`  Avisos:     ${val.warnings.join(", ")}`);
      }
    }
    return { handled: true, exitCode: val.valid ? 0 : 1 };
  }

  if (cmd === "validate") {
    const skillId = args.id || args._positional?.[1];
    if (skillId && skillId !== "validate") {
      const val = await engine.validateSkill(skillId);
      if (args.json) {
        ctx.printJson({ ok: val.valid, validation: val });
      } else {
        console.log(`Validação de '${skillId}': ${val.valid ? "PASS" : "FAIL"}`);
        if (val.errors.length) console.log("  Erros:", val.errors);
        if (val.warnings.length) console.log("  Avisos:", val.warnings);
      }
      return { handled: true, exitCode: val.valid ? 0 : 1 };
    }

    const report = await engine.discoverSkills();
    const results = [];
    let allValid = true;
    for (const s of report.skills) {
      const v = await engine.validateSkill(s.id);
      if (!v.valid) allValid = false;
      results.push(v);
    }

    if (args.json) {
      ctx.printJson({ ok: allValid, total: results.length, results });
    } else {
      console.log(`Validação em massa: ${allValid ? "TODAS VÁLIDAS" : "FALHAS ENCONTRADAS"}`);
      for (const r of results) {
        console.log(`  ${r.skill_id.padEnd(26)}: ${r.valid ? "PASS" : "FAIL"}`);
      }
    }
    return { handled: true, exitCode: allValid ? 0 : 1 };
  }

  if (cmd === "export") {
    const skillId = args.id || args._positional?.[1];
    const host = (args.host || "cursor") as "cursor" | "claude_code" | "native" | "antigravity";
    const target = resolve(args.target || join(workspace, ".export", host));

    if (!skillId) {
      console.error("Erro: 'evolve skills export <id> --host <host>'");
      return { handled: true, exitCode: 1 };
    }

    const pkg = await engine.getSkill(skillId);
    if (!pkg) {
      console.error(`Skill '${skillId}' não encontrada.`);
      return { handled: true, exitCode: 1 };
    }

    const res = await exportSkillToHost(pkg, host, target);
    if (args.json) {
      ctx.printJson(res);
    } else {
      console.log(`Export de '${skillId}' para host '${host}': ${res.success ? "SUCESSO" : "FALHA"}`);
      console.log(`Destino: ${target}`);
      console.log(`Arquivos: ${res.files_created.length}`);
    }
    return { handled: true, exitCode: res.success ? 0 : 1 };
  }

  if (cmd === "sync-cursor") {
    const res = await syncCanonicalToCursor(canonicalDir, cursorDir);
    if (args.json) {
      ctx.printJson(res);
    } else {
      console.log(`Sincronização canonical skills/ -> .cursor/skills/:`);
      console.log(`  Sincronizadas: ${res.synced}`);
      if (res.errors.length) console.log("  Erros:", res.errors);
    }
    return { handled: true, exitCode: res.errors.length === 0 ? 0 : 1 };
  }

  return { handled: false };
}
