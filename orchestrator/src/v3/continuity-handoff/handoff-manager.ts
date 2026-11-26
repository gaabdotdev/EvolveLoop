/**
 * V5.1 M08B — Executor Handoff Manager.
 * Orquestra transições seguras entre executores (ex: native_runtime <-> external_adapter).
 * Impede trocas silenciosas de runtime e valida consentimento antes da transferência.
 */

import type { HandoffPackage, HandoffTransitionResult, ContinuityMemory } from "./types.js";
import { HandoffPackageBuilder } from "./handoff-builder.js";
import type { ExternalAdapterRegistry } from "../external-adapters/registry.js";
import type { CapabilityAction } from "../governance-foundation/types.js";

export interface HandoffRequest {
  workId: string;
  taskId: string;
  sourceAttemptId: string;
  sourceExecutor: { kind: "native_runtime" | "external_adapter"; id: string };
  targetExecutor: { kind: "native_runtime" | "external_adapter"; id: string };
  checkpointId: string;
  remainingPlan: string[];
  continuityMemory: ContinuityMemory;
  currentGrants: CapabilityAction[];
  workspaceRoot: string;
  appliedSkills?: Array<{ name: string; version: string }>;
  requiredCapabilities?: CapabilityAction[];
  transferLimitations?: string[];
}

export class ExecutorHandoffManager {
  private handoffs = new Map<string, HandoffPackage>();

  constructor(private adapterRegistry?: ExternalAdapterRegistry) {}

  public transitionExecutor(req: HandoffRequest): HandoffTransitionResult {
    // 1. Proibida troca para o mesmo executor sem nova tentativa registrada
    if (
      req.sourceExecutor.kind === req.targetExecutor.kind &&
      req.sourceExecutor.id === req.targetExecutor.id
    ) {
      return {
        success: false,
        denial_reason: "Target executor must be distinct from source or require explicit successor attempt",
      };
    }

    // 2. Se o destino for um adaptador externo, validar consentimento e prontidão
    if (req.targetExecutor.kind === "external_adapter") {
      if (!this.adapterRegistry) {
        return {
          success: false,
          denial_reason: "Adapter registry not configured to validate external target executor",
        };
      }

      const canInvoke = this.adapterRegistry.canInvoke(req.targetExecutor.id, req.workspaceRoot);
      if (!canInvoke.allowed) {
        return {
          success: false,
          denial_reason: `Target external adapter cannot be used: ${canInvoke.reason}`,
        };
      }
    }

    // 3. Montar pacote de handoff governado (sem escalação de privilégios)
    const pkg = HandoffPackageBuilder.build({
      workId: req.workId,
      taskId: req.taskId,
      sourceAttemptId: req.sourceAttemptId,
      sourceExecutor: req.sourceExecutor,
      targetExecutor: req.targetExecutor,
      checkpointId: req.checkpointId,
      remainingPlan: req.remainingPlan,
      continuityMemory: req.continuityMemory,
      appliedSkills: req.appliedSkills,
      requiredCapabilities: req.requiredCapabilities,
      currentGrants: req.currentGrants,
      transferLimitations: req.transferLimitations,
    });

    const newAttemptId = `att-handoff-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    this.handoffs.set(pkg.handoff_id, pkg);

    return {
      success: true,
      handoff_package: pkg,
      new_attempt_id: newAttemptId,
    };
  }

  public getHandoff(handoffId: string): HandoffPackage | undefined {
    return this.handoffs.get(handoffId);
  }
}
