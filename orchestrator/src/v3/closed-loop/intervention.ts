/**
 * Scope changes are a new contract version. The prompt file already sent stays as it was.
 */

import type { GoalContract } from "../goal-contract/types.js";
import type { StateDb } from "../state-db/store.js";
import { appendLoopEvent } from "./history.js";

export interface ScopeIntervention {
  contract_id: string;
  kind: "add_constraint" | "add_requirement" | "restrict_scope";
  text: string;
  actor: string;
}

export function applyScopeIntervention(
  db: StateDb,
  workspace: string,
  input: ScopeIntervention,
): GoalContract {
  const current = db.loadLatestGoalContract(input.contract_id);
  if (!current) throw new Error(`CONTRACT_NOT_FOUND:${input.contract_id}`);
  const body = current.payload as GoalContract;
  if (!body || body.kind !== "GoalContract") {
    throw new Error("CONTRACT_PAYLOAD_INVALID");
  }
  const now = new Date().toISOString();
  const next: GoalContract = {
    ...body,
    version: body.version + 1,
    updated_at: now,
    supersedes_version: body.version,
    constraints: [...body.constraints],
    functional_requirements: [...body.functional_requirements],
    scope: [...body.scope],
    criteria: body.criteria.map((criterion) => ({ ...criterion })),
  };
  if (input.kind === "add_constraint") next.constraints.push(input.text);
  if (input.kind === "add_requirement") next.functional_requirements.push(input.text);
  if (input.kind === "restrict_scope") {
    next.scope = [input.text];
    next.constraints.push(`scope restricted: ${input.text}`);
  }
  db.saveGoalContract(next, { validated: true, mso_confirmed: current.mso_confirmed });
  appendLoopEvent(workspace, {
    type: "plan.updated",
    summary: `Intervention ${input.kind} recorded as contract version ${next.version}`,
    session_id: undefined,
    severity: "info",
    metadata: {
      provenance: "native_event",
      kind: input.kind,
      previous_version: body.version,
      version: next.version,
      actor: input.actor,
    },
  });
  return next;
}
