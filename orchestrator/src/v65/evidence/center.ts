/**
 * Evidence Center — COMPLETED vs VERIFIED vs ACCEPTED.
 * Agent declaration alone never yields ACCEPTED.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { appendV65Event } from "../events.js";
import { ensureV65Dirs, evidenceIndexPath } from "../paths.js";
import type {
  EvidenceAcceptanceStatus,
  TaskEvidenceRecord,
} from "../types.js";

export interface EvidenceIndex {
  apiVersion: "evolveloop.io/v6.5/evidence-index@1";
  workspace: string;
  updated_at: string;
  records: TaskEvidenceRecord[];
}

function emptyIndex(workspace: string): EvidenceIndex {
  return {
    apiVersion: "evolveloop.io/v6.5/evidence-index@1",
    workspace,
    updated_at: new Date().toISOString(),
    records: [],
  };
}

export function loadEvidenceIndex(workspace: string): EvidenceIndex {
  const path = evidenceIndexPath(workspace);
  if (!existsSync(path)) return emptyIndex(workspace);
  return JSON.parse(readFileSync(path, "utf8")) as EvidenceIndex;
}

function saveIndex(workspace: string, index: EvidenceIndex): EvidenceIndex {
  ensureV65Dirs(workspace);
  index.updated_at = new Date().toISOString();
  index.workspace = workspace;
  writeFileSync(evidenceIndexPath(workspace), JSON.stringify(index, null, 2), "utf8");
  return index;
}

/**
 * Enforce status rules:
 * - COMPLETED: agent reported done (may lack evidence)
 * - VERIFIED: requires evidence_ids or passing tests/commands
 * - ACCEPTED: requires VERIFIED-level proof + no rejection
 */
export function normalizeEvidenceStatus(
  record: Omit<TaskEvidenceRecord, "status"> & { status?: EvidenceAcceptanceStatus },
): EvidenceAcceptanceStatus {
  const requested = record.status ?? "COMPLETED";
  const hasProof =
    (record.evidence_ids?.length ?? 0) > 0 ||
    (record.tests?.some((t) => t.passed) ?? false) ||
    (record.commands?.some((c) => c.exit_code === 0) ?? false) ||
    record.verifier?.verdict === "PASS" ||
    record.verifier?.verdict === "TRUE_FULL_PASS";

  const onlyClaim =
    (record.provenance?.length === 1 && record.provenance[0] === "agent_claim") ||
    (record.provenance?.every((p) => p === "agent_claim") ?? false);

  if (requested === "ACCEPTED") {
    if (!hasProof || onlyClaim) return "REJECTED";
    return "ACCEPTED";
  }
  if (requested === "VERIFIED") {
    if (!hasProof || onlyClaim) return "COMPLETED";
    return "VERIFIED";
  }
  if (requested === "REJECTED") return "REJECTED";
  return "COMPLETED";
}

export function recordTaskEvidence(
  workspace: string,
  input: Omit<TaskEvidenceRecord, "status"> & { status?: EvidenceAcceptanceStatus },
): TaskEvidenceRecord {
  const status = normalizeEvidenceStatus(input);
  const record: TaskEvidenceRecord = {
    ...input,
    status,
    completed_at: input.completed_at ?? new Date().toISOString(),
    verified_at: status === "VERIFIED" || status === "ACCEPTED" ? new Date().toISOString() : undefined,
    accepted_at: status === "ACCEPTED" ? new Date().toISOString() : undefined,
    rejection_reason:
      status === "REJECTED"
        ? input.rejection_reason ?? "Evidência insuficiente para ACCEPTED/VERIFIED"
        : input.rejection_reason,
  };

  const index = loadEvidenceIndex(workspace);
  const idx = index.records.findIndex(
    (r) => r.task_id === record.task_id && r.execution_id === record.execution_id,
  );
  if (idx >= 0) index.records[idx] = record;
  else index.records.push(record);
  saveIndex(workspace, index);

  const eventType =
    status === "ACCEPTED"
      ? "TASK_ACCEPTED"
      : status === "VERIFIED"
        ? "TASK_VERIFIED"
        : status === "REJECTED"
          ? "TASK_REJECTED"
          : "TASK_COMPLETED";

  appendV65Event(
    workspace,
    eventType,
    { task_id: record.task_id, status, evidence_ids: record.evidence_ids },
    { execution_id: record.execution_id },
  );
  appendV65Event(
    workspace,
    "EVIDENCE_CREATED",
    { task_id: record.task_id, status },
    { execution_id: record.execution_id },
  );

  return record;
}

export function evidenceForTask(workspace: string, taskId: string): TaskEvidenceRecord[] {
  return loadEvidenceIndex(workspace).records.filter((r) => r.task_id === taskId);
}

export function evidenceForExecution(
  workspace: string,
  executionId: string,
): TaskEvidenceRecord[] {
  return loadEvidenceIndex(workspace).records.filter((r) => r.execution_id === executionId);
}
