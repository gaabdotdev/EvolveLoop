/**
 * V6.5 session continuity — chat + mode + brief + execution pointers.
 * Reuses lifecycle process-session reconciliation; does not fake resume.
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { appendFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import {
  chatMessagesPath,
  checkpointPath,
  ensureV65Dirs,
} from "../paths.js";
import { appendV65Event } from "../events.js";
import {
  getOrCreateSession,
  loadSession,
  saveSession,
  setExecutionState,
} from "../mode-controller.js";
import type { ChatMessage, ExecutionState, V65SessionState } from "../types.js";
import { defaultStateDbPath, StateDb } from "../../v3/state-db/store.js";
import { resolve } from "node:path";

export function appendChatMessage(
  workspace: string,
  message: Omit<ChatMessage, "id" | "created_at"> & { id?: string },
): ChatMessage {
  ensureV65Dirs(workspace);
  const full: ChatMessage = {
    id: message.id ?? `msg-${randomUUID()}`,
    role: message.role,
    content: message.content,
    created_at: new Date().toISOString(),
    tool_name: message.tool_name,
    tool_call_id: message.tool_call_id,
  };
  appendFileSync(chatMessagesPath(workspace), `${JSON.stringify(full)}\n`, "utf8");
  appendV65Event(workspace, "CHAT_MESSAGE", {
    role: full.role,
    id: full.id,
    preview: full.content.slice(0, 200),
  });
  return full;
}

export function loadChatHistory(workspace: string, limit = 200): ChatMessage[] {
  const path = chatMessagesPath(workspace);
  if (!existsSync(path)) return [];
  const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
  const msgs = lines.map((l) => JSON.parse(l) as ChatMessage);
  return limit > 0 ? msgs.slice(-limit) : msgs;
}

export interface ContinuityCheckpoint {
  checkpoint_id: string;
  saved_at: string;
  session: V65SessionState;
  chat_message_count: number;
  mso_session_ids: string[];
  notes: string[];
}

export function writeCheckpoint(workspace: string): ContinuityCheckpoint {
  ensureV65Dirs(workspace);
  const session = getOrCreateSession(workspace);
  const chat = loadChatHistory(workspace, 0);
  const mso_session_ids: string[] = [];
  const notes: string[] = [];

  try {
    const db = new StateDb(defaultStateDbPath(resolve(workspace)));
    try {
      for (const s of db.listMsoSessionsForWorkspace(resolve(workspace), 20)) {
        mso_session_ids.push(s.session_id);
      }
    } finally {
      db.close();
    }
  } catch (err) {
    notes.push(`StateDb unavailable: ${err instanceof Error ? err.message : String(err)}`);
  }

  const checkpoint: ContinuityCheckpoint = {
    checkpoint_id: `cp-${randomUUID()}`,
    saved_at: new Date().toISOString(),
    session,
    chat_message_count: chat.length,
    mso_session_ids,
    notes,
  };
  writeFileSync(
    checkpointPath(workspace, checkpoint.checkpoint_id),
    JSON.stringify(checkpoint, null, 2),
    "utf8",
  );
  session.last_checkpoint_at = checkpoint.saved_at;
  saveSession(workspace, session);
  return checkpoint;
}

export type RestoreAssessment =
  | {
      ok: true;
      session: V65SessionState;
      interrupted: boolean;
      safe_to_resume: boolean;
      options: Array<"resume" | "inspect" | "stop" | "chat">;
      mso_states: string[];
      notes: string[];
    }
  | {
      ok: false;
      reason: string;
      notes: string[];
    };

/**
 * Inspect persisted state. Does NOT mutate execution until caller chooses resume.
 */
export function assessSessionRestore(workspace: string): RestoreAssessment {
  const session = loadSession(workspace);
  if (!session) {
    return { ok: false, reason: "Sem sessão V6.5 persistida", notes: [] };
  }

  const notes: string[] = [];
  const mso_states: string[] = [];
  let interrupted = false;

  try {
    const db = new StateDb(defaultStateDbPath(resolve(workspace)));
    try {
      const sessions = db.listMsoSessionsForWorkspace(resolve(workspace), 10);
      for (const s of sessions) {
        mso_states.push(`${s.session_id}:${s.state}`);
        if (["DELEGATING", "WAITING_AGENTS", "VALIDATING", "PLANNING"].includes(String(s.state))) {
          interrupted = true;
        }
      }
    } finally {
      db.close();
    }
  } catch (err) {
    notes.push(`StateDb: ${err instanceof Error ? err.message : String(err)}`);
  }

  const exec = session.execution_state;
  if (
    exec === "RUNNING" ||
    exec === "PLANNING" ||
    exec === "VERIFYING" ||
    exec === "PAUSING" ||
    exec === "RESUMING"
  ) {
    interrupted = true;
  }

  // Safe resume only when we have a clear interrupted state and MSO pointer.
  const safe_to_resume =
    interrupted &&
    Boolean(session.active_execution_id) &&
    mso_states.length > 0 &&
    !notes.some((n) => n.startsWith("StateDb:"));

  appendV65Event(
    workspace,
    "SESSION_RESTORED",
    {
      assessed: true,
      interrupted,
      safe_to_resume,
      execution_state: session.execution_state,
      interaction_mode: session.interaction_mode,
    },
    { session_id: session.session_id, execution_id: session.active_execution_id },
  );

  return {
    ok: true,
    session,
    interrupted,
    safe_to_resume,
    options: safe_to_resume
      ? ["resume", "inspect", "stop", "chat"]
      : ["inspect", "chat", "stop"],
    mso_states,
    notes,
  };
}

export function markInterruptedIfNeeded(workspace: string): V65SessionState | null {
  const session = loadSession(workspace);
  if (!session) return null;
  const sticky: ExecutionState[] = ["RUNNING", "PLANNING", "VERIFYING", "PAUSING", "RESUMING"];
  if (sticky.includes(session.execution_state)) {
    // Process died mid-flight — honest state until reconcile
    return setExecutionState(workspace, "BLOCKED", {
      execution_id: session.active_execution_id,
    });
  }
  return session;
}

export function listCheckpoints(workspace: string): string[] {
  const parent = checkpointPath(workspace, "x").replace(/x\.json$/, "");
  if (!existsSync(parent)) return [];
  return readdirSync(parent)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.replace(/\.json$/, ""));
}
