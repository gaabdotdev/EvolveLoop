/**
 * V5.1 M03 — Provider/Executor discovery registry.
 * Discovery ≠ consent ≠ readiness. Failures do not crash Core.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  builtinNoPauseAdapterManifest,
  builtinStubManifest,
  validateProviderManifest,
} from "./manifest.js";
import type {
  CapabilityId,
  ExecutorHealthReport,
  ExecutorRejection,
  ExecutorSelectionDecision,
  ExecutorSelectionRequest,
  ProviderManifest,
} from "./types.js";

export interface DiscoveryError {
  source: string;
  code: string;
  message: string;
}

export interface DiscoveryReport {
  kind: "DiscoveryReport";
  registered: number;
  rejected: DiscoveryError[];
  /** True when Core continues despite discovery failures. */
  core_continues: true;
}

export class ProviderRegistry {
  private readonly byId = new Map<string, ProviderManifest>();
  private readonly errors: DiscoveryError[] = [];

  /** Register a pre-validated or raw manifest. Invalid → recorded, not thrown. */
  register(raw: unknown, source = "inline"): boolean {
    const v = validateProviderManifest(raw);
    if (!v.ok) {
      this.errors.push({
        source,
        code: v.code,
        message: v.errors.join("; "),
      });
      return false;
    }
    if (this.byId.has(v.manifest.executor_id)) {
      this.errors.push({
        source,
        code: "duplicate_executor_id",
        message: `executor_id already registered: ${v.manifest.executor_id}`,
      });
      return false;
    }
    this.byId.set(v.manifest.executor_id, v.manifest);
    return true;
  }

  /** Load JSON manifests from a directory; missing dir is a soft error. */
  loadDirectory(dir: string): DiscoveryReport {
    if (!existsSync(dir)) {
      this.errors.push({
        source: dir,
        code: "discovery_dir_missing",
        message: "manifest directory absent — Core continues",
      });
      return this.report();
    }
    let files: string[] = [];
    try {
      files = readdirSync(dir).filter((f) => f.endsWith(".json"));
    } catch (e) {
      this.errors.push({
        source: dir,
        code: "discovery_dir_unreadable",
        message: e instanceof Error ? e.message : String(e),
      });
      return this.report();
    }
    for (const f of files) {
      const path = join(dir, f);
      try {
        const raw = JSON.parse(readFileSync(path, "utf-8")) as unknown;
        this.register(raw, path);
      } catch (e) {
        this.errors.push({
          source: path,
          code: "manifest_parse_error",
          message: e instanceof Error ? e.message : String(e),
        });
      }
    }
    return this.report();
  }

  report(): DiscoveryReport {
    return {
      kind: "DiscoveryReport",
      registered: this.byId.size,
      rejected: [...this.errors],
      core_continues: true,
    };
  }

  clearErrors(): void {
    this.errors.length = 0;
  }

  get(executorId: string): ProviderManifest | undefined {
    return this.byId.get(executorId);
  }

  list(): ProviderManifest[] {
    return [...this.byId.values()].sort((a, b) =>
      a.executor_id.localeCompare(b.executor_id),
    );
  }

  /** Readiness probe: env presence only — no secrets logged. */
  healthCheck(
    executorId: string,
    env: NodeJS.ProcessEnv = process.env,
  ): ExecutorHealthReport {
    const m = this.byId.get(executorId);
    const at = new Date().toISOString();
    if (!m) {
      return {
        kind: "ExecutorHealthReport",
        executor_id: executorId,
        available: false,
        ready: false,
        health: "unknown",
        missing_env: [],
        message: "executor not registered",
        checked_at: at,
      };
    }
    const missing = m.env_requirements.filter((k) => !env[k] || env[k] === "");
    const ready = missing.length === 0;
    return {
      kind: "ExecutorHealthReport",
      executor_id: executorId,
      available: true,
      ready,
      health: ready ? "ready" : "blocked",
      missing_env: missing,
      message: ready ? "ready" : `missing env: ${missing.join(",")}`,
      checked_at: at,
    };
  }

  /**
   * Select an executor by capabilities + policy + continuity.
   * Never silently switches mid-Work when bound_executor_id is set.
   */
  selectExecutor(req: ExecutorSelectionRequest): ExecutorSelectionDecision {
    const rejections: ExecutorRejection[] = [];

    if (req.bound_executor_id) {
      const bound = this.byId.get(req.bound_executor_id);
      if (!bound) {
        return {
          kind: "ExecutorSelectionDecision",
          selected_executor_id: null,
          reason: "bound_executor_missing",
          rejections: [
            {
              executor_id: req.bound_executor_id,
              reason: "continuity bind refers to unknown executor",
              code: "bound_missing",
            },
          ],
          required_capabilities: req.required_capabilities,
          continuity_bound: true,
          inspectable: true,
        };
      }
      const gap = missingCapabilities(bound, req.required_capabilities);
      if (gap.length > 0) {
        return {
          kind: "ExecutorSelectionDecision",
          selected_executor_id: null,
          reason: "bound_executor_lacks_capabilities",
          rejections: [
            {
              executor_id: bound.executor_id,
              reason: `missing: ${gap.join(",")}`,
              code: "capability_gap",
            },
          ],
          required_capabilities: req.required_capabilities,
          continuity_bound: true,
          inspectable: true,
        };
      }
      if (req.consent_ok === false) {
        return {
          kind: "ExecutorSelectionDecision",
          selected_executor_id: null,
          reason: "consent_required",
          rejections: [
            {
              executor_id: bound.executor_id,
              reason: "consent not granted",
              code: "consent",
            },
          ],
          required_capabilities: req.required_capabilities,
          continuity_bound: true,
          inspectable: true,
        };
      }
      if (
        req.policy_authorized_executor_ids &&
        !req.policy_authorized_executor_ids.includes(bound.executor_id)
      ) {
        return {
          kind: "ExecutorSelectionDecision",
          selected_executor_id: null,
          reason: "policy_denied_bound_executor",
          rejections: [
            {
              executor_id: bound.executor_id,
              reason: "not in policy_authorized_executor_ids",
              code: "policy",
            },
          ],
          required_capabilities: req.required_capabilities,
          continuity_bound: true,
          inspectable: true,
        };
      }
      return {
        kind: "ExecutorSelectionDecision",
        selected_executor_id: bound.executor_id,
        reason: "continuity_bound_executor",
        rejections: [],
        required_capabilities: req.required_capabilities,
        continuity_bound: true,
        inspectable: true,
      };
    }

    if (req.budget_ok === false) {
      return {
        kind: "ExecutorSelectionDecision",
        selected_executor_id: null,
        reason: "budget_exhausted",
        rejections: [],
        required_capabilities: req.required_capabilities,
        continuity_bound: false,
        inspectable: true,
      };
    }

    if (req.consent_ok === false) {
      return {
        kind: "ExecutorSelectionDecision",
        selected_executor_id: null,
        reason: "consent_required",
        rejections: [],
        required_capabilities: req.required_capabilities,
        continuity_bound: false,
        inspectable: true,
      };
    }

    const candidates = this.list().filter((m) => {
      const gap = missingCapabilities(m, req.required_capabilities);
      if (gap.length > 0) {
        rejections.push({
          executor_id: m.executor_id,
          reason: `missing capabilities: ${gap.join(",")}`,
          code: "capability_gap",
        });
        return false;
      }
      if (
        req.policy_authorized_executor_ids &&
        !req.policy_authorized_executor_ids.includes(m.executor_id)
      ) {
        rejections.push({
          executor_id: m.executor_id,
          reason: "not authorized by policy",
          code: "policy",
        });
        return false;
      }
      const health = this.healthCheck(m.executor_id);
      if (!health.ready) {
        rejections.push({
          executor_id: m.executor_id,
          reason: health.message,
          code: "not_ready",
        });
        return false;
      }
      return true;
    });

    // Deterministic: prefer builtin, then lexicographic executor_id.
    candidates.sort((a, b) => {
      const rank = (k: string) => (k === "builtin" || k === "native" ? 0 : 1);
      const byKind = rank(a.provider_kind) - rank(b.provider_kind);
      if (byKind !== 0) return byKind;
      return a.executor_id.localeCompare(b.executor_id);
    });

    const selected = candidates[0] ?? null;
    return {
      kind: "ExecutorSelectionDecision",
      selected_executor_id: selected?.executor_id ?? null,
      reason: selected
        ? "capable_authorized_ready"
        : "no_capable_authorized_executor",
      rejections,
      required_capabilities: req.required_capabilities,
      continuity_bound: false,
      inspectable: true,
    };
  }
}

function missingCapabilities(
  m: ProviderManifest,
  required: readonly CapabilityId[],
): CapabilityId[] {
  const have = new Set(m.capabilities);
  return required.filter((c) => !have.has(c));
}

/** Default registry with builtin stub + no-pause fixture (tests / offline). */
export function createDefaultProviderRegistry(): ProviderRegistry {
  const reg = new ProviderRegistry();
  reg.register(builtinStubManifest(), "builtin:stub");
  reg.register(builtinNoPauseAdapterManifest(), "builtin:nopause");
  return reg;
}
