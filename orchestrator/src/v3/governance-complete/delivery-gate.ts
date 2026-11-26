/**
 * V5.1 M09B — Delivery Gate.
 * Valida se uma entrega possui evidências reais (>= L2) satisfazendo todos os critérios.
 * Bloqueia alegações verbais desprovidas de prova e gerencia exceções formais de operador.
 */

import type { DeliveryCriterion, DeliveryEvaluation, EvidenceLevel } from "./types.js";
import type { EvidenceBus } from "./evidence-bus.js";

const LEVEL_WEIGHTS: Record<EvidenceLevel, number> = {
  L0_CLAIM: 0,
  L1_LOGS: 1,
  L2_EXEC_EXIT: 2,
  L3_DIFF_ARTIFACT: 3,
  L4_OPERATOR_SIGN: 4,
};

export class DeliveryGate {
  constructor(private evidenceBus: EvidenceBus) {}

  public evaluateDelivery(
    taskId: string,
    criteria: DeliveryCriterion[],
    exception?: { approved_by: string; reason: string }
  ): DeliveryEvaluation {
    const blockingReasons: string[] = [];
    const results = criteria.map((crit) => {
      // Busca evidências vinculadas a este critério ou à tarefa
      const taskEvidences = this.evidenceBus.getByTask(taskId);
      const matchingEvidences =
        crit.evidence_refs.length > 0
          ? taskEvidences.filter((e) => crit.evidence_refs.includes(e.evidence_id))
          : taskEvidences;

      let highestLevel: EvidenceLevel = "L0_CLAIM";
      for (const ev of matchingEvidences) {
        if (LEVEL_WEIGHTS[ev.level] > LEVEL_WEIGHTS[highestLevel]) {
          highestLevel = ev.level;
        }
      }

      const hasRequiredLevel = LEVEL_WEIGHTS[highestLevel] >= LEVEL_WEIGHTS[crit.required_evidence_level];
      const isSatisfied = crit.satisfied && hasRequiredLevel;

      if (!isSatisfied) {
        if (!crit.satisfied) {
          blockingReasons.push(`Criterion "${crit.description}" is not satisfied`);
        } else if (!hasRequiredLevel) {
          blockingReasons.push(
            `Criterion "${crit.description}" lacks required evidence level ${crit.required_evidence_level} (found: ${highestLevel})`
          );
        }
      }

      return {
        criterion_id: crit.id,
        description: crit.description,
        satisfied: isSatisfied,
        highest_evidence_level: matchingEvidences.length > 0 ? highestLevel : undefined,
        reason: !isSatisfied
          ? `Lacks evidence: required ${crit.required_evidence_level}, obtained ${highestLevel}`
          : undefined,
      };
    });

    if (blockingReasons.length === 0) {
      return {
        verdict: "PASSED",
        criteria_results: results,
        blocking_reasons: [],
      };
    }

    // Se houver exceção formal assinada pelo operador humano
    if (exception && exception.approved_by && exception.reason) {
      return {
        verdict: "EXCEPTION_APPROVED",
        criteria_results: results,
        blocking_reasons: blockingReasons,
        exception: {
          approved_by: exception.approved_by,
          reason: exception.reason,
          timestamp: new Date().toISOString(),
        },
      };
    }

    return {
      verdict: "REJECTED",
      criteria_results: results,
      blocking_reasons: blockingReasons,
    };
  }
}
