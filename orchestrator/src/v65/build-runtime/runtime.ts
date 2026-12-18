/**
 * Build Runtime — handoff from Chat into V6.4 authorized execution.
 * Does not implement a parallel engine.
 */

import { randomUUID } from "node:crypto";
import { loadFrozenBrief, briefToGoalContractInput } from "../build-brief/store.js";
import { appendV65Event } from "../events.js";
import {
  getOrCreateSession,
  requestModeTransition,
  setExecutionState,
} from "../mode-controller.js";
import { resolveAutonomyPolicy } from "../autonomy/profiles.js";
import { learnFromVerifiedEvidence } from "../project-context/engine.js";
import { recordTaskEvidence } from "../evidence/center.js";
import { writeCheckpoint } from "../session/continuity.js";
import type { ModeTransitionRequest } from "../types.js";

export interface BuildStartOptions {
  workspace: string;
  /** If still in CHAT, attempt Mode Controller transition first. */
  ensure_mode?: boolean;
  force?: boolean;
  requested_by?: "user" | "model" | "system";
  reason?: string;
  /**
   * Injected executor for tests / wiring.
   * Production CLI wires startAuthorizedExecution.
   */
  execute?: (args: {
    workspace: string;
    objective: string;
    frozen_brief_path: string;
    brief_version: number;
    execution_id: string;
    goal_contract_input: ReturnType<typeof briefToGoalContractInput>;
    max_repairs: number;
  }) => Promise<BuildExecutionOutcome>;
}

export interface BuildExecutionOutcome {
  status: "accepted" | "blocked" | "failed" | "running";
  execution_id: string;
  message: string;
  verified?: boolean;
  accepted?: boolean;
  files_changed?: string[];
  evidence_ids?: string[];
}

export interface BuildStartResult {
  ok: boolean;
  message: string;
  execution_id?: string;
  frozen_brief_path?: string;
  brief_version?: number;
  outcome?: BuildExecutionOutcome;
  transition?: ReturnType<typeof requestModeTransition>;
}

/**
 * Prepare Build handoff and optionally invoke the authorized executor.
 * Without `execute`, only freezes brief + marks PLANNING (dry prepare).
 */
export async function startBuild(opts: BuildStartOptions): Promise<BuildStartResult> {
  const workspace = opts.workspace;
  let session = getOrCreateSession(workspace);
  const policy = resolveAutonomyPolicy(session.autonomy_profile);

  let transition: ReturnType<typeof requestModeTransition> | undefined;
  if (opts.ensure_mode !== false && session.interaction_mode !== "BUILD") {
    const req: ModeTransitionRequest = {
      target: "BUILD",
      reason: opts.reason ?? "start_build",
      force: opts.force,
      requested_by: opts.requested_by ?? "user",
    };
    transition = requestModeTransition(workspace, req, {
      policy,
      operatorConfirmed: opts.requested_by === "user",
    });
    if (!transition.ok) {
      return { ok: false, message: transition.message, transition };
    }
    session = getOrCreateSession(workspace);
  }

  const executionId = session.active_execution_id ?? `exec-${randomUUID()}`;
  const frozenPath = session.frozen_brief_path;
  if (!frozenPath) {
    return {
      ok: false,
      message: "Sem Brief congelado — faça a transição CHAT→BUILD primeiro",
      transition,
    };
  }

  const brief = loadFrozenBrief(workspace, executionId);
  if (!brief) {
    return { ok: false, message: `Brief congelado em falta para ${executionId}`, transition };
  }

  setExecutionState(workspace, "PLANNING", { execution_id: executionId });
  writeCheckpoint(workspace);
  appendV65Event(
    workspace,
    "BUILD_STARTED",
    {
      brief_id: brief.brief_id,
      brief_version: brief.version,
      frozen_path: frozenPath,
      objective: brief.project.objective,
    },
    { session_id: session.session_id, execution_id: executionId },
  );

  if (!opts.execute) {
    return {
      ok: true,
      message: "Build preparado (Brief congelado). Executor não ligado neste passo.",
      execution_id: executionId,
      frozen_brief_path: frozenPath,
      brief_version: brief.version,
      transition,
    };
  }

  setExecutionState(workspace, "RUNNING", { execution_id: executionId });
  const outcome = await opts.execute({
    workspace,
    objective: brief.project.objective,
    frozen_brief_path: frozenPath,
    brief_version: brief.version,
    execution_id: executionId,
    goal_contract_input: briefToGoalContractInput(brief),
    max_repairs: policy.max_auto_repairs,
  });

  if (outcome.status === "running") {
    setExecutionState(workspace, "RUNNING", { execution_id: executionId });
  } else if (outcome.status === "accepted" || outcome.accepted || outcome.verified) {
    setExecutionState(workspace, "VERIFYING", { execution_id: executionId });
    const status = outcome.accepted
      ? "ACCEPTED"
      : outcome.verified
        ? "VERIFIED"
        : "COMPLETED";
    recordTaskEvidence(workspace, {
      task_id: `task-root-${executionId}`,
      execution_id: executionId,
      status,
      files_changed: outcome.files_changed ?? [],
      tests: [],
      commands: [],
      evidence_ids: outcome.evidence_ids ?? [],
      provenance: outcome.verified || outcome.accepted
        ? ["evidence_validated"]
        : ["agent_claim"],
    });
    if (outcome.verified || outcome.accepted) {
      learnFromVerifiedEvidence(
        workspace,
        [
          {
            category: "execution",
            statement: `Execução ${executionId}: ${outcome.message}`,
            status: "done",
            refs: [frozenPath],
          },
        ],
        executionId,
      );
    }
    setExecutionState(workspace, "COMPLETED", { execution_id: executionId });
    appendV65Event(
      workspace,
      "BUILD_COMPLETED",
      { outcome },
      { session_id: session.session_id, execution_id: executionId },
    );
  } else if (outcome.status === "blocked") {
    setExecutionState(workspace, "BLOCKED", { execution_id: executionId });
  } else if (outcome.status === "failed") {
    setExecutionState(workspace, "FAILED", { execution_id: executionId });
    appendV65Event(
      workspace,
      "BUILD_FAILED",
      { outcome },
      { session_id: session.session_id, execution_id: executionId },
    );
  }

  return {
    ok: outcome.status === "accepted" || outcome.status === "running",
    message: outcome.message,
    execution_id: executionId,
    frozen_brief_path: frozenPath,
    brief_version: brief.version,
    outcome,
    transition,
  };
}
