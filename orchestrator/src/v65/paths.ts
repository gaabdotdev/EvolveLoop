/**
 * V6.5 persistence roots under <workspace>/.evolveloop/v65/
 */

import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

export function v65Root(workspace: string): string {
  return join(resolve(workspace), ".evolveloop", "v65");
}

export function ensureV65Dirs(workspace: string): string {
  const root = v65Root(workspace);
  for (const sub of [
    "",
    "chat",
    "briefs",
    "briefs/history",
    "briefs/frozen",
    "checkpoints",
  ]) {
    mkdirSync(sub ? join(root, sub) : root, { recursive: true });
  }
  return root;
}

export function sessionPath(workspace: string): string {
  return join(v65Root(workspace), "session.json");
}

export function briefHeadPath(workspace: string): string {
  return join(v65Root(workspace), "briefs", "head.json");
}

export function briefHistoryPath(workspace: string, version: number): string {
  return join(v65Root(workspace), "briefs", "history", `${version}.json`);
}

export function frozenBriefPath(workspace: string, executionId: string): string {
  return join(v65Root(workspace), "briefs", "frozen", `${executionId}.json`);
}

export function projectContextPath(workspace: string): string {
  return join(v65Root(workspace), "project-context.json");
}

export function evidenceIndexPath(workspace: string): string {
  return join(v65Root(workspace), "evidence-index.json");
}

export function eventsPath(workspace: string): string {
  return join(v65Root(workspace), "events.jsonl");
}

export function chatMessagesPath(workspace: string): string {
  return join(v65Root(workspace), "chat", "messages.jsonl");
}

export function budgetsPath(workspace: string): string {
  return join(v65Root(workspace), "budgets.json");
}

export function checkpointPath(workspace: string, id: string): string {
  return join(v65Root(workspace), "checkpoints", `${id}.json`);
}
