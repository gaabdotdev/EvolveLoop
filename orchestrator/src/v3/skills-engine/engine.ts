/**
 * V5.1 M04 — Skills Engine: descoberta, validação, carregamento sob demanda,
 * precondições de capability e rastreamento de uso.
 */

import { readdirSync, existsSync, statSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type {
  SkillManifest,
  SkillPackage,
  SkillDiscoveryReport,
  SkillValidationResult,
  SkillPolicy,
  SkillUsageRecord,
} from "./types.js";
import { loadSkillManifestFromDir } from "./manifest.js";

export interface SkillsEngineOptions {
  baseDir?: string;
  searchPaths?: string[];
  defaultPolicy?: SkillPolicy;
}

export class SkillsEngine {
  private baseDir: string;
  private searchPaths: string[];
  private policy: SkillPolicy;
  private usageLog: SkillUsageRecord[] = [];
  private cachedPackages: Map<string, SkillPackage> = new Map();

  constructor(options?: SkillsEngineOptions) {
    this.baseDir = options?.baseDir ? resolve(options.baseDir) : process.cwd();
    this.searchPaths = options?.searchPaths
      ? options.searchPaths.map((p) => resolve(p))
      : [join(this.baseDir, "skills")];
    this.policy = options?.defaultPolicy || { default_allow: true };
  }

  /**
   * Descobre pacotes de Skills em todas as rotas configuradas.
   * Não aborta nem quebra o Core se um diretório estiver ausente ou inválido.
   */
  async discoverSkills(customPaths?: string[]): Promise<SkillDiscoveryReport> {
    const pathsToScan = (customPaths && customPaths.length > 0 ? customPaths : this.searchPaths).map((p) =>
      resolve(p),
    );

    const report: SkillDiscoveryReport = {
      scanned_paths: pathsToScan,
      skills: [],
      errors: [],
      total_found: 0,
      valid_count: 0,
      invalid_count: 0,
      core_continues: true,
    };

    const seenIds = new Set<string>();

    for (const searchPath of pathsToScan) {
      if (!existsSync(searchPath)) {
        report.errors.push({ path: searchPath, error: "Directory does not exist" });
        continue;
      }

      let entries: string[] = [];
      try {
        entries = readdirSync(searchPath);
      } catch (err) {
        report.errors.push({
          path: searchPath,
          error: `Cannot read directory: ${err instanceof Error ? err.message : String(err)}`,
        });
        continue;
      }

      for (const entry of entries) {
        const fullPath = join(searchPath, entry);
        try {
          if (!statSync(fullPath).isDirectory()) continue;
        } catch {
          continue;
        }

        const loadResult = loadSkillManifestFromDir(fullPath);
        if (loadResult.valid && loadResult.manifest) {
          if (seenIds.has(loadResult.manifest.id)) {
            // Precedência já garantida pelo primeiro searchPath (canonical SSOT)
            continue;
          }
          seenIds.add(loadResult.manifest.id);
          report.total_found++;
          report.valid_count++;
          report.skills.push(loadResult.manifest);

          // Popula cache de pacote
          this.cachedPackages.set(loadResult.manifest.id, {
            manifest: loadResult.manifest,
            dirPath: fullPath,
            resolvedFiles: {
              references: (loadResult.manifest.references || []).slice(),
              templates: (loadResult.manifest.templates || []).slice(),
              scripts: (loadResult.manifest.scripts || []).slice(),
              evals: (loadResult.manifest.evals || []).slice(),
            },
          });
        } else {
          report.total_found++;
          report.invalid_count++;
          report.errors.push({
            path: fullPath,
            error: loadResult.errors.join("; "),
          });
        }
      }
    }

    return report;
  }

  /**
   * Obtém pacote de Skill pelo id, carregando sob demanda se necessário.
   */
  async getSkill(skillId: string): Promise<SkillPackage | null> {
    if (this.cachedPackages.has(skillId)) {
      return this.cachedPackages.get(skillId)!;
    }

    // Busca nas searchPaths
    for (const searchPath of this.searchPaths) {
      const candidateDir = join(searchPath, skillId);
      if (existsSync(candidateDir) && statSync(candidateDir).isDirectory()) {
        const res = loadSkillManifestFromDir(candidateDir);
        if (res.valid && res.manifest) {
          const pkg: SkillPackage = {
            manifest: res.manifest,
            dirPath: candidateDir,
            resolvedFiles: {
              references: (res.manifest.references || []).slice(),
              templates: (res.manifest.templates || []).slice(),
              scripts: (res.manifest.scripts || []).slice(),
              evals: (res.manifest.evals || []).slice(),
            },
          };
          this.cachedPackages.set(skillId, pkg);
          return pkg;
        }
      }
    }

    return null;
  }

  /**
   * Valida a integridade completa da Skill:
   * 1. Schema do manifest
   * 2. Existência física do entrypoint
   * 3. Existência dos arquivos de references, templates, scripts e evals
   */
  async validateSkill(skillId: string): Promise<SkillValidationResult> {
    const pkg = await this.getSkill(skillId);
    if (!pkg) {
      return {
        valid: false,
        skill_id: skillId,
        errors: [`Skill '${skillId}' not found in search paths`],
        warnings: [],
      };
    }

    const errors: string[] = [];
    const warnings: string[] = [];

    // Validar entrypoint
    const entrypointPath = join(pkg.dirPath, pkg.manifest.entrypoint);
    if (!existsSync(entrypointPath)) {
      errors.push(`Entrypoint file missing on disk: '${pkg.manifest.entrypoint}'`);
    }

    // Validar referências
    if (pkg.manifest.references) {
      for (const ref of pkg.manifest.references) {
        if (!existsSync(join(pkg.dirPath, ref))) {
          warnings.push(`Referenced file missing on disk: '${ref}'`);
        }
      }
    }

    // Validar templates
    if (pkg.manifest.templates) {
      for (const tmpl of pkg.manifest.templates) {
        if (!existsSync(join(pkg.dirPath, tmpl))) {
          warnings.push(`Template file missing on disk: '${tmpl}'`);
        }
      }
    }

    // Validar scripts
    if (pkg.manifest.scripts) {
      for (const scr of pkg.manifest.scripts) {
        if (!existsSync(join(pkg.dirPath, scr))) {
          warnings.push(`Script file missing on disk: '${scr}'`);
        }
      }
    }

    return {
      valid: errors.length === 0,
      skill_id: skillId,
      errors,
      warnings,
    };
  }

  /**
   * Carrega o conteúdo dos arquivos da Skill sob demanda.
   */
  async resolveSkillContent(skillId: string): Promise<{
    entrypoint: string;
    references: Record<string, string>;
    templates: Record<string, string>;
    scripts: Record<string, string>;
  }> {
    const pkg = await this.getSkill(skillId);
    if (!pkg) {
      throw new Error(`Skill '${skillId}' not found`);
    }

    const entrypointPath = join(pkg.dirPath, pkg.manifest.entrypoint);
    const entrypointContent = existsSync(entrypointPath)
      ? readFileSync(entrypointPath, "utf-8")
      : "";

    const readFiles = (fileList?: string[]) => {
      const result: Record<string, string> = {};
      if (!fileList) return result;
      for (const rel of fileList) {
        const full = join(pkg.dirPath, rel);
        if (existsSync(full)) {
          try {
            result[rel] = readFileSync(full, "utf-8");
          } catch {
            result[rel] = "[UNREADABLE_FILE]";
          }
        }
      }
      return result;
    };

    return {
      entrypoint: entrypointContent,
      references: readFiles(pkg.manifest.references),
      templates: readFiles(pkg.manifest.templates),
      scripts: readFiles(pkg.manifest.scripts),
    };
  }

  /**
   * Checa se os requisitos de capability da Skill estão satisfeitos pelo executor/ambiente.
   * Se faltarem capabilities, reporta como pré-condições não atendidas.
   */
  checkCapabilities(
    skillId: string,
    availableCapabilities: string[],
  ): { satisfied: boolean; missing: string[]; required: string[] } {
    const pkg = this.cachedPackages.get(skillId);
    const required = pkg?.manifest.required_capabilities || [];
    const availableSet = new Set(availableCapabilities);
    const missing = required.filter((cap) => !availableSet.has(cap));

    return {
      satisfied: missing.length === 0,
      missing,
      required,
    };
  }

  /**
   * Filtra skills de acordo com a política do projeto/workspace (skills habilitadas/desabilitadas).
   */
  async filterSkills(policy?: SkillPolicy): Promise<SkillManifest[]> {
    const activePolicy = policy || this.policy;
    const report = await this.discoverSkills();

    return report.skills.filter((s) => {
      if (activePolicy.disabled_skills?.includes(s.id)) {
        return false;
      }
      if (activePolicy.enabled_skills && activePolicy.enabled_skills.length > 0) {
        return activePolicy.enabled_skills.includes(s.id);
      }
      return activePolicy.default_allow !== false;
    });
  }

  /**
   * Registra o uso de uma Skill por um Attempt para rastreabilidade/auditoria.
   */
  async recordUsage(record: SkillUsageRecord): Promise<void> {
    this.usageLog.push({ ...record });
  }

  /**
   * Lista o histórico de uso de Skills.
   */
  async listUsage(filter?: {
    work_id?: string;
    attempt_id?: string;
    skill_id?: string;
  }): Promise<SkillUsageRecord[]> {
    return this.usageLog.filter((item) => {
      if (filter?.work_id && item.work_id !== filter.work_id) return false;
      if (filter?.attempt_id && item.attempt_id !== filter.attempt_id) return false;
      if (filter?.skill_id && item.skill_id !== filter.skill_id) return false;
      return true;
    });
  }
}
