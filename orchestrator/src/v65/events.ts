/**
 * V6.5 event log — dedicated JSONL (does not mutate Capability IR EventType).
 */

import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { ensureV65Dirs, eventsPath } from "./paths.js";

export const V65_EVENT_TYPES = [
  "MODE_CHANGED",
  "BUILD_BRIEF_CREATED",
  "BUILD_BRIEF_UPDATED",
  "BUILD_BRIEF_FROZEN",
  "BUILD_STARTED",
  "BUILD_PAUSED",
  "BUILD_RESUMED",
  "BUILD_STOPPED",
  "BUILD_COMPLETED",
  "BUILD_FAILED",
  "TASK_STARTED",
  "TASK_COMPLETED",
  "TASK_VERIFIED",
  "TASK_ACCEPTED",
  "TASK_REJECTED",
  "WORKER_STARTED",
  "WORKER_FINISHED",
  "EVIDENCE_CREATED",
  "RECOVERY_STARTED",
  "RECOVERY_COMPLETED",
  "SESSION_RESTORED",
  "BUDGET_UPDATED",
  "CHAT_MESSAGE",
  "AUTONOMY_PROFILE_CHANGED",
] as const;

export type V65EventType = (typeof V65_EVENT_TYPES)[number];

export interface V65Event {
  event_id: string;
  type: V65EventType;
  timestamp: string;
  session_id?: string;
  execution_id?: string;
  workspace: string;
  payload: Record<string, unknown>;
}

export function appendV65Event(
  workspace: string,
  type: V65EventType,
  payload: Record<string, unknown>,
  opts?: { session_id?: string; execution_id?: string },
): V65Event {
  ensureV65Dirs(workspace);
  const event: V65Event = {
    event_id: randomUUID(),
    type,
    timestamp: new Date().toISOString(),
    session_id: opts?.session_id,
    execution_id: opts?.execution_id,
    workspace,
    payload,
  };
  appendFileSync(eventsPath(workspace), `${JSON.stringify(event)}\n`, "utf8");
  return event;
}

export function readV65Events(
  workspace: string,
  filter?: { type?: V65EventType; execution_id?: string; limit?: number },
): V65Event[] {
  const path = eventsPath(workspace);
  if (!existsSync(path)) return [];
  const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
  let events = lines.map((l) => JSON.parse(l) as V65Event);
  if (filter?.type) events = events.filter((e) => e.type === filter.type);
  if (filter?.execution_id) {
    events = events.filter((e) => e.execution_id === filter.execution_id);
  }
  if (filter?.limit && filter.limit > 0) {
    events = events.slice(-filter.limit);
  }
  return events;
}
