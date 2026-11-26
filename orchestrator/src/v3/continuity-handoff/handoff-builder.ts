/**
 * V5.1 M08B — Handoff Package Builder.
 * Constrói pacote estrito e imutável para transferência de contexto entre tentativas ou executores.
 * Regra: Grants não podem ser ampliados. Segredos exigem revalidação explícita.
 */

import type { HandoffPackage, ContinuityMemory } from "./types.js";
import type { CapabilityAction } from "../governance-foundation/types.js";

export interface BuildHandoffOptions {
  workId: string;
  taskId: string;
  sourceAttemptId: string;
  sourceExecutor: { kind: "native_runtime" | "external_adapter"; id: string };
  targetExecutor?: { kind: "native_runtime" | "external_adapter"; id: string };
  checkpointId: string;
  remainingPlan: string[];
  continuityMemory: ContinuityMemory;
  appliedSkills?: Array<{ name: string; version: string }>;
  requiredCapabilities?: CapabilityAction[];
  currentGrants: CapabilityAction[];
  requestedGrants?: CapabilityAction[];
  transferLimitations?: string[];
}

export class HandoffPackageBuilder {
  public static build(options: BuildHandoffOptions): HandoffPackage {
    // 1. Regra Inviolável de Governança: Não permitir ampliação de grants no handoff
    const validCurrentGrants = new Set(options.currentGrants);
    const requested = options.requestedGrants || options.currentGrants;
    
    // Intersecção estrita: o target nunca ganha mais do que o source possuía
    const inheritedGrants: CapabilityAction[] = requested.filter((g) => validCurrentGrants.has(g));

    // Segredos exigem revalidação explícita
    const requiresSecretsRevalidation =
      inheritedGrants.includes("secrets.read") ||
      (options.requiredCapabilities?.includes("secrets.read") ?? false);

    const limitations = [...(options.transferLimitations || [])];
    if (requiresSecretsRevalidation) {
      limitations.push("Secrets access requires explicit re-approval in target context");
    }

    // Se houve tentativa de escalação de grants, registra limitação explícita
    const deniedGrants = requested.filter((g) => !validCurrentGrants.has(g));
    if (deniedGrants.length > 0) {
      limitations.push(`Grant expansion blocked for actions: ${deniedGrants.join(", ")}`);
    }

    return {
      schema_version: "v5.1",
      handoff_id: `handoff-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      work_id: options.workId,
      task_id: options.taskId,
      source_attempt_id: options.sourceAttemptId,
      source_executor: options.sourceExecutor,
      target_executor: options.targetExecutor,
      checkpoint_id: options.checkpointId,
      remaining_plan: [...options.remainingPlan],
      continuity_memory: JSON.parse(JSON.stringify(options.continuityMemory)),
      applied_skills: options.appliedSkills ? [...options.appliedSkills] : [],
      required_capabilities: options.requiredCapabilities ? [...options.requiredCapabilities] : [],
      inherited_grants: inheritedGrants,
      requires_secrets_revalidation: requiresSecretsRevalidation,
      transfer_limitations: limitations,
      created_at: new Date().toISOString(),
    };
  }
}
