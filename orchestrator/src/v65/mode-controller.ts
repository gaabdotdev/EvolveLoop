/**
 * Mode Controller — interaction mode (CHAT|BUILD) independent of execution state.
 */

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  canModelRequestHandoff,
  resolveAutonomyPolicy,
  type AutonomyPolicy,
} from "./autonomy/profiles.js";
import { loadBriefHead, freezeBriefForExecution } from "./build-brief/store.js";
import { validateBuildBrief } from "./build-brief/validate.js";
import { appendV65Event } from "./events.js";
import { ensureV65Dirs, sessionPath } from "./paths.js";
import type {
  AutonomyProfile,
  ExecutionState,
  ModeTransitionRequest,
  ModeTransitionResult,
  V65SessionState,
} from "./types.js";

export function defaultSession(workspace: string, autonomy: AutonomyProfile = "AUTONOMOUS"): V65SessionState {
  const ts = new Date().toISOString();
  return {
    apiVersion: "evolveloop.io/v6.5/session@1",
    session_id: `v65-${randomUUID()}`,
    workspace,
    interaction_mode: "CHAT",
    execution_state: "IDLE",
    autonomy_profile: autonomy,
    created_at: ts,
    updated_at: ts,
  };
}

export function loadSession(workspace: string): V65SessionState | null {
  const path = sessionPath(workspace);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")) as V65SessionState;
}

export function saveSession(workspace: string, session: V65SessionState): V65SessionState {
  ensureV65Dirs(workspace);
  const next = { ...session, updated_at: new Date().toISOString() };
  writeFileSync(sessionPath(workspace), JSON.stringify(next, null, 2), "utf8");
  return next;
}

export function getOrCreateSession(
  workspace: string,
  autonomy: AutonomyProfile = "AUTONOMOUS",
): V65SessionState {
  return loadSession(workspace) ?? saveSession(workspace, defaultSession(workspace, autonomy));
}

export function setExecutionState(
  workspace: string,
  state: ExecutionState,
  opts?: { execution_id?: string },
): V65SessionState {
  const session = getOrCreateSession(workspace);
  session.execution_state = state;
  if (opts?.execution_id) session.active_execution_id = opts.execution_id;
  return saveSession(workspace, session);
}

export function setAutonomyProfile(
  workspace: string,
  profile: AutonomyProfile,
  actor: "user" | "system",
): V65SessionState {
  const session = getOrCreateSession(workspace);
  session.autonomy_profile = profile;
  const saved = saveSession(workspace, session);
  appendV65Event(
    workspace,
    "AUTONOMY_PROFILE_CHANGED",
    { profile, actor },
    { session_id: saved.session_id },
  );
  return saved;
}

export interface ModeControllerDeps {
  policy?: AutonomyPolicy;
  operatorConfirmed?: boolean;
}

/**
 * Validate and apply interaction mode transition.
 * Does not start the ExecutionEngine — Build Runtime owns that.
 */
export function requestModeTransition(
  workspace: string,
  req: ModeTransitionRequest,
  deps: ModeControllerDeps = {},
): ModeTransitionResult {
  const session = getOrCreateSession(workspace);
  const policy =
    deps.policy ?? resolveAutonomyPolicy(session.autonomy_profile);

  if (req.target !== "CHAT" && req.target !== "BUILD") {
    return { ok: false, code: "invalid_target", message: "Alvo de modo inválido" };
  }

  if (session.interaction_mode === req.target) {
    return {
      ok: false,
      code: "already_in_mode",
      message: `Já está em ${req.target}`,
    };
  }

  // BUILD → CHAT: always allowed; never cancels execution silently.
  if (req.target === "CHAT") {
    const from = session.interaction_mode;
    session.interaction_mode = "CHAT";
    saveSession(workspace, session);
    appendV65Event(
      workspace,
      "MODE_CHANGED",
      {
        from,
        to: "CHAT",
        reason: req.reason,
        requested_by: req.requested_by,
        execution_state: session.execution_state,
        execution_preserved: session.execution_state !== "IDLE",
      },
      { session_id: session.session_id, execution_id: session.active_execution_id },
    );
    return {
      ok: true,
      from,
      to: "CHAT",
      message:
        session.execution_state === "RUNNING" ||
        session.execution_state === "VERIFYING" ||
        session.execution_state === "PLANNING"
          ? "Modo CHAT. Execução em curso preservada em background."
          : "Modo CHAT.",
    };
  }

  // CHAT → BUILD
  if (req.requested_by === "model" && !canModelRequestHandoff(policy)) {
    return {
      ok: false,
      code: "permission_denied",
      message:
        "Perfil SUPERVISED: o modelo não pode iniciar handoff; confirme manualmente.",
    };
  }

  if (policy.require_handoff_confirm && !deps.operatorConfirmed && req.requested_by !== "user") {
    return {
      ok: false,
      code: "permission_denied",
      message: "Handoff requer confirmação do operador (SUPERVISED).",
    };
  }

  const brief = loadBriefHead(workspace);
  if (!brief || !brief.project.objective.trim()) {
    return {
      ok: false,
      code: "missing_objective",
      message: "Build Brief sem objectivo — continue no Chat.",
    };
  }

  const validation = validateBuildBrief(brief);
  if (!validation.ok && validation.issues.some((i) => i.severity === "error" && i.code !== "outstanding_critical")) {
    return {
      ok: false,
      code: "brief_invalid",
      message: validation.issues.map((i) => i.message).join("; "),
    };
  }

  if (validation.critical_questions.length > 0 && !req.force) {
    return {
      ok: false,
      code: "outstanding_questions",
      message: "Há decisões críticas em aberto — continue no Chat.",
      outstanding_questions: validation.critical_questions,
    };
  }

  if (!validation.ready_for_build && !req.force) {
    return {
      ok: false,
      code: "insufficient_context",
      message:
        "Contexto insuficiente para Build (critérios/arquitectura). Continue a especificar no Chat.",
      outstanding_questions: brief.outstanding_questions,
    };
  }

  const executionId = session.active_execution_id ?? `exec-${randomUUID()}`;
  const { brief: frozen, path } = freezeBriefForExecution(workspace, executionId, brief, {
    session_id: session.session_id,
  });

  const from = session.interaction_mode;
  session.interaction_mode = "BUILD";
  session.active_brief_id = frozen.brief_id;
  session.active_brief_version = frozen.version;
  session.active_execution_id = executionId;
  session.frozen_brief_path = path;
  if (session.execution_state === "IDLE" || session.execution_state === "COMPLETED" || session.execution_state === "FAILED" || session.execution_state === "STOPPED") {
    session.execution_state = "PLANNING";
  }
  saveSession(workspace, session);

  appendV65Event(
    workspace,
    "MODE_CHANGED",
    {
      from,
      to: "BUILD",
      reason: req.reason,
      requested_by: req.requested_by,
      brief_id: frozen.brief_id,
      brief_version: frozen.version,
      frozen_path: path,
      force: Boolean(req.force),
    },
    { session_id: session.session_id, execution_id: executionId },
  );

  return {
    ok: true,
    from,
    to: "BUILD",
    frozen_brief_path: path,
    frozen_brief_version: frozen.version,
    message: `Handoff para BUILD com Brief v${frozen.version} congelado.`,
  };
}
