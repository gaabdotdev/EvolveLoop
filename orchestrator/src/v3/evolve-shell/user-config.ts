/**
 * EvolveLoop V6.1 — Universal Orchestration Backend user configuration.
 *
 * Canonical config path: ~/.evolveloop/config.json (override: EVOLVELOOP_USER_CONFIG_PATH)
 * Canonical secrets path: ~/.config/evolveloop/secrets.env (chmod 0600; values NEVER stored in config.json)
 *
 * Supports explicit migration of legacy configs (including moving plaintext api_key to secrets.env),
 * environment variable overrides, and fail-closed secret hygiene.
 */

import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { evolveloopSecretsPath } from "./provider-readiness.js";

export const USER_CONFIG_SCHEMA_VERSION = 2 as const;

export type KnownBackendId = "cursor" | "antigravity" | "openrouter" | "ollama";
export type OrchestratorBackendId = KnownBackendId | (string & {});
export type BackendExecutionKind = "cli_harness" | "api_runtime";

export interface CredentialReference {
  kind: "env" | "secrets_env";
  env_var: string;
  secrets_path?: string;
}

export interface UserOrchestratorConfig {
  schema_version: typeof USER_CONFIG_SCHEMA_VERSION;
  active_backend: OrchestratorBackendId;
  execution_kind: BackendExecutionKind;
  model?: string;
  backend_params?: Record<string, string | number | boolean>;
  credential_ref?: CredentialReference;
  updated_at: string;
}

export interface LoadUserConfigOptions {
  configPath?: string;
  secretsPath?: string;
  home?: string;
  env?: NodeJS.ProcessEnv;
  /** Persist migrated v1/legacy config back to disk (default: true). */
  autoMigrate?: boolean;
}

export interface LoadedUserConfigResult {
  exists: boolean;
  path: string;
  /** Stored config on disk (or null if absent/invalid). */
  stored: UserOrchestratorConfig | null;
  /** Effective config after env overrides (or null if neither disk nor env selects a backend). */
  effective: UserOrchestratorConfig | null;
  source: "none" | "file" | "env" | "file+env";
  env_overrides: string[];
  migrated_from?: string;
  warnings: string[];
  issues: string[];
}

const FORBIDDEN_SECRET_KEYS = new Set([
  "api_key",
  "apikey",
  "openrouter_api_key",
  "secret",
  "token",
  "password",
  "bearer",
  "authorization",
]);

export function defaultUserConfigPath(
  home = homedir(),
  env: NodeJS.ProcessEnv = process.env,
): string {
  const override = env.EVOLVELOOP_USER_CONFIG_PATH?.trim();
  if (override) return resolve(override);
  return join(home, ".evolveloop", "config.json");
}

export function inferExecutionKind(backendId: string): BackendExecutionKind {
  const normalized = backendId.trim().toLowerCase();
  if (
    normalized === "openrouter" ||
    normalized === "openai" ||
    normalized === "anthropic" ||
    normalized === "ollama" ||
    normalized === "freellmapi"
  ) {
    return "api_runtime";
  }
  return "cli_harness";
}

export function defaultCredentialEnvVarForBackend(backendId: string): string | undefined {
  const normalized = backendId.trim().toLowerCase();
  if (normalized === "openrouter") return "OPENROUTER_API_KEY";
  if (normalized === "openai") return "OPENAI_API_KEY";
  if (normalized === "anthropic") return "ANTHROPIC_API_KEY";
  if (normalized === "freellmapi") return "FREELLMAPI_API_KEY";
  return undefined;
}

/**
 * Write a single secret key=value pair to ~/.config/evolveloop/secrets.env with mode 0600.
 * Never returns or logs the secret value.
 */
export function writeSecretVarSecure(
  envVar: string,
  value: string,
  secretsPath = evolveloopSecretsPath(),
): { path: string; env_var: string } {
  const name = envVar.trim();
  const trimmed = value.trim();
  if (!/^[A-Z][A-Z0-9_]*$/.test(name)) {
    throw new Error(`Invalid secret env var name: '${envVar}'`);
  }
  if (!trimmed) {
    throw new Error(`Refusing to persist empty secret for '${name}'`);
  }
  if (/[\r\n]/.test(trimmed)) {
    throw new Error(`Secret value for '${name}' must not contain newlines`);
  }

  const target = resolve(secretsPath);
  mkdirSync(dirname(target), { recursive: true });
  const existing = existsSync(target) ? readFileSync(target, "utf-8") : "";
  const matchRe = new RegExp(`^(?:export\\s+)?${name}\\s*=`);
  const lines = existing
    .split("\n")
    .filter((l) => l.trim().length > 0 && !matchRe.test(l.trim()));

  if (!lines[0]?.startsWith("#")) {
    lines.unshift("# EvolveLoop secrets — DO NOT COMMIT; mode 0600");
  }
  lines.push(`${name}=${trimmed}`);

  const tmp = `${target}.${process.pid}.tmp`;
  writeFileSync(tmp, lines.join("\n") + "\n", { encoding: "utf-8", mode: 0o600 });
  try {
    chmodSync(tmp, 0o600);
  } catch {
    /* best-effort on non-POSIX */
  }
  renameSync(tmp, target);
  try {
    chmodSync(target, 0o600);
  } catch {
    /* best-effort on non-POSIX */
  }

  return { path: target, env_var: name };
}

/**
 * Read a secret from ~/.config/evolveloop/secrets.env (without echoing it).
 */
export function readSecretVarFromFile(
  envVar: string,
  secretsPath = evolveloopSecretsPath(),
): string | undefined {
  const target = resolve(secretsPath);
  if (!existsSync(target)) return undefined;
  try {
    const raw = readFileSync(target, "utf-8");
    const re = new RegExp(`^(?:export\\s+)?${envVar}\\s*=\\s*(.+)$`, "m");
    const m = raw.match(re);
    const val = m?.[1]?.trim().replace(/^["']|["']$/g, "");
    return val || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Resolve secret with precedence: process env (including optional aliases) > secrets.env.
 */
export function resolveSecretVar(
  envVars: string[],
  opts?: { env?: NodeJS.ProcessEnv; secretsPath?: string; home?: string },
): { value?: string; source: "env" | "secrets_env" | "missing"; env_var?: string } {
  const env = opts?.env ?? process.env;
  for (const name of envVars) {
    const v = env[name]?.trim();
    if (v) return { value: v, source: "env", env_var: name };
  }
  const sPath = opts?.secretsPath ?? evolveloopSecretsPath(opts?.home);
  for (const name of envVars) {
    const v = readSecretVarFromFile(name, sPath);
    if (v) return { value: v, source: "secrets_env", env_var: name };
  }
  return { source: "missing" };
}

function assertNoPlaintextSecrets(obj: unknown, pathPrefix = ""): void {
  if (!obj || typeof obj !== "object") return;
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const lower = k.toLowerCase();
    if (FORBIDDEN_SECRET_KEYS.has(lower)) {
      throw new Error(
        `SECURITY_VIOLATION: refusing to persist plaintext secret field '${pathPrefix}${k}' in config.json; store in secrets.env and reference via credential_ref`,
      );
    }
    if (v && typeof v === "object") {
      assertNoPlaintextSecrets(v, `${pathPrefix}${k}.`);
    }
  }
}

function sanitizeBackendParams(
  raw: unknown,
): Record<string, string | number | boolean> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (FORBIDDEN_SECRET_KEYS.has(k.toLowerCase())) continue;
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      out[k] = v;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Save universal orchestrator config atomically to ~/.evolveloop/config.json (0600).
 * Rejects any attempt to embed plaintext API keys or secrets.
 */
export function saveUserConfig(
  input: Omit<UserOrchestratorConfig, "schema_version" | "updated_at"> & {
    schema_version?: number;
    updated_at?: string;
  },
  opts?: { configPath?: string; home?: string; env?: NodeJS.ProcessEnv },
): { path: string; config: UserOrchestratorConfig } {
  assertNoPlaintextSecrets(input);
  const backend = input.active_backend?.trim().toLowerCase();
  if (!backend) {
    throw new Error("INVALID_CONFIG: active_backend is required");
  }

  const config: UserOrchestratorConfig = {
    schema_version: USER_CONFIG_SCHEMA_VERSION,
    active_backend: backend,
    execution_kind: input.execution_kind ?? inferExecutionKind(backend),
    ...(input.model?.trim() ? { model: input.model.trim() } : {}),
    ...(input.backend_params && Object.keys(input.backend_params).length > 0
      ? { backend_params: sanitizeBackendParams(input.backend_params) }
      : {}),
    ...(input.credential_ref ? { credential_ref: input.credential_ref } : {}),
    updated_at: input.updated_at ?? new Date().toISOString(),
  };

  const target = resolve(
    opts?.configPath ?? defaultUserConfigPath(opts?.home, opts?.env),
  );
  mkdirSync(dirname(target), { recursive: true });

  const tmp = `${target}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(config, null, 2) + "\n", {
    encoding: "utf-8",
    mode: 0o600,
  });
  try {
    chmodSync(tmp, 0o600);
  } catch {
    /* best-effort */
  }
  renameSync(tmp, target);
  try {
    chmodSync(target, 0o600);
  } catch {
    /* best-effort */
  }

  return { path: target, config };
}

function migrateLegacyConfigObject(
  raw: Record<string, unknown>,
  secretsPath: string,
): {
  config: UserOrchestratorConfig | null;
  migrated_from?: string;
  warnings: string[];
  issues: string[];
} {
  const warnings: string[] = [];
  const issues: string[] = [];

  const schemaVer =
    typeof raw.schema_version === "number" ? raw.schema_version : undefined;

  const backendRaw =
    (typeof raw.active_backend === "string" && raw.active_backend) ||
    (typeof raw.backend === "string" && raw.backend) ||
    (typeof raw.provider === "string" && raw.provider) ||
    (typeof raw.active_provider === "string" && raw.active_provider) ||
    "";

  const active_backend = backendRaw.trim().toLowerCase();
  if (!active_backend) {
    issues.push("config.json is incomplete: missing 'active_backend' (or legacy 'provider'/'backend')");
    return { config: null, warnings, issues };
  }

  const execution_kind: BackendExecutionKind =
    raw.execution_kind === "api_runtime" || raw.execution_kind === "cli_harness"
      ? raw.execution_kind
      : inferExecutionKind(active_backend);

  const modelRaw =
    (typeof raw.model === "string" && raw.model) ||
    (typeof raw.default_model === "string" && raw.default_model) ||
    (typeof raw.selected_model === "string" && raw.selected_model) ||
    undefined;

  let credential_ref: CredentialReference | undefined;
  if (
    raw.credential_ref &&
    typeof raw.credential_ref === "object" &&
    !Array.isArray(raw.credential_ref)
  ) {
    const cr = raw.credential_ref as Record<string, unknown>;
    if (
      (cr.kind === "env" || cr.kind === "secrets_env") &&
      typeof cr.env_var === "string" &&
      cr.env_var.trim()
    ) {
      credential_ref = {
        kind: cr.kind,
        env_var: cr.env_var.trim(),
        ...(typeof cr.secrets_path === "string" && cr.secrets_path.trim()
          ? { secrets_path: cr.secrets_path.trim() }
          : {}),
      };
    }
  }

  // Migrate any legacy plaintext API key securely into secrets.env (0600)
  const legacyKey =
    (typeof raw.api_key === "string" && raw.api_key.trim()) ||
    (typeof raw.apiKey === "string" && raw.apiKey.trim()) ||
    (typeof raw.openrouter_api_key === "string" && raw.openrouter_api_key.trim()) ||
    undefined;

  let migrated = schemaVer !== USER_CONFIG_SCHEMA_VERSION;
  let migrated_from =
    schemaVer !== USER_CONFIG_SCHEMA_VERSION
      ? schemaVer != null
        ? `schema_v${schemaVer}`
        : "legacy_unversioned"
      : undefined;

  if (legacyKey) {
    const envVar =
      defaultCredentialEnvVarForBackend(active_backend) ??
      `${active_backend.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_API_KEY`;
    const saved = writeSecretVarSecure(envVar, legacyKey, secretsPath);
    credential_ref = {
      kind: "secrets_env",
      env_var: saved.env_var,
      secrets_path: saved.path,
    };
    migrated = true;
    migrated_from = migrated_from ?? "legacy_plaintext_api_key";
    warnings.push(
      `Migrated legacy plaintext credential to ${saved.path} (0600) as ${saved.env_var} and removed api_key from config.json`,
    );
  }

  const backend_params = sanitizeBackendParams(raw.backend_params ?? raw.params);

  const config: UserOrchestratorConfig = {
    schema_version: USER_CONFIG_SCHEMA_VERSION,
    active_backend,
    execution_kind,
    ...(modelRaw?.trim() ? { model: modelRaw.trim() } : {}),
    ...(backend_params ? { backend_params } : {}),
    ...(credential_ref ? { credential_ref } : {}),
    updated_at:
      typeof raw.updated_at === "string" && raw.updated_at.trim()
        ? raw.updated_at
        : new Date().toISOString(),
  };

  if (migrated && !migrated_from) {
    migrated_from = "legacy";
  }

  return { config, migrated_from: migrated ? migrated_from : undefined, warnings, issues };
}

/**
 * Load ~/.evolveloop/config.json with automatic legacy migration and env overrides.
 * Precedence: EVOLVELOOP_BACKEND / EVOLVELOOP_ORCHESTRATOR_BACKEND > config.json.
 */
export function loadUserConfig(opts?: LoadUserConfigOptions): LoadedUserConfigResult {
  const env = opts?.env ?? process.env;
  const configPath = resolve(
    opts?.configPath ?? defaultUserConfigPath(opts?.home, env),
  );
  const secretsPath = resolve(
    opts?.secretsPath ?? evolveloopSecretsPath(opts?.home),
  );
  const autoMigrate = opts?.autoMigrate !== false;

  const warnings: string[] = [];
  const issues: string[] = [];
  let exists = existsSync(configPath);
  let stored: UserOrchestratorConfig | null = null;
  let migrated_from: string | undefined;

  if (exists) {
    try {
      const text = readFileSync(configPath, "utf-8");
      const parsed = JSON.parse(text) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        issues.push(`Invalid JSON root in ${configPath} (expected object)`);
      } else {
        const res = migrateLegacyConfigObject(
          parsed as Record<string, unknown>,
          secretsPath,
        );
        stored = res.config;
        migrated_from = res.migrated_from;
        warnings.push(...res.warnings);
        issues.push(...res.issues);
        if (stored && migrated_from && autoMigrate) {
          saveUserConfig(stored, { configPath });
        }
      }
    } catch (err) {
      issues.push(
        `Failed to parse ${configPath}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // Apply explicit env overrides without mutating disk config
  const env_overrides: string[] = [];
  const envBackend = (
    env.EVOLVELOOP_ORCHESTRATOR_BACKEND ||
    env.EVOLVELOOP_BACKEND ||
    ""
  )
    .trim()
    .toLowerCase();

  const envModel = (env.EVOLVELOOP_MODEL || "").trim();

  let effective: UserOrchestratorConfig | null = stored ? { ...stored } : null;

  if (envBackend) {
    env_overrides.push(
      env.EVOLVELOOP_ORCHESTRATOR_BACKEND
        ? "EVOLVELOOP_ORCHESTRATOR_BACKEND"
        : "EVOLVELOOP_BACKEND",
    );
    const kind = inferExecutionKind(envBackend);
    const defaultEnvVar = defaultCredentialEnvVarForBackend(envBackend);
    effective = {
      schema_version: USER_CONFIG_SCHEMA_VERSION,
      active_backend: envBackend,
      execution_kind: kind,
      ...(effective && effective.active_backend === envBackend && effective.model
        ? { model: effective.model }
        : {}),
      ...(effective && effective.active_backend === envBackend && effective.backend_params
        ? { backend_params: effective.backend_params }
        : {}),
      ...(defaultEnvVar
        ? {
            credential_ref:
              effective?.active_backend === envBackend && effective.credential_ref
                ? effective.credential_ref
                : { kind: "env", env_var: defaultEnvVar },
          }
        : {}),
      updated_at: effective?.updated_at ?? new Date().toISOString(),
    };
  }

  if (effective) {
    if (envModel) {
      effective = { ...effective, model: envModel };
      env_overrides.push("EVOLVELOOP_MODEL");
    } else if (
      effective.active_backend === "openrouter" &&
      env.EVOLVELOOP_OPENROUTER_MODEL?.trim()
    ) {
      effective = {
        ...effective,
        model: env.EVOLVELOOP_OPENROUTER_MODEL.trim(),
      };
      env_overrides.push("EVOLVELOOP_OPENROUTER_MODEL");
    }
  }

  const source: LoadedUserConfigResult["source"] =
    stored && env_overrides.length > 0
      ? "file+env"
      : stored
        ? "file"
        : effective
          ? "env"
          : "none";

  return {
    exists,
    path: configPath,
    stored,
    effective,
    source,
    env_overrides,
    migrated_from,
    warnings,
    issues,
  };
}

/** Update only the model of an existing user config on disk. */
export function updateUserConfigModel(
  model: string,
  opts?: { configPath?: string; secretsPath?: string; home?: string; env?: NodeJS.ProcessEnv },
): { path: string; config: UserOrchestratorConfig } {
  const loaded = loadUserConfig(opts);
  if (!loaded.stored) {
    throw new Error(
      `NO_USER_CONFIG: cannot set model before selecting a backend (missing ${loaded.path}). Run 'evolve provider select' first.`,
    );
  }
  const trimmed = model.trim();
  if (!trimmed) {
    throw new Error("INVALID_MODEL: model id must not be empty");
  }
  return saveUserConfig(
    {
      ...loaded.stored,
      model: trimmed,
      updated_at: new Date().toISOString(),
    },
    opts,
  );
}

/** Safe display view of config — guaranteed free of secret values. */
export function sanitizeConfigForDisplay(
  config: UserOrchestratorConfig | null,
  opts?: { env?: NodeJS.ProcessEnv; secretsPath?: string; home?: string },
): Record<string, unknown> {
  if (!config) {
    return {
      configured: false,
      active_backend: null,
      execution_kind: null,
      model: null,
      credential_status: "none",
    };
  }
  let credential_status: "not_required" | "present" | "missing" = "not_required";
  let credential_source: string | undefined;
  const envVar =
    config.credential_ref?.env_var ??
    defaultCredentialEnvVarForBackend(config.active_backend);
  if (envVar) {
    const vars =
      envVar === "OPENROUTER_API_KEY"
        ? ["EVOLVELOOP_OPENROUTER_API_KEY", "OPENROUTER_API_KEY"]
        : [envVar];
    const resolved = resolveSecretVar(vars, {
      env: opts?.env,
      secretsPath: config.credential_ref?.secrets_path ?? opts?.secretsPath,
      home: opts?.home,
    });
    credential_status = resolved.value ? "present" : "missing";
    credential_source = resolved.source;
  }

  return {
    configured: true,
    schema_version: config.schema_version,
    active_backend: config.active_backend,
    execution_kind: config.execution_kind,
    model: config.model ?? null,
    backend_params: config.backend_params ?? {},
    credential_ref: config.credential_ref
      ? {
          kind: config.credential_ref.kind,
          env_var: config.credential_ref.env_var,
          secrets_path: config.credential_ref.secrets_path,
        }
      : null,
    credential_status,
    ...(credential_source ? { credential_source } : {}),
    updated_at: config.updated_at,
  };
}
