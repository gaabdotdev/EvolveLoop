/**
 * V5.1 M04 — Validação e parsing de manifest canónico de Skills.
 */

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { SkillManifest } from "./types.js";

const VALID_ID_REGEX = /^[a-z0-9][a-z0-9_-]*$/i;
const VALID_RISK_LEVELS = new Set(["low", "medium", "high"]);

export function parseSkillFrontmatter(content: string): {
  name?: string;
  description?: string;
  metadata?: Record<string, unknown>;
  [key: string]: unknown;
} {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};
  const yaml = match[1];
  const result: Record<string, unknown> = {};

  const lines = yaml.split("\n");
  let currentKey = "";
  let multilineVal: string[] = [];
  let inMultiline = false;

  for (const line of lines) {
    if (inMultiline) {
      if (line.startsWith(" ") || line.startsWith("\t") || line.trim() === "") {
        multilineVal.push(line.trim());
        continue;
      } else {
        result[currentKey] = multilineVal.join(" ").trim();
        inMultiline = false;
        multilineVal = [];
      }
    }

    const colon = line.indexOf(":");
    if (colon > 0 && !line.startsWith(" ") && !line.startsWith("\t")) {
      currentKey = line.slice(0, colon).trim();
      const val = line.slice(colon + 1).trim();
      if (val === ">" || val === "|" || val === "") {
        inMultiline = true;
        multilineVal = [];
      } else {
        result[currentKey] = val.replace(/^["\x27]|["\x27]$/g, "");
      }
    }
  }

  if (inMultiline && currentKey) {
    result[currentKey] = multilineVal.join(" ").trim();
  }

  return result;
}

export function validateSkillManifest(raw: unknown): {
  valid: boolean;
  errors: string[];
  warnings: string[];
  manifest?: SkillManifest;
} {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, errors: ["Manifest must be a non-null JSON/YAML object"], warnings };
  }

  const obj = raw as Record<string, unknown>;

  if (obj.schema_version !== "1.0.0") {
    errors.push(`Invalid schema_version: expected '1.0.0', got '${String(obj.schema_version)}'`);
  }

  if (typeof obj.id !== "string" || !obj.id.trim()) {
    errors.push("Missing or empty required field: 'id'");
  } else if (!VALID_ID_REGEX.test(obj.id.trim())) {
    errors.push(`Invalid 'id' format: '${obj.id}'. Must match /^[a-z0-9][a-z0-9_-]*$/i`);
  }

  if (typeof obj.name !== "string" || !obj.name.trim()) {
    errors.push("Missing or empty required field: 'name'");
  }

  if (typeof obj.version !== "string" || !obj.version.trim()) {
    errors.push("Missing or empty required field: 'version'");
  }

  if (typeof obj.entrypoint !== "string" || !obj.entrypoint.trim()) {
    errors.push("Missing or empty required field: 'entrypoint'");
  }

  if (typeof obj.description !== "string" || !obj.description.trim()) {
    warnings.push("Field 'description' is empty or missing");
  }

  if (obj.security && typeof obj.security === "object" && !Array.isArray(obj.security)) {
    const sec = obj.security as Record<string, unknown>;
    if (sec.risk_level && typeof sec.risk_level === "string") {
      if (!VALID_RISK_LEVELS.has(sec.risk_level.toLowerCase())) {
        errors.push(`Invalid security.risk_level: '${sec.risk_level}'. Must be 'low', 'medium', or 'high'`);
      }
    }
  }

  if (obj.required_capabilities && !Array.isArray(obj.required_capabilities)) {
    errors.push("Field 'required_capabilities' must be an array of strings");
  }

  if (errors.length > 0) {
    return { valid: false, errors, warnings };
  }

  const manifest: SkillManifest = {
    schema_version: "1.0.0",
    id: String(obj.id).trim(),
    name: String(obj.name).trim(),
    version: String(obj.version).trim(),
    description: typeof obj.description === "string" ? obj.description.trim() : "",
    entrypoint: String(obj.entrypoint).trim(),
    triggers: Array.isArray(obj.triggers) ? obj.triggers.map(String) : undefined,
    categories: Array.isArray(obj.categories) ? obj.categories.map(String) : undefined,
    role: typeof obj.role === "string" ? obj.role.trim() : undefined,
    required_capabilities: Array.isArray(obj.required_capabilities)
      ? obj.required_capabilities.map(String)
      : undefined,
    tools_allowlist: Array.isArray(obj.tools_allowlist)
      ? obj.tools_allowlist.map(String)
      : undefined,
    dependencies: Array.isArray(obj.dependencies) ? obj.dependencies.map(String) : undefined,
    inputs: Array.isArray(obj.inputs)
      ? (obj.inputs as Array<{ name: string; description?: string; required?: boolean }>)
      : undefined,
    outputs: Array.isArray(obj.outputs)
      ? (obj.outputs as Array<{ name: string; path?: string; description?: string }>)
      : undefined,
    references: Array.isArray(obj.references) ? obj.references.map(String) : undefined,
    templates: Array.isArray(obj.templates) ? obj.templates.map(String) : undefined,
    scripts: Array.isArray(obj.scripts) ? obj.scripts.map(String) : undefined,
    evals: Array.isArray(obj.evals) ? obj.evals.map(String) : undefined,
    compatibility:
      obj.compatibility && typeof obj.compatibility === "object" && !Array.isArray(obj.compatibility)
        ? (obj.compatibility as SkillManifest["compatibility"])
        : { cursor: true, claude_code: true, native: true, antigravity: true },
    security:
      obj.security && typeof obj.security === "object" && !Array.isArray(obj.security)
        ? (obj.security as SkillManifest["security"])
        : { risk_level: "low", requires_approval: false },
    metadata:
      obj.metadata && typeof obj.metadata === "object" && !Array.isArray(obj.metadata)
        ? (obj.metadata as Record<string, unknown>)
        : undefined,
  };

  return { valid: true, errors: [], warnings, manifest };
}

export function loadSkillManifestFromDir(skillDir: string): {
  valid: boolean;
  errors: string[];
  warnings: string[];
  manifest?: SkillManifest;
} {
  const jsonPath = join(skillDir, "skill.json");
  if (existsSync(jsonPath)) {
    try {
      const raw = JSON.parse(readFileSync(jsonPath, "utf-8"));
      return validateSkillManifest(raw);
    } catch (err) {
      return {
        valid: false,
        errors: [`Failed to parse JSON in '${jsonPath}': ${err instanceof Error ? err.message : String(err)}`],
        warnings: [],
      };
    }
  }

  // Fallback to SKILL.md frontmatter
  const skillMdPath = join(skillDir, "SKILL.md");
  if (existsSync(skillMdPath)) {
    try {
      const content = readFileSync(skillMdPath, "utf-8");
      const fm = parseSkillFrontmatter(content);
      const dirName = skillDir.split("/").filter(Boolean).pop() || "unknown";
      const inferredRaw = {
        schema_version: "1.0.0",
        id: dirName,
        name: fm.name || dirName,
        version: "1.0.0",
        description: fm.description || `Skill ${dirName}`,
        entrypoint: "SKILL.md",
        triggers: [`/${dirName}`],
        compatibility: { cursor: true, claude_code: true, native: true, antigravity: true },
        security: { risk_level: "low", requires_approval: false },
      };
      return validateSkillManifest(inferredRaw);
    } catch (err) {
      return {
        valid: false,
        errors: [`Failed to read frontmatter in '${skillMdPath}': ${err instanceof Error ? err.message : String(err)}`],
        warnings: [],
      };
    }
  }

  return {
    valid: false,
    errors: [`Neither 'skill.json' nor 'SKILL.md' found in directory '${skillDir}'`],
    warnings: [],
  };
}
