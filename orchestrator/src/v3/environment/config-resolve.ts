/**
 * V5.1 M02 — Scoped config resolution with deterministic precedence + provenance.
 *
 * Precedence (low → high): defaults < user < project < workspace < work < task < cli
 * An override never elevates permissions — Policy Engine (M09A) remains authoritative.
 */

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  CONFIG_SCOPE_ORDER,
  EVOLVE_CONFIG_SCHEMA_VERSION,
  type ConfigScope,
  type ConfigValueProvenance,
  type EvolveConfigV1,
  type ResolvedEvolveConfig,
} from "./types.js";
import { defaultEvolveConfig } from "./config-schema.js";
import { migrateEvolveConfig } from "./config-migrate.js";
import { redactConfigForReport } from "./secrets.js";

export interface ResolveConfigOptions {
  workspace?: string;
  workId?: string;
  taskId?: string;
  /** Explicit CLI / env overlay (highest). */
  cliOverrides?: Partial<EvolveConfigV1>;
  /** Injectable paths for tests. */
  paths?: Partial<ConfigLayerPaths>;
  /** Skip reading filesystem (unit tests). */
  layers?: Partial<Record<ConfigScope, unknown>>;
}

export interface ConfigLayerPaths {
  user: string;
  project: string;
  workspace: string;
  work: string | null;
  task: string | null;
}

export function defaultConfigPaths(opts: {
  workspace: string;
  workId?: string;
  taskId?: string;
}): ConfigLayerPaths {
  const ws = resolve(opts.workspace);
  const home = process.env.EVOLVELOOP_USER_HOME ?? homedir();
  const agentsRoot =
    process.env.AGENTS_ROOT ??
    process.env.EVOLVELOOP_ROOT ??
    process.env.MEGABRAIN_ROOT ??
    "";
  const project =
    process.env.EVOLVELOOP_PROJECT_CONFIG ??
    (agentsRoot
      ? join(agentsRoot, "profiles", "default.yaml")
      : join(ws, "profiles", "default.yaml"));
  return {
    user:
      process.env.EVOLVELOOP_USER_CONFIG ??
      join(home, ".evolveloop", "config.yaml"),
    project,
    workspace: join(ws, ".evolveloop", "config.yaml"),
    work: opts.workId
      ? join(ws, ".evolveloop", "work", opts.workId, "config.yaml")
      : null,
    task:
      opts.workId && opts.taskId
        ? join(ws, ".evolveloop", "work", opts.workId, "tasks", opts.taskId, "config.yaml")
        : null,
  };
}

function readLayer(path: string | null): { raw: unknown; present: boolean; path: string | null } {
  if (!path || !existsSync(path)) {
    return { raw: null, present: false, path };
  }
  try {
    const text = readFileSync(path, "utf-8");
    if (path.endsWith(".json")) {
      return { raw: JSON.parse(text), present: true, path };
    }
    return { raw: parseYaml(text), present: true, path };
  } catch {
    return { raw: null, present: true, path };
  }
}

function deepMergeConfig(
  base: EvolveConfigV1,
  overlay: Partial<EvolveConfigV1> | EvolveConfigV1,
): EvolveConfigV1 {
  return {
    schema_version: overlay.schema_version ?? base.schema_version,
    knowledge: { ...base.knowledge, ...overlay.knowledge },
    memory: { ...base.memory, ...overlay.memory },
    preferences: {
      ...base.preferences,
      ...overlay.preferences,
      agent_handles: {
        ...base.preferences?.agent_handles,
        ...overlay.preferences?.agent_handles,
      },
    },
    limits: { ...base.limits, ...overlay.limits },
    secrets: { ...base.secrets, ...overlay.secrets },
    providers: { ...base.providers, ...overlay.providers },
    _unknown: { ...base._unknown, ...overlay._unknown },
  };
}

type FlatKey =
  | "knowledge.backend"
  | "knowledge.wiki_root_env"
  | "memory.enabled"
  | "memory.provider"
  | "preferences.agent_handles.enabled"
  | "limits.max_parallel_tasks"
  | "limits.max_agent_sessions"
  | "limits.request_timeout_ms";

function readFlat(cfg: EvolveConfigV1, key: FlatKey): unknown {
  switch (key) {
    case "knowledge.backend":
      return cfg.knowledge?.backend;
    case "knowledge.wiki_root_env":
      return cfg.knowledge?.wiki_root_env;
    case "memory.enabled":
      return cfg.memory?.enabled;
    case "memory.provider":
      return cfg.memory?.provider;
    case "preferences.agent_handles.enabled":
      return cfg.preferences?.agent_handles?.enabled;
    case "limits.max_parallel_tasks":
      return cfg.limits?.max_parallel_tasks;
    case "limits.max_agent_sessions":
      return cfg.limits?.max_agent_sessions;
    case "limits.request_timeout_ms":
      return cfg.limits?.request_timeout_ms;
  }
}

const TRACKED_KEYS: FlatKey[] = [
  "knowledge.backend",
  "knowledge.wiki_root_env",
  "memory.enabled",
  "memory.provider",
  "preferences.agent_handles.enabled",
  "limits.max_parallel_tasks",
  "limits.max_agent_sessions",
  "limits.request_timeout_ms",
];

/**
 * Resolve effective config with provenance for each tracked key.
 */
export function resolveEvolveConfig(opts: ResolveConfigOptions = {}): ResolvedEvolveConfig {
  const workspace = resolve(opts.workspace ?? process.cwd());
  const paths = { ...defaultConfigPaths({ workspace, workId: opts.workId, taskId: opts.taskId }), ...opts.paths };

  const layersMeta: ResolvedEvolveConfig["layers"] = [];
  let merged = defaultEvolveConfig();
  const provenanceAcc: Partial<Record<FlatKey, ConfigValueProvenance>> = {};

  const apply = (
    scope: ConfigScope,
    path: string | null,
    raw: unknown,
    present: boolean,
  ) => {
    layersMeta.push({ scope, path, present });
    if (!present || raw == null) return;

    if (scope === "defaults") {
      for (const key of TRACKED_KEYS) {
        provenanceAcc[key] = {
          key,
          value: readFlat(merged, key),
          scope: "defaults",
          source_path: null,
          origin: "built-in defaults",
        };
      }
      return;
    }

    const migrated = migrateEvolveConfig(raw, path ?? `(${scope})`);
    if (!migrated.ok && migrated.issues.some((i) => i.severity === "error")) {
      // Keep previous merge; surface issues
      return { issues: migrated.issues };
    }
    const before = { ...merged };
    merged = deepMergeConfig(merged, migrated.config);
    for (const key of TRACKED_KEYS) {
      const prev = readFlat(before, key);
      const next = readFlat(merged, key);
      if (JSON.stringify(prev) !== JSON.stringify(next)) {
        provenanceAcc[key] = {
          key,
          value: next,
          scope,
          source_path: path,
          origin: `${scope}${path ? ` @ ${path}` : ""}`,
        };
      }
    }
    return { issues: migrated.issues };
  };

  const allIssues: ResolvedEvolveConfig["issues"] = [];

  // defaults
  apply("defaults", null, merged, true);

  // Injected layers (tests) or filesystem
  const scopeLoaders: Array<{ scope: ConfigScope; path: string | null }> = [
    { scope: "user", path: paths.user },
    { scope: "project", path: paths.project },
    { scope: "workspace", path: paths.workspace },
    { scope: "work", path: paths.work },
    { scope: "task", path: paths.task },
  ];

  for (const { scope, path } of scopeLoaders) {
    if (opts.layers && scope in opts.layers) {
      const r = apply(scope, path, opts.layers[scope], opts.layers[scope] != null);
      if (r && "issues" in r && r.issues) allIssues.push(...r.issues);
      continue;
    }
    const layer = readLayer(path);
    const r = apply(scope, layer.path, layer.raw, layer.present);
    if (r && "issues" in r && r.issues) allIssues.push(...r.issues);
    // If file present but unreadable / invalid after migrate
    if (layer.present && layer.raw == null) {
      allIssues.push({
        severity: "error",
        file: path ?? "(unknown)",
        key: "(parse)",
        message: "Config file present but could not be parsed",
        fix: "Fix YAML/JSON syntax — no silent overwrite",
      });
    }
  }

  // CLI overrides (highest) — never elevates permissions (documented)
  layersMeta.push({
    scope: "cli",
    path: null,
    present: opts.cliOverrides != null,
  });
  if (opts.cliOverrides) {
    const before = { ...merged };
    merged = deepMergeConfig(merged, {
      ...opts.cliOverrides,
      schema_version: EVOLVE_CONFIG_SCHEMA_VERSION,
    });
    for (const key of TRACKED_KEYS) {
      const prev = readFlat(before, key);
      const next = readFlat(merged, key);
      if (JSON.stringify(prev) !== JSON.stringify(next)) {
        provenanceAcc[key] = {
          key,
          value: next,
          scope: "cli",
          source_path: null,
          origin: "CLI / explicit override (does not elevate Policy Engine permissions)",
        };
      }
    }
  }

  // Env pointers that affect knowledge (provenance)
  const wikiEnv = process.env.WIKI_ROOT ?? process.env.RAG_REPO_ROOT;
  if (wikiEnv && merged.knowledge) {
    // Does not change config value; documented in provenance for wiki_root_env
    const k = provenanceAcc["knowledge.wiki_root_env"];
    if (k) {
      k.origin += `; env WIKI_ROOT/RAG_REPO_ROOT is set (path not stored in config)`;
    }
  }

  const provenance = TRACKED_KEYS.map(
    (key) =>
      provenanceAcc[key] ?? {
        key,
        value: readFlat(merged, key),
        scope: "defaults" as ConfigScope,
        source_path: null,
        origin: "built-in defaults",
      },
  );

  return {
    schema_version: merged.schema_version,
    config: merged,
    provenance,
    layers: layersMeta,
    issues: allIssues,
  };
}

/** Find provenance for a single key (user-facing inspect). */
export function explainConfigValue(
  resolved: ResolvedEvolveConfig,
  key: string,
): ConfigValueProvenance | undefined {
  return resolved.provenance.find((p) => p.key === key);
}

/** Safe report object (secrets redacted). */
export function configInspectReport(resolved: ResolvedEvolveConfig): unknown {
  return redactConfigForReport({
    kind: "ConfigInspectReport",
    schema_version: resolved.schema_version,
    config: resolved.config,
    provenance: resolved.provenance,
    layers: resolved.layers,
    issues: resolved.issues,
    scope_order: CONFIG_SCOPE_ORDER,
    note: "CLI/env overrides never elevate Policy Engine permissions (M09A).",
  });
}
