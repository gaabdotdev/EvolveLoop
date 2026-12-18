import { randomUUID } from "node:crypto";
import type { BuildBrief, BuildBriefPatch, ProvenancedValue } from "../types.js";

export const BUILD_BRIEF_API_VERSION =
  "evolveloop.io/v6.5/build-brief@1" as const;

export function nowIso(): string {
  return new Date().toISOString();
}

export function provenanced(
  value: string,
  provenance: ProvenancedValue["provenance"] = "user_declared",
  source_ref?: string,
): ProvenancedValue {
  return { value, provenance, source_ref, updated_at: nowIso() };
}

export function createEmptyBuildBrief(input: {
  name: string;
  objective: string;
  workspace?: string;
}): BuildBrief {
  const ts = nowIso();
  return {
    apiVersion: BUILD_BRIEF_API_VERSION,
    kind: "BuildBrief",
    brief_id: `bb-${randomUUID()}`,
    version: 1,
    created_at: ts,
    updated_at: ts,
    project: {
      name: input.name.trim() || "unnamed",
      objective: input.objective.trim(),
      workspace: input.workspace,
    },
    scope: { in: [], out: [] },
    functional_requirements: [],
    non_functional_requirements: [],
    architecture: {},
    technologies: [],
    dependencies: [],
    constraints: [],
    security_requirements: [],
    decisions: [],
    acceptance_criteria: [],
    verification_plan: [],
    outstanding_questions: [],
    risks: [],
    references: [],
  };
}

export function applyBriefPatch(brief: BuildBrief, patch: BuildBriefPatch): BuildBrief {
  const next: BuildBrief = {
    ...brief,
    project: { ...brief.project, ...patch.project },
    scope: {
      in: patch.scope?.in ?? brief.scope.in,
      out: patch.scope?.out ?? brief.scope.out,
    },
    functional_requirements:
      patch.functional_requirements ?? brief.functional_requirements,
    non_functional_requirements:
      patch.non_functional_requirements ?? brief.non_functional_requirements,
    architecture: patch.architecture
      ? { ...brief.architecture, ...patch.architecture }
      : brief.architecture,
    technologies: patch.technologies ?? brief.technologies,
    dependencies: patch.dependencies ?? brief.dependencies,
    constraints: patch.constraints ?? brief.constraints,
    security_requirements:
      patch.security_requirements ?? brief.security_requirements,
    decisions: patch.decisions ?? brief.decisions,
    acceptance_criteria: patch.acceptance_criteria ?? brief.acceptance_criteria,
    verification_plan: patch.verification_plan ?? brief.verification_plan,
    outstanding_questions:
      patch.outstanding_questions ?? brief.outstanding_questions,
    risks: patch.risks ?? brief.risks,
    references: patch.references ?? brief.references,
    version: brief.version + 1,
    supersedes_version: brief.version,
    updated_at: nowIso(),
    frozen_for_execution_id: undefined,
  };
  return next;
}
