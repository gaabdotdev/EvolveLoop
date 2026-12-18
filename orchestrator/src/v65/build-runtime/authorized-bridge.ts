/**
 * Bridge Build Runtime → V6.4 startAuthorizedExecution.
 * Materializes Goal Contract from frozen Brief; does not fork the engine.
 */

import { resolve } from "node:path";
import { defaultStateDbPath, StateDb } from "../../v3/state-db/store.js";
import { startAuthorizedExecution } from "../../v3/evolve-shell/shell-start-execution.js";
import { briefToGoalContractInput, loadFrozenBrief } from "../build-brief/store.js";
import type { BuildExecutionOutcome } from "./runtime.js";
import type { AuthorityContext } from "../../authority/capability-authority.js";

export function materializeFrozenBriefAsGoalContract(
  workspace: string,
  executionId: string,
): { goal_contract_id: string; objective: string } {
  const brief = loadFrozenBrief(workspace, executionId);
  if (!brief) {
    throw new Error(`Brief congelado em falta: ${executionId}`);
  }
  const input = briefToGoalContractInput(brief);
  const db = new StateDb(defaultStateDbPath(resolve(workspace)));
  try {
    const now = new Date().toISOString();
    const contract = {
      kind: "GoalContract" as const,
      goal_contract_id: input.goal_contract_id,
      version: brief.version,
      created_at: now,
      updated_at: now,
      objective: input.objective,
      scope: input.scope,
      out_of_scope: input.out_of_scope,
      functional_requirements: input.functional_requirements,
      non_functional_requirements: input.non_functional_requirements,
      constraints: input.constraints,
      dependencies: input.dependencies,
      risks: input.risks,
      criteria: input.criteria.map((c) => ({
        ...c,
        state: "NOT_STARTED" as const,
        evidence_ids: [] as string[],
        updated_at: now,
      })),
      work_id: executionId,
    };
    db.saveGoalContract(contract, { validated: true, mso_confirmed: true });
    return {
      goal_contract_id: input.goal_contract_id,
      objective: input.objective,
    };
  } finally {
    db.close();
  }
}

export function createAuthorizedBuildExecutor(opts?: {
  dry_run?: boolean;
  write?: (line: string) => void;
  max_repairs?: number;
  enable_ai_verifier?: boolean;
  tool_authority?: AuthorityContext;
}): (args: {
  workspace: string;
  objective: string;
  frozen_brief_path: string;
  brief_version: number;
  execution_id: string;
  goal_contract_input: ReturnType<typeof briefToGoalContractInput>;
  max_repairs: number;
}) => Promise<BuildExecutionOutcome> {
  return async (args) => {
    materializeFrozenBriefAsGoalContract(args.workspace, args.execution_id);
    const lines: string[] = [];
    const write = opts?.write ?? ((line: string) => lines.push(line));
    const result = await startAuthorizedExecution({
      workspace: args.workspace,
      write,
      dry_run: opts?.dry_run === true,
      max_repairs: opts?.max_repairs ?? args.max_repairs,
      enable_ai_verifier: opts?.enable_ai_verifier,
      tool_authority: opts?.tool_authority,
    });

    if (!result.started) {
      return {
        status: "blocked",
        execution_id: args.execution_id,
        message: result.message_pt,
      };
    }

    // dry_run stops before live backend — honest "running/planning" outcome
    if (opts?.dry_run) {
      return {
        status: "running",
        execution_id: args.execution_id,
        message: result.message_pt || "dry_run: execução autorizada preparada",
      };
    }

    const accepted =
      /DELIVERY_ACCEPTED|TRUE-FULL-PASS|TRUE_FULL_PASS/i.test(result.message_pt) ||
      lines.some((l) => /DELIVERY_ACCEPTED|TRUE-FULL-PASS/i.test(l));

    return {
      status: accepted ? "accepted" : "failed",
      execution_id: args.execution_id,
      message: result.message_pt,
      verified: accepted,
      accepted,
      evidence_ids: accepted ? [`auth-${args.execution_id}`] : [],
    };
  };
}
