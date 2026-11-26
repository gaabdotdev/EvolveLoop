/**
 * V5.1 M02 — Environment discovery, capability report, scoped config types.
 */

/** Spec §M02 capability states. */
export type CapabilityState =
  | "available"
  | "missing"
  | "incompatible"
  | "degraded"
  | "unverified"
  | "blocked";

export type CapabilityCategory =
  | "runtime"
  | "vcs"
  | "language"
  | "package_manager"
  | "container"
  | "sandbox"
  | "indexing"
  | "agent_cli"
  | "model_endpoint"
  | "mcp"
  | "knowledge"
  | "workspace"
  | "secrets";

export type RequirementClass = "core" | "optional";

export interface CapabilityEntry {
  name: string;
  category: CapabilityCategory;
  state: CapabilityState;
  requirement: RequirementClass;
  version?: string;
  path?: string;
  min_requirement?: string;
  depends_on_resource: string;
  impact_if_absent: string;
  remediation: string;
  /** Why this state (non-secret). */
  reason?: string;
}

export interface EnvironmentSnapshot {
  kind: "EnvironmentSnapshot";
  schema_version: 1;
  checked_at: string;
  os: {
    platform: NodeJS.Platform;
    arch: string;
    release: string;
  };
  cwd: string;
  workspace?: string;
  data_dir?: string;
  capabilities: CapabilityEntry[];
  /** True when every `requirement: core` is available (or degraded but usable). */
  core_ok: boolean;
  core_blockers: string[];
  notes: string[];
}

/** Config scope precedence (low → high). Higher wins. */
export type ConfigScope =
  | "defaults"
  | "user"
  | "project"
  | "workspace"
  | "work"
  | "task"
  | "cli";

export const CONFIG_SCOPE_ORDER: readonly ConfigScope[] = [
  "defaults",
  "user",
  "project",
  "workspace",
  "work",
  "task",
  "cli",
] as const;

export const EVOLVE_CONFIG_SCHEMA_VERSION = 1;

/** Pointer-only secret reference — never stores the secret value. */
export type SecretRef =
  | { kind: "env"; name: string }
  | { kind: "file_pointer"; path: string; description?: string };

export interface EvolveConfigV1 {
  schema_version: number;
  knowledge?: {
    backend?: string;
    wiki_root_env?: string;
  };
  memory?: {
    enabled?: boolean;
    provider?: string;
  };
  preferences?: {
    agent_handles?: { enabled?: boolean };
  };
  limits?: {
    max_parallel_tasks?: number;
    max_agent_sessions?: number;
    request_timeout_ms?: number;
  };
  /** Secret pointers only — values live in env / external store. */
  secrets?: Record<string, SecretRef>;
  providers?: {
    ollama_base_url?: string;
    freellmapi_base_url?: string;
  };
  /** Preserved unknown keys from older/newer schemas when safe. */
  _unknown?: Record<string, unknown>;
}

export interface ConfigValueProvenance<T = unknown> {
  key: string;
  value: T;
  scope: ConfigScope;
  source_path: string | null;
  /** Human-readable origin. */
  origin: string;
}

export interface ResolvedEvolveConfig {
  schema_version: number;
  config: EvolveConfigV1;
  provenance: ConfigValueProvenance[];
  layers: Array<{
    scope: ConfigScope;
    path: string | null;
    present: boolean;
  }>;
  issues: ConfigIssueLite[];
  migrated_from?: number | "unversioned";
}

export interface ConfigIssueLite {
  severity: "error" | "warn";
  file: string;
  key: string;
  message: string;
  fix: string;
}

export interface MigrationResult {
  ok: boolean;
  from: number | "unversioned";
  to: number;
  config: EvolveConfigV1;
  preserved_unknown: string[];
  issues: ConfigIssueLite[];
}

export interface EnvironmentDoctorReport {
  kind: "EnvironmentDoctorReport";
  checked_at: string;
  snapshot: EnvironmentSnapshot;
  core: {
    ok: boolean;
    blockers: string[];
  };
  summary: {
    available: number;
    missing: number;
    incompatible: number;
    degraded: number;
    unverified: number;
    blocked: number;
  };
  /** Explicit: discovery never installs or invokes agents. */
  safety: {
    auto_install: false;
    auto_agent_invoke: false;
  };
}
