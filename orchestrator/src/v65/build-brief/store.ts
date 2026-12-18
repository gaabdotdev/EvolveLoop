/**
 * Persistent versioned Build Brief store.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  briefHeadPath,
  briefHistoryPath,
  ensureV65Dirs,
  frozenBriefPath,
} from "../paths.js";
import { appendV65Event } from "../events.js";
import type { BuildBrief, BuildBriefPatch } from "../types.js";
import {
  applyBriefPatch,
  createEmptyBuildBrief,
} from "./schema.js";
import { validateBuildBrief } from "./validate.js";

export function loadBriefHead(workspace: string): BuildBrief | null {
  const path = briefHeadPath(workspace);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")) as BuildBrief;
}

export function saveBriefHead(
  workspace: string,
  brief: BuildBrief,
  opts?: { session_id?: string; created?: boolean },
): BuildBrief {
  ensureV65Dirs(workspace);
  const validation = validateBuildBrief(brief);
  if (!validation.ok && validation.issues.some((i) => i.code === "api_version" || i.code === "kind")) {
    throw new Error(`Build Brief inválido: ${validation.issues.map((i) => i.message).join("; ")}`);
  }
  writeFileSync(briefHeadPath(workspace), JSON.stringify(brief, null, 2), "utf8");
  writeFileSync(
    briefHistoryPath(workspace, brief.version),
    JSON.stringify(brief, null, 2),
    "utf8",
  );
  appendV65Event(
    workspace,
    opts?.created ? "BUILD_BRIEF_CREATED" : "BUILD_BRIEF_UPDATED",
    {
      brief_id: brief.brief_id,
      version: brief.version,
      objective: brief.project.objective,
    },
    { session_id: opts?.session_id },
  );
  return brief;
}

export function getOrCreateBrief(
  workspace: string,
  seed?: { name?: string; objective?: string },
): BuildBrief {
  const existing = loadBriefHead(workspace);
  if (existing) return existing;
  const created = createEmptyBuildBrief({
    name: seed?.name ?? "project",
    objective: seed?.objective ?? "",
    workspace,
  });
  return saveBriefHead(workspace, created, { created: true });
}

export function updateBrief(
  workspace: string,
  patch: BuildBriefPatch,
  opts?: { session_id?: string; create_if_missing?: boolean },
): BuildBrief {
  let head = loadBriefHead(workspace);
  if (!head) {
    if (!opts?.create_if_missing) {
      throw new Error("Build Brief inexistente");
    }
    head = createEmptyBuildBrief({
      name: patch.project?.name ?? "project",
      objective: patch.project?.objective ?? "",
      workspace,
    });
  }
  const next = applyBriefPatch(head, patch);
  return saveBriefHead(workspace, next, { session_id: opts?.session_id });
}

export function freezeBriefForExecution(
  workspace: string,
  executionId: string,
  brief?: BuildBrief,
  opts?: { session_id?: string },
): { brief: BuildBrief; path: string } {
  ensureV65Dirs(workspace);
  const head = brief ?? loadBriefHead(workspace);
  if (!head) throw new Error("Não há Build Brief para congelar");
  const frozen: BuildBrief = {
    ...structuredClone(head),
    frozen_for_execution_id: executionId,
  };
  const path = frozenBriefPath(workspace, executionId);
  writeFileSync(path, JSON.stringify(frozen, null, 2), "utf8");
  appendV65Event(
    workspace,
    "BUILD_BRIEF_FROZEN",
    {
      brief_id: frozen.brief_id,
      version: frozen.version,
      execution_id: executionId,
      path,
    },
    { session_id: opts?.session_id, execution_id: executionId },
  );
  return { brief: frozen, path };
}

export function loadFrozenBrief(
  workspace: string,
  executionId: string,
): BuildBrief | null {
  const path = frozenBriefPath(workspace, executionId);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")) as BuildBrief;
}

export function loadBriefVersion(
  workspace: string,
  version: number,
): BuildBrief | null {
  const path = briefHistoryPath(workspace, version);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")) as BuildBrief;
}

/** Materialize a minimal Goal-Contract-shaped payload from a brief (for V6.4 handoff). */
export function briefToGoalContractInput(brief: BuildBrief): {
  goal_contract_id: string;
  objective: string;
  scope: string[];
  out_of_scope: string[];
  functional_requirements: string[];
  non_functional_requirements: string[];
  constraints: string[];
  dependencies: string[];
  risks: string[];
  criteria: Array<{
    id: string;
    description: string;
    mandatory: boolean;
    verification: Array<{ id: string; kind: "other"; description: string }>;
    evidence_required: string[];
  }>;
} {
  return {
    goal_contract_id: `gc-from-${brief.brief_id}-v${brief.version}`,
    objective: brief.project.objective,
    scope: brief.scope.in,
    out_of_scope: brief.scope.out,
    functional_requirements: brief.functional_requirements.map((r) => r.value),
    non_functional_requirements: brief.non_functional_requirements.map((r) => r.value),
    constraints: brief.constraints.map((c) => c.value),
    dependencies: brief.dependencies.map((d) => d.value),
    risks: brief.risks.map((r) => r.value),
    criteria:
      brief.acceptance_criteria.length > 0
        ? brief.acceptance_criteria.map((c) => ({
            id: c.id,
            description: c.description,
            mandatory: c.mandatory,
            verification: [
              {
                id: `${c.id}-verify`,
                kind: "other" as const,
                description: "Evidence Center / verifier V6.4",
              },
            ],
            evidence_required: ["tests", "build"],
          }))
        : [
            {
              id: "AC-DEFAULT",
              description: "Objectivo do Build Brief cumprido com evidência verificável",
              mandatory: true,
              verification: [
                {
                  id: "AC-DEFAULT-verify",
                  kind: "other" as const,
                  description: "runEvidenceValidator",
                },
              ],
              evidence_required: ["tests"],
            },
          ],
  };
}
