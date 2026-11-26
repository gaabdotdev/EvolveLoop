/**
 * V5.1 M02 — Config schema migration (no silent loss).
 */

import {
  EVOLVE_CONFIG_SCHEMA_VERSION,
  type ConfigIssueLite,
  type EvolveConfigV1,
  type MigrationResult,
} from "./types.js";
import { defaultEvolveConfig, validateEvolveConfigObject } from "./config-schema.js";

/**
 * Migrate unversioned / older Evolve config shapes to schema v1.
 * Preserves unknown keys under `_unknown`. Never overwrites source files.
 */
export function migrateEvolveConfig(
  raw: unknown,
  file: string,
): MigrationResult {
  const issues: ConfigIssueLite[] = [];
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      from: "unversioned",
      to: EVOLVE_CONFIG_SCHEMA_VERSION,
      config: defaultEvolveConfig(),
      preserved_unknown: [],
      issues: [
        {
          severity: "error",
          file,
          key: "(root)",
          message: "Cannot migrate non-object config",
          fix: "Provide a YAML/JSON object",
        },
      ],
    };
  }

  const obj = { ...(raw as Record<string, unknown>) };
  const from: number | "unversioned" =
    typeof obj.schema_version === "number"
      ? obj.schema_version
      : "unversioned";

  if (from === EVOLVE_CONFIG_SCHEMA_VERSION) {
    const v = validateEvolveConfigObject(obj, file);
    if (!v.config) {
      return {
        ok: false,
        from,
        to: EVOLVE_CONFIG_SCHEMA_VERSION,
        config: defaultEvolveConfig(),
        preserved_unknown: [],
        issues: v.issues,
      };
    }
    return {
      ok: !v.issues.some((i) => i.severity === "error"),
      from,
      to: EVOLVE_CONFIG_SCHEMA_VERSION,
      config: v.config,
      preserved_unknown: Object.keys(v.config._unknown ?? {}),
      issues: v.issues,
    };
  }

  if (typeof from === "number" && from > EVOLVE_CONFIG_SCHEMA_VERSION) {
    return {
      ok: false,
      from,
      to: EVOLVE_CONFIG_SCHEMA_VERSION,
      config: defaultEvolveConfig(),
      preserved_unknown: [],
      issues: [
        {
          severity: "error",
          file,
          key: "schema_version",
          message: `Refusing to downgrade schema ${from} → ${EVOLVE_CONFIG_SCHEMA_VERSION} silently`,
          fix: "Upgrade EvolveLoop or manually adapt the config",
        },
      ],
    };
  }

  // Unversioned / v0 → v1: map legacy shapes
  const preserved_unknown: string[] = [];
  const mapped: Record<string, unknown> = {
    schema_version: EVOLVE_CONFIG_SCHEMA_VERSION,
  };

  // Legacy profile-like keys already at top level
  if (obj.knowledge != null) mapped.knowledge = obj.knowledge;
  if (obj.memory != null) mapped.memory = obj.memory;
  if (obj.preferences != null) mapped.preferences = obj.preferences;
  if (obj.limits != null) mapped.limits = obj.limits;
  if (obj.providers != null) mapped.providers = obj.providers;

  // Legacy agent_handles at root
  if (obj.agent_handles != null && mapped.preferences == null) {
    mapped.preferences = { agent_handles: obj.agent_handles };
    issues.push({
      severity: "warn",
      file,
      key: "agent_handles",
      message: "Moved root agent_handles → preferences.agent_handles",
      fix: "Update file to nested preferences.agent_handles",
    });
  } else if (obj.agent_handles != null) {
    preserved_unknown.push("agent_handles");
  }

  // Forbid raw secret strings — surface for explicit intervention
  if (obj.secrets != null) {
    mapped.secrets = obj.secrets;
  }
  for (const leakKey of ["api_key", "token", "password", "OPENROUTER_API_KEY"]) {
    if (leakKey in obj && typeof obj[leakKey] === "string") {
      issues.push({
        severity: "error",
        file,
        key: leakKey,
        message: "Raw secret value in config — migration refuses to keep plaintext",
        fix: `Remove ${leakKey}; use secrets.<id>: { kind: "env", name: "VAR" }`,
      });
      preserved_unknown.push(leakKey);
    }
  }

  const known = new Set([
    "schema_version",
    "knowledge",
    "memory",
    "preferences",
    "limits",
    "secrets",
    "providers",
    "agent_handles",
    "api_key",
    "token",
    "password",
    "OPENROUTER_API_KEY",
    "_unknown",
  ]);
  const unknown: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!known.has(k)) {
      unknown[k] = v;
      preserved_unknown.push(k);
    }
  }
  if (Object.keys(unknown).length) {
    mapped._unknown = unknown;
    issues.push({
      severity: "warn",
      file,
      key: "_unknown",
      message: `Preserved unknown keys: ${Object.keys(unknown).join(", ")}`,
      fix: "Review and migrate or delete unknown keys explicitly",
    });
  }

  const validated = validateEvolveConfigObject(mapped, file);
  issues.push(...validated.issues);
  if (!validated.config) {
    return {
      ok: false,
      from,
      to: EVOLVE_CONFIG_SCHEMA_VERSION,
      config: defaultEvolveConfig(),
      preserved_unknown,
      issues,
    };
  }

  return {
    ok: !issues.some((i) => i.severity === "error"),
    from,
    to: EVOLVE_CONFIG_SCHEMA_VERSION,
    config: validated.config,
    preserved_unknown,
    issues,
  };
}

/** Serialize migrated config for write (caller decides path; never auto-overwrite). */
export function serializeEvolveConfig(config: EvolveConfigV1): string {
  const { _unknown, ...rest } = config;
  const out: Record<string, unknown> = { ...rest };
  if (_unknown && Object.keys(_unknown).length) {
    out._unknown = _unknown;
  }
  return `${JSON.stringify(out, null, 2)}\n`;
}
