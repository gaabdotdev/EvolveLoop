/**
 * V5.1 M09B — Evidence Bus.
 * Barramento central de evidências com redação automática de dados sensíveis e tipagem L0-L4.
 */

import type { EvidenceRecord, EvidenceLevel } from "./types.js";
import { redactSensitiveData } from "../tool-broker/redaction.js";

export class EvidenceBus {
  private records: EvidenceRecord[] = [];

  public emit(evidence: Omit<EvidenceRecord, "evidence_id" | "timestamp" | "output_redacted"> & {
    raw_output?: string;
  }): EvidenceRecord {
    const redactedOutput = evidence.raw_output
      ? (redactSensitiveData(evidence.raw_output) as string)
      : undefined;

    const record: EvidenceRecord = {
      evidence_id: `evi-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      work_id: evidence.work_id,
      task_id: evidence.task_id,
      attempt_id: evidence.attempt_id,
      level: evidence.level,
      source: evidence.source,
      command: evidence.command,
      exit_code: evidence.exit_code,
      output_redacted: redactedOutput,
      artifact_paths: evidence.artifact_paths ? [...evidence.artifact_paths] : undefined,
      git_diff_stat: evidence.git_diff_stat,
      claim: evidence.claim,
      verified: evidence.verified,
      timestamp: new Date().toISOString(),
    };

    this.records.push(record);
    return record;
  }

  public getByAttempt(attemptId: string): EvidenceRecord[] {
    return this.records.filter((r) => r.attempt_id === attemptId);
  }

  public getByTask(taskId: string): EvidenceRecord[] {
    return this.records.filter((r) => r.task_id === taskId);
  }

  public getByWork(workId: string): EvidenceRecord[] {
    return this.records.filter((r) => r.work_id === workId);
  }

  public getHighestLevel(taskId: string): EvidenceLevel {
    const list = this.getByTask(taskId);
    if (list.length === 0) return "L0_CLAIM";

    const weights: Record<EvidenceLevel, number> = {
      L0_CLAIM: 0,
      L1_LOGS: 1,
      L2_EXEC_EXIT: 2,
      L3_DIFF_ARTIFACT: 3,
      L4_OPERATOR_SIGN: 4,
    };

    let highest: EvidenceLevel = "L0_CLAIM";
    for (const item of list) {
      if (weights[item.level] > weights[highest]) {
        highest = item.level;
      }
    }
    return highest;
  }
}
