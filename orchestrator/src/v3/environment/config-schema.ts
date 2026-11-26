/**
 * V5.1 M02 — Versioned Evolve config schema + validation (read/write).
 */

import {
  EVOLVE_CONFIG_SCHEMA_VERSION,
  type ConfigIssueLite,
  type EvolveConfigV1,
  type SecretRef,
} from "./types.js";
import { validateSecretRef } from "./secrets.js";

const KNOWN_TOP_KEYS = new Set([
  "schema_version",
  "knowledge",
  "memory",
  "preferences",
  "limits",
  "secrets",
  "providers",
  "_unknown",
]);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v != null && typeof v === "object" && !Array.isArray(v);
}

function numField(
  v: unknown,
  key: string,
  file: string,
  issues: ConfigIssueLite[],
  min?: number,
): number | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v)) {
    issues.push({
      severity: "error",
      file,
      key,
      message: `Expected finite number, got ${typeof v}`,
      fix: `Set ${key} to a number`,
    });
    return undefined;
  }
  if (min != null && v < min) {
    issues.push({
      severity: "error",
      file,
      key,
      message: `Value ${v} < minimum ${min}`,
      fix: `Set ${key} >= ${min}`,
    });
    return undefined;
  }
  return v;
}

function boolField(
  v: unknown,
  key: string,
  file: string,
  issues: ConfigIssueLite[],
): boolean | undefined {
  if (v === undefined) return undefined;
  if (typeof v === "boolean") return v;
  if (typeof v === "string") {
    const s = v.trim().toLowerCase();
    if (["true", "1", "on", "yes"].includes(s)) return true;
    if (["false", "0", "off", "no"].includes(s)) return false;
  }
  issues.push({
    severity: "error",
    file,
    key,
    message: `Expected boolean, got ${typeof v}`,
    fix: `Use true/false for ${key}`,
  });
  return undefined;
}

/**
 * Validate and normalize a raw config object to EvolveConfigV1.
 * Does not write or overwrite files. Unknown keys preserved under `_unknown`.
 */
export function validateEvolveConfigObject(
  raw: unknown,
  file: string,
): { config?: EvolveConfigV1; issues: ConfigIssueLite[] } {
  const issues: ConfigIssueLite[] = [];
  if (!isPlainObject(raw)) {
    return {
      issues: [
        {
          severity: "error",
          file,
          key: "(root)",
          message: "Config must be a YAML/JSON object",
          fix: "Use a mapping of keys at the document root",
        },
      ],
    };
  }

  const schemaRaw = raw.schema_version;
  let schema_version = EVOLVE_CONFIG_SCHEMA_VERSION;
  if (schemaRaw === undefined) {
    issues.push({
      severity: "warn",
      file,
      key: "schema_version",
      message: "Missing schema_version — treating as unversioned (migrate on load)",
      fix: `Add schema_version: ${EVOLVE_CONFIG_SCHEMA_VERSION}`,
    });
  } else if (typeof schemaRaw !== "number" || !Number.isInteger(schemaRaw)) {
    issues.push({
      severity: "error",
      file,
      key: "schema_version",
      message: "schema_version must be an integer",
      fix: `Set schema_version: ${EVOLVE_CONFIG_SCHEMA_VERSION}`,
    });
    return { issues };
  } else if (schemaRaw > EVOLVE_CONFIG_SCHEMA_VERSION) {
    issues.push({
      severity: "error",
      file,
      key: "schema_version",
      message: `Config schema ${schemaRaw} newer than supported ${EVOLVE_CONFIG_SCHEMA_VERSION}`,
      fix: "Upgrade EvolveLoop or lower schema_version after review",
    });
    return { issues };
  } else {
    schema_version = schemaRaw;
  }

  const config: EvolveConfigV1 = { schema_version };

  if (raw.knowledge !== undefined) {
    if (!isPlainObject(raw.knowledge)) {
      issues.push({
        severity: "error",
        file,
        key: "knowledge",
        message: "knowledge must be an object",
        fix: "Use knowledge: { backend, wiki_root_env }",
      });
    } else {
      const k = raw.knowledge;
      config.knowledge = {};
      if (k.backend !== undefined) {
        if (typeof k.backend !== "string") {
          issues.push({
            severity: "error",
            file,
            key: "knowledge.backend",
            message: "backend must be string",
            fix: 'Example: backend: "wiki"',
          });
        } else {
          config.knowledge.backend = k.backend;
        }
      }
      if (k.wiki_root_env !== undefined) {
        if (typeof k.wiki_root_env !== "string") {
          issues.push({
            severity: "error",
            file,
            key: "knowledge.wiki_root_env",
            message: "wiki_root_env must be env var name string",
            fix: 'Example: wiki_root_env: "WIKI_ROOT"',
          });
        } else {
          config.knowledge.wiki_root_env = k.wiki_root_env;
        }
      }
    }
  }

  if (raw.memory !== undefined) {
    if (!isPlainObject(raw.memory)) {
      issues.push({
        severity: "error",
        file,
        key: "memory",
        message: "memory must be an object",
        fix: "Use memory: { enabled, provider }",
      });
    } else {
      config.memory = {};
      const en = boolField(raw.memory.enabled, "memory.enabled", file, issues);
      if (en !== undefined) config.memory.enabled = en;
      if (raw.memory.provider !== undefined) {
        if (typeof raw.memory.provider !== "string") {
          issues.push({
            severity: "error",
            file,
            key: "memory.provider",
            message: "provider must be string",
            fix: 'Example: provider: "wiki-mem"',
          });
        } else {
          config.memory.provider = raw.memory.provider;
        }
      }
    }
  }

  if (raw.preferences !== undefined) {
    if (!isPlainObject(raw.preferences)) {
      issues.push({
        severity: "error",
        file,
        key: "preferences",
        message: "preferences must be an object",
        fix: "Use preferences.agent_handles.enabled",
      });
    } else {
      config.preferences = {};
      const ah = raw.preferences.agent_handles;
      if (ah !== undefined) {
        if (!isPlainObject(ah)) {
          issues.push({
            severity: "error",
            file,
            key: "preferences.agent_handles",
            message: "agent_handles must be object",
            fix: "Use agent_handles: { enabled: true|false }",
          });
        } else {
          const en = boolField(ah.enabled, "preferences.agent_handles.enabled", file, issues);
          if (en !== undefined) {
            config.preferences.agent_handles = { enabled: en };
          }
        }
      }
    }
  }

  if (raw.limits !== undefined) {
    if (!isPlainObject(raw.limits)) {
      issues.push({
        severity: "error",
        file,
        key: "limits",
        message: "limits must be an object",
        fix: "Use numeric limit fields",
      });
    } else {
      config.limits = {};
      const a = numField(raw.limits.max_parallel_tasks, "limits.max_parallel_tasks", file, issues, 1);
      const b = numField(raw.limits.max_agent_sessions, "limits.max_agent_sessions", file, issues, 0);
      const c = numField(raw.limits.request_timeout_ms, "limits.request_timeout_ms", file, issues, 1000);
      if (a !== undefined) config.limits.max_parallel_tasks = a;
      if (b !== undefined) config.limits.max_agent_sessions = b;
      if (c !== undefined) config.limits.request_timeout_ms = c;
    }
  }

  if (raw.secrets !== undefined) {
    if (!isPlainObject(raw.secrets)) {
      issues.push({
        severity: "error",
        file,
        key: "secrets",
        message: "secrets must be a map of SecretRef pointers",
        fix: 'Use secrets.openrouter: { kind: "env", name: "OPENROUTER_API_KEY" }',
      });
    } else {
      const secrets: Record<string, SecretRef> = {};
      for (const [k, v] of Object.entries(raw.secrets)) {
        const r = validateSecretRef(k, v, file);
        if (r.error) {
          issues.push({
            severity: "error",
            file,
            key: `secrets.${k}`,
            message: r.error,
            fix: 'Use { kind: "env", name: "VAR" } — never paste token values',
          });
        } else if (r.ref) {
          secrets[k] = r.ref;
        }
      }
      config.secrets = secrets;
    }
  }

  if (raw.providers !== undefined) {
    if (!isPlainObject(raw.providers)) {
      issues.push({
        severity: "error",
        file,
        key: "providers",
        message: "providers must be an object",
        fix: "Use URL strings only (no API keys)",
      });
    } else {
      config.providers = {};
      for (const key of ["ollama_base_url", "freellmapi_base_url"] as const) {
        const v = raw.providers[key];
        if (v === undefined) continue;
        if (typeof v !== "string") {
          issues.push({
            severity: "error",
            file,
            key: `providers.${key}`,
            message: "must be string URL",
            fix: `Set providers.${key} to a URL`,
          });
        } else {
          config.providers[key] = v;
        }
      }
    }
  }

  const unknown: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!KNOWN_TOP_KEYS.has(k)) {
      unknown[k] = v;
      issues.push({
        severity: "warn",
        file,
        key: k,
        message: `Unknown top-level key preserved under _unknown.${k}`,
        fix: "Remove if obsolete, or migrate explicitly",
      });
    }
  }
  if (isPlainObject(raw._unknown)) {
    Object.assign(unknown, raw._unknown);
  }
  if (Object.keys(unknown).length) {
    config._unknown = unknown;
  }

  const hasError = issues.some((i) => i.severity === "error");
  return hasError ? { issues } : { config, issues };
}

export function defaultEvolveConfig(): EvolveConfigV1 {
  return {
    schema_version: EVOLVE_CONFIG_SCHEMA_VERSION,
    knowledge: { backend: "wiki", wiki_root_env: "WIKI_ROOT" },
    memory: { enabled: false, provider: "wiki-mem" },
    preferences: { agent_handles: { enabled: false } },
    limits: {
      max_parallel_tasks: 4,
      max_agent_sessions: 2,
      request_timeout_ms: 300_000,
    },
    secrets: {},
    providers: {},
  };
}
