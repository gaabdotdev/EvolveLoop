/**
 * EvolveLoop V6.2 — M01: Multi-Layer Cache (L1–L4) with Contextual Invalidation,
 * Artifact-Based Communication Store & Output Economy.
 */

import { createHash } from "node:crypto";
import type { V62AgentRole } from "./budget-inheritance.js";

export type CacheLayer = "L1_request" | "L2_context" | "L3_execution" | "L4_knowledge";

export interface CacheValiditySignature {
  diff_hash?: string;
  criteria_hash?: string;
  environment_hash?: string;
  model_version?: string;
  policy_hash?: string;
}

export interface CacheEntry<T = unknown> {
  key: string;
  layer: CacheLayer;
  value: T;
  signature_hash: string;
  created_at: string;
  hits: number;
  tokens_saved_per_hit: number;
}

export interface CacheStats {
  hits: Record<CacheLayer, number>;
  misses: Record<CacheLayer, number>;
  invalidations: number;
  estimated_tokens_saved: number;
  hit_rate: number;
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

export function computeValidityHash(sig: CacheValiditySignature): string {
  return sha256Hex(
    JSON.stringify({
      diff_hash: sig.diff_hash ?? "",
      criteria_hash: sig.criteria_hash ?? "",
      environment_hash: sig.environment_hash ?? "",
      model_version: sig.model_version ?? "",
      policy_hash: sig.policy_hash ?? "",
    }),
  );
}

export class MultiLayerCacheManager {
  private readonly store = new Map<string, CacheEntry>();
  private readonly hits: Record<CacheLayer, number> = {
    L1_request: 0,
    L2_context: 0,
    L3_execution: 0,
    L4_knowledge: 0,
  };
  private readonly misses: Record<CacheLayer, number> = {
    L1_request: 0,
    L2_context: 0,
    L3_execution: 0,
    L4_knowledge: 0,
  };
  private invalidations = 0;
  private estimatedTokensSaved = 0;

  private compositeKey(layer: CacheLayer, key: string): string {
    return `${layer}::${key}`;
  }

  set<T>(
    layer: CacheLayer,
    key: string,
    value: T,
    signature: CacheValiditySignature,
    tokensSavedPerHit = 0,
  ): void {
    const ck = this.compositeKey(layer, key);
    this.store.set(ck, {
      key,
      layer,
      value,
      signature_hash: computeValidityHash(signature),
      created_at: new Date().toISOString(),
      hits: 0,
      tokens_saved_per_hit: Math.max(0, Math.trunc(tokensSavedPerHit)),
    });
  }

  get<T>(
    layer: CacheLayer,
    key: string,
    currentSignature: CacheValiditySignature,
  ): T | undefined {
    const ck = this.compositeKey(layer, key);
    const entry = this.store.get(ck);
    if (!entry) {
      this.misses[layer] += 1;
      return undefined;
    }
    const currentHash = computeValidityHash(currentSignature);
    if (entry.signature_hash !== currentHash) {
      // Cache Invalidation Intelligence: auto-invalidate on any relevant input change
      this.store.delete(ck);
      this.invalidations += 1;
      this.misses[layer] += 1;
      return undefined;
    }
    entry.hits += 1;
    this.hits[layer] += 1;
    this.estimatedTokensSaved += entry.tokens_saved_per_hit;
    return entry.value as T;
  }

  invalidateLayer(layer: CacheLayer): number {
    let removed = 0;
    for (const [k, v] of this.store.entries()) {
      if (v.layer === layer) {
        this.store.delete(k);
        removed += 1;
      }
    }
    this.invalidations += removed;
    return removed;
  }

  stats(): CacheStats {
    const totalHits = Object.values(this.hits).reduce((a, b) => a + b, 0);
    const totalMisses = Object.values(this.misses).reduce((a, b) => a + b, 0);
    const total = totalHits + totalMisses;
    return {
      hits: { ...this.hits },
      misses: { ...this.misses },
      invalidations: this.invalidations,
      estimated_tokens_saved: this.estimatedTokensSaved,
      hit_rate: total > 0 ? Number((totalHits / total).toFixed(4)) : 0,
    };
  }
}

// ---------------------------------------------------------------------------
// Artifact-Based Communication Store
// ---------------------------------------------------------------------------

export interface ArtifactRecord {
  artifact_id: string;
  kind:
    | "execution_plan"
    | "diff"
    | "test_report"
    | "verification_record"
    | "error_summary"
    | "research_note"
    | "patch";
  producer_role: V62AgentRole;
  producer_id: string;
  summary: string;
  content: string;
  sha256: string;
  size_bytes: number;
  created_at: string;
  readonly: boolean;
}

export interface ArtifactReference {
  artifact_id: string;
  kind: ArtifactRecord["kind"];
  sha256: string;
  summary: string;
  size_bytes: number;
}

export class ArtifactStore {
  private readonly artifacts = new Map<string, ArtifactRecord>();
  private seq = 0;

  put(input: {
    kind: ArtifactRecord["kind"];
    producer_role: V62AgentRole;
    producer_id: string;
    summary: string;
    content: string;
    readonly?: boolean;
  }): ArtifactReference {
    this.seq += 1;
    const artifact_id = `art_${input.kind}_${this.seq}`;
    const sha256 = sha256Hex(input.content);
    const record: ArtifactRecord = {
      artifact_id,
      kind: input.kind,
      producer_role: input.producer_role,
      producer_id: input.producer_id,
      summary: input.summary.slice(0, 240),
      content: input.content,
      sha256,
      size_bytes: Buffer.byteLength(input.content, "utf8"),
      created_at: new Date().toISOString(),
      readonly: input.readonly ?? true,
    };
    this.artifacts.set(artifact_id, record);
    return {
      artifact_id: record.artifact_id,
      kind: record.kind,
      sha256: record.sha256,
      summary: record.summary,
      size_bytes: record.size_bytes,
    };
  }

  get(artifactId: string): ArtifactRecord | undefined {
    return this.artifacts.get(artifactId);
  }

  listReferences(): ArtifactReference[] {
    return Array.from(this.artifacts.values()).map((r) => ({
      artifact_id: r.artifact_id,
      kind: r.kind,
      sha256: r.sha256,
      summary: r.summary,
      size_bytes: r.size_bytes,
    }));
  }
}

// ---------------------------------------------------------------------------
// Output Economy
// ---------------------------------------------------------------------------

export interface OutputBudgetSpec {
  role: V62AgentRole;
  max_output_tokens: number;
  structured_json_required: boolean;
  forbid_code_truncation: boolean;
}

export const ROLE_OUTPUT_BUDGETS: Record<V62AgentRole, OutputBudgetSpec> = {
  orchestrator: {
    role: "orchestrator",
    max_output_tokens: 600,
    structured_json_required: true,
    forbid_code_truncation: true,
  },
  planner: {
    role: "planner",
    max_output_tokens: 1200,
    structured_json_required: true,
    forbid_code_truncation: true,
  },
  scheduler: {
    role: "scheduler",
    max_output_tokens: 400,
    structured_json_required: true,
    forbid_code_truncation: true,
  },
  worker: {
    role: "worker",
    max_output_tokens: 2048,
    structured_json_required: false,
    forbid_code_truncation: true,
  },
  subagent: {
    role: "subagent",
    max_output_tokens: 1024,
    structured_json_required: false,
    forbid_code_truncation: true,
  },
  verifier: {
    role: "verifier",
    max_output_tokens: 900,
    structured_json_required: true,
    forbid_code_truncation: true,
  },
  recovery: {
    role: "recovery",
    max_output_tokens: 800,
    structured_json_required: true,
    forbid_code_truncation: true,
  },
  research: {
    role: "research",
    max_output_tokens: 1000,
    structured_json_required: true,
    forbid_code_truncation: true,
  },
  memory: {
    role: "memory",
    max_output_tokens: 500,
    structured_json_required: true,
    forbid_code_truncation: true,
  },
};

export function detectOutputTruncation(
  output: string,
  finishReason?: string,
): { truncated: boolean; reason?: string } {
  if (finishReason === "length" || finishReason === "max_tokens") {
    return { truncated: true, reason: `finish_reason:${finishReason}` };
  }
  const trimmed = output.trim();
  if (trimmed.startsWith("{") && !trimmed.endsWith("}")) {
    return { truncated: true, reason: "unterminated_json_object" };
  }
  const fenceCount = (trimmed.match(/```/g) ?? []).length;
  if (fenceCount % 2 !== 0) {
    return { truncated: true, reason: "unclosed_code_fence" };
  }
  return { truncated: false };
}
