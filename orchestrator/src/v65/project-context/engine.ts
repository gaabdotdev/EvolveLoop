/**
 * Project Context Engine — provenanced facts; agent claims never auto-promote.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { ensureV65Dirs, projectContextPath } from "../paths.js";
import type {
  ContextProvenance,
  ProjectContextFact,
  ProjectContextSnapshot,
} from "../types.js";

export function emptyProjectContext(workspace: string): ProjectContextSnapshot {
  return {
    apiVersion: "evolveloop.io/v6.5/project-context@1",
    workspace,
    updated_at: new Date().toISOString(),
    facts: [],
  };
}

export function loadProjectContext(workspace: string): ProjectContextSnapshot {
  const path = projectContextPath(workspace);
  if (!existsSync(path)) return emptyProjectContext(workspace);
  return JSON.parse(readFileSync(path, "utf8")) as ProjectContextSnapshot;
}

export function saveProjectContext(
  workspace: string,
  snap: ProjectContextSnapshot,
): ProjectContextSnapshot {
  ensureV65Dirs(workspace);
  const next = { ...snap, updated_at: new Date().toISOString(), workspace };
  writeFileSync(projectContextPath(workspace), JSON.stringify(next, null, 2), "utf8");
  return next;
}

export function upsertFact(
  workspace: string,
  input: Omit<ProjectContextFact, "id" | "updated_at"> & { id?: string },
): ProjectContextFact {
  const snap = loadProjectContext(workspace);
  const id = input.id ?? `fact-${randomUUID()}`;
  const fact: ProjectContextFact = {
    id,
    category: input.category,
    statement: input.statement,
    provenance: input.provenance,
    status: input.status,
    refs: input.refs,
    updated_at: new Date().toISOString(),
  };
  const idx = snap.facts.findIndex((f) => f.id === id);
  if (idx >= 0) snap.facts[idx] = fact;
  else snap.facts.push(fact);
  saveProjectContext(workspace, snap);
  return fact;
}

/**
 * Promote only evidence_validated / decision_approved / user_declared / repo_extracted.
 * agent_claim stays as claim unless explicitly replaced by verified evidence.
 */
export function learnFromVerifiedEvidence(
  workspace: string,
  statements: Array<{
    category: ProjectContextFact["category"];
    statement: string;
    refs?: string[];
    status?: ProjectContextFact["status"];
  }>,
  executionId: string,
): ProjectContextSnapshot {
  const snap = loadProjectContext(workspace);
  for (const s of statements) {
    snap.facts.push({
      id: `fact-${randomUUID()}`,
      category: s.category,
      statement: s.statement,
      provenance: "evidence_validated",
      status: s.status ?? "done",
      refs: s.refs,
      updated_at: new Date().toISOString(),
    });
  }
  snap.last_execution_id = executionId;
  snap.last_verified_at = new Date().toISOString();
  return saveProjectContext(workspace, snap);
}

export function recordAgentClaim(
  workspace: string,
  statement: string,
  category: ProjectContextFact["category"] = "other",
): ProjectContextFact {
  return upsertFact(workspace, {
    category,
    statement,
    provenance: "agent_claim",
    status: "unknown",
  });
}

export function queryFacts(
  workspace: string,
  filter?: {
    category?: ProjectContextFact["category"];
    provenance?: ContextProvenance;
    excludeClaims?: boolean;
  },
): ProjectContextFact[] {
  let facts = loadProjectContext(workspace).facts;
  if (filter?.category) facts = facts.filter((f) => f.category === filter.category);
  if (filter?.provenance) facts = facts.filter((f) => f.provenance === filter.provenance);
  if (filter?.excludeClaims) facts = facts.filter((f) => f.provenance !== "agent_claim");
  return facts;
}

export function contextSummaryForPrompt(workspace: string): string {
  const facts = queryFacts(workspace, { excludeClaims: true });
  if (facts.length === 0) return "(sem contexto estruturado verificado)";
  return facts
    .slice(-40)
    .map((f) => `- [${f.provenance}/${f.category}] ${f.statement}`)
    .join("\n");
}
