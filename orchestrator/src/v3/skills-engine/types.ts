/**
 * V5.1 M04 — Skills Engine portável e independente de host.
 * Tipos canónicos do modelo de Skills, manifests e ciclo de vida.
 */

export interface SkillManifest {
  schema_version: "1.0.0";
  id: string;
  name: string;
  version: string;
  description: string;
  entrypoint: string;
  triggers?: string[];
  categories?: string[];
  role?: string;
  required_capabilities?: string[];
  tools_allowlist?: string[];
  dependencies?: string[];
  inputs?: Array<{ name: string; description?: string; required?: boolean }>;
  outputs?: Array<{ name: string; path?: string; description?: string }>;
  references?: string[];
  templates?: string[];
  scripts?: string[];
  evals?: string[];
  compatibility?: {
    cursor?: boolean;
    claude_code?: boolean;
    native?: boolean;
    antigravity?: boolean;
    [key: string]: boolean | undefined;
  };
  security?: {
    risk_level?: "low" | "medium" | "high";
    requires_approval?: boolean;
    disallowed_actions?: string[];
  };
  metadata?: Record<string, unknown>;
}

export interface SkillPackage {
  manifest: SkillManifest;
  dirPath: string;
  entrypointContent?: string;
  resolvedFiles: {
    references: string[];
    templates: string[];
    scripts: string[];
    evals: string[];
  };
}

export interface SkillDiscoveryReport {
  scanned_paths: string[];
  skills: SkillManifest[];
  errors: Array<{ path: string; error: string }>;
  total_found: number;
  valid_count: number;
  invalid_count: number;
  core_continues: boolean;
}

export interface SkillValidationResult {
  valid: boolean;
  skill_id: string;
  errors: string[];
  warnings: string[];
}

export interface SkillPolicy {
  enabled_skills?: string[];
  disabled_skills?: string[];
  default_allow?: boolean;
}

export interface SkillUsageRecord {
  usage_id: string;
  work_id: string;
  task_id?: string;
  attempt_id?: string;
  skill_id: string;
  timestamp: string;
  granted_capabilities?: string[];
}

export interface SkillExportResult {
  host: string;
  skill_id: string;
  target_dir: string;
  files_created: string[];
  success: boolean;
  error?: string;
}
