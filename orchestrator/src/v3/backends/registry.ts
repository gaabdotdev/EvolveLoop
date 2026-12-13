/**
 * EvolveLoop V6.1 — Central OrchestratorBackendRegistry (ADR-003).
 *
 * Manages registration, discovery, capability inspection, health checks,
 * lifecycle disposal, and fail-closed resolution of the user-selected backend.
 *
 * NEVER silently substitutes an unavailable backend with another backend or MockProvider.
 */

import type { ExecutionRunner } from "../execution-runner/index.js";
import {
  loadUserConfig,
  type LoadUserConfigOptions,
  type UserOrchestratorConfig,
} from "../evolve-shell/user-config.js";
import type {
  BackendCapabilities,
  BackendErrorCategory,
  BackendHealthResult,
  OrchestratorBackend,
  OrchestratorBackendId,
} from "./types.js";
import {
  CursorOrchestratorBackend,
  type CursorBackendOptions,
} from "./cursor-backend.js";
import {
  AntigravityOrchestratorBackend,
  type AntigravityBackendOptions,
} from "./antigravity-backend.js";
import {
  OpenRouterOrchestratorBackend,
  type OpenRouterBackendOptions,
} from "./openrouter-backend.js";
import {
  OllamaOrchestratorBackend,
  type OllamaBackendOptions,
} from "./ollama-backend.js";

export class BackendRegistryError extends Error {
  constructor(
    readonly code: string,
    readonly category: BackendErrorCategory,
    message: string,
    readonly remediation?: string,
  ) {
    super(message);
    this.name = "BackendRegistryError";
  }
}

export interface BackendSummaryEntry {
  id: OrchestratorBackendId;
  display_name: string;
  execution_kind: OrchestratorBackend["execution_kind"];
  capabilities: BackendCapabilities;
  health?: BackendHealthResult;
}

export interface ResolvedActiveBackend {
  ok: true;
  backend: OrchestratorBackend;
  config: UserOrchestratorConfig;
  health: BackendHealthResult;
  source: "file" | "env" | "file+env";
  env_overrides: string[];
}

export interface FailedActiveBackendResolution {
  ok: false;
  code: string;
  category: BackendErrorCategory;
  message: string;
  remediation: string;
  backend_id?: OrchestratorBackendId;
  config?: UserOrchestratorConfig | null;
  health?: BackendHealthResult;
}

export type ActiveBackendResolution =
  | ResolvedActiveBackend
  | FailedActiveBackendResolution;

export class OrchestratorBackendRegistry {
  private readonly backends = new Map<string, OrchestratorBackend>();

  register(backend: OrchestratorBackend): void {
    const id = backend.id.trim().toLowerCase();
    if (!id) {
      throw new BackendRegistryError(
        "INVALID_BACKEND_ID",
        "config_error",
        "Backend id must not be empty",
      );
    }
    this.backends.set(id, backend);
  }

  unregister(id: OrchestratorBackendId): boolean {
    return this.backends.delete(id.trim().toLowerCase());
  }

  has(id: OrchestratorBackendId): boolean {
    return this.backends.has(id.trim().toLowerCase());
  }

  get(id: OrchestratorBackendId): OrchestratorBackend | undefined {
    return this.backends.get(id.trim().toLowerCase());
  }

  list(): OrchestratorBackend[] {
    return [...this.backends.values()];
  }

  listIds(): OrchestratorBackendId[] {
    return [...this.backends.keys()];
  }

  getCapabilities(id: OrchestratorBackendId): BackendCapabilities {
    const b = this.get(id);
    if (!b) {
      throw new BackendRegistryError(
        "BACKEND_NOT_REGISTERED",
        "config_error",
        `Backend '${id}' is not registered in OrchestratorBackendRegistry`,
        `Available backends: ${this.listIds().join(", ") || "(none)"}`,
      );
    }
    return b.getCapabilities();
  }

  async healthCheck(id: OrchestratorBackendId): Promise<BackendHealthResult> {
    const b = this.get(id);
    if (!b) {
      return {
        kind: "BackendHealthResult",
        backend_id: id,
        execution_kind: "cli_harness",
        ok: false,
        code: "BACKEND_NOT_REGISTERED",
        category: "config_error",
        message: `Backend '${id}' is not registered`,
        remediation: `Choose one of: ${this.listIds().join(", ") || "(none)"} via \`evolve provider select\`.`,
        checked_at: new Date().toISOString(),
        limitations: ["Backend id unknown to registry"],
      };
    }
    return b.healthCheck();
  }

  async healthCheckAll(): Promise<BackendSummaryEntry[]> {
    const entries: BackendSummaryEntry[] = [];
    for (const backend of this.list()) {
      const health = await backend.healthCheck();
      entries.push({
        id: backend.id,
        display_name: backend.display_name,
        execution_kind: backend.execution_kind,
        capabilities: backend.getCapabilities(),
        health,
      });
    }
    return entries;
  }

  /**
   * Resolve a specific backend by id. Fail-closed: refuses to select an
   * unavailable backend and NEVER silently falls back to another backend.
   */
  async resolve(
    id: OrchestratorBackendId,
    opts?: { requireAvailable?: boolean },
  ): Promise<{ backend: OrchestratorBackend; health: BackendHealthResult }> {
    const backend = this.get(id);
    if (!backend) {
      throw new BackendRegistryError(
        "BACKEND_NOT_REGISTERED",
        "config_error",
        `Backend '${id}' is not registered (refusing silent fallback)`,
        `Run \`evolve provider select\` and choose one of: ${this.listIds().join(", ")}.`,
      );
    }
    const health = await backend.healthCheck();
    if (opts?.requireAvailable !== false && !health.ok) {
      throw new BackendRegistryError(
        health.code,
        health.category === "ok" ? "unavailable" : health.category,
        `Selected backend '${id}' is unavailable (${health.code}): ${health.message}`,
        health.remediation ??
          `Fix '${id}' availability or switch backend explicitly with \`evolve provider select\`.`,
      );
    }
    return { backend, health };
  }

  async disposeAll(): Promise<void> {
    for (const backend of this.list()) {
      await backend.dispose?.();
    }
  }
}

export interface DefaultRegistryOptions {
  runner?: ExecutionRunner;
  env?: NodeJS.ProcessEnv;
  secretsPath?: string;
  home?: string;
  cursor?: CursorBackendOptions;
  antigravity?: AntigravityBackendOptions;
  openrouter?: OpenRouterBackendOptions;
  ollama?: OllamaBackendOptions;
}

/**
 * Create the standard V6.1 registry with Cursor, Antigravity, and OpenRouter.
 * Future backends (Claude Code, Codex, OpenAI, etc.) register via `registry.register(...)`
 * without modifying Core.
 */
export function createDefaultBackendRegistry(
  opts: DefaultRegistryOptions = {},
): OrchestratorBackendRegistry {
  const registry = new OrchestratorBackendRegistry();
  registry.register(
    new CursorOrchestratorBackend({
      runner: opts.runner,
      env: opts.env,
      ...opts.cursor,
    }),
  );
  registry.register(
    new AntigravityOrchestratorBackend({
      runner: opts.runner,
      env: opts.env,
      ...opts.antigravity,
    }),
  );
  registry.register(
    new OpenRouterOrchestratorBackend({
      env: opts.env,
      secretsPath: opts.secretsPath,
      home: opts.home,
      ...opts.openrouter,
    }),
  );
  registry.register(
    new OllamaOrchestratorBackend({
      env: opts.env,
      ...opts.ollama,
    }),
  );
  return registry;
}

/**
 * Resolve the active backend configured in ~/.evolveloop/config.json (or env override).
 * Strictly fail-closed:
 * - No configuration → BACKEND_NOT_CONFIGURED (never silently defaults to another backend)
 * - Unregistered backend → BACKEND_NOT_REGISTERED
 * - Backend unhealthy/unavailable → returns its categorized error + remediation
 */
export async function resolveActiveOrchestratorBackend(opts?: {
  registry?: OrchestratorBackendRegistry;
  configOptions?: LoadUserConfigOptions;
  requireAvailable?: boolean;
}): Promise<ActiveBackendResolution> {
  const registry =
    opts?.registry ??
    createDefaultBackendRegistry({
      env: opts?.configOptions?.env,
      secretsPath: opts?.configOptions?.secretsPath,
      home: opts?.configOptions?.home,
    });
  const loaded = loadUserConfig(opts?.configOptions);

  if (!loaded.effective || loaded.source === "none") {
    return {
      ok: false,
      code: "BACKEND_NOT_CONFIGURED",
      category: "config_error",
      message:
        loaded.issues.length > 0
          ? `Configuration invalid (${loaded.path}): ${loaded.issues.join("; ")}`
          : `No orchestration backend configured (${loaded.path})`,
      remediation:
        "Run `evolve` or `evolve provider select` to choose Cursor, Antigravity, or OpenRouter.",
      config: loaded.effective,
    };
  }

  const config = loaded.effective;
  const backend = registry.get(config.active_backend);
  if (!backend) {
    return {
      ok: false,
      code: "BACKEND_NOT_REGISTERED",
      category: "config_error",
      message: `Configured backend '${config.active_backend}' is not registered in EvolveLoop (refusing silent fallback)`,
      remediation: `Switch to a registered backend (${registry.listIds().join(", ")}) with \`evolve provider select\`.`,
      backend_id: config.active_backend,
      config,
    };
  }

  const health = await backend.healthCheck();
  if (opts?.requireAvailable !== false && !health.ok) {
    return {
      ok: false,
      code: health.code,
      category: health.category === "ok" ? "unavailable" : health.category,
      message: `Configured backend '${config.active_backend}' is unavailable (${health.code}): ${health.message}`,
      remediation:
        health.remediation ??
        `Resolve '${config.active_backend}' issue or switch explicitly via \`evolve provider select\`.`,
      backend_id: config.active_backend,
      config,
      health,
    };
  }

  return {
    ok: true,
    backend,
    config,
    health,
    source: loaded.source,
    env_overrides: loaded.env_overrides,
  };
}
