import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  sharedExecutionEventLog,
  type ExecutionEventDraft,
} from "../command-center/execution-events.js";

export interface RepairHistoryEntry {
  attempt: number;
  signature: string;
  failure_class: string;
  continuation: "logical_resume";
  prompt_path: string;
  at: string;
  outcome?: string;
  strategy?: string;
  workspace_hash_before?: string | null;
  workspace_hash_after?: string | null;
}

function historyPath(workspace: string, sessionId: string): string {
  return join(workspace, ".evolveloop", "repair-history", `${sessionId}.json`);
}

export function loadRepairHistory(workspace: string, sessionId: string): RepairHistoryEntry[] {
  const path = historyPath(workspace, sessionId);
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, "utf-8")) as RepairHistoryEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function appendRepairHistory(
  workspace: string,
  sessionId: string,
  entry: RepairHistoryEntry,
): void {
  const path = historyPath(workspace, sessionId);
  mkdirSync(join(workspace, ".evolveloop", "repair-history"), { recursive: true });
  const current = loadRepairHistory(workspace, sessionId);
  current.push(entry);
  writeFileSync(path, JSON.stringify(current, null, 2), "utf-8");
}

export function writeImmutablePrompt(
  workspace: string,
  sessionId: string,
  attempt: number,
  body: string,
): string {
  const dir = join(workspace, ".evolveloop", "harness-prompts");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${sessionId}-attempt-${attempt}.md`);
  if (!existsSync(file)) writeFileSync(file, body, { encoding: "utf-8", flag: "wx" });
  return file;
}

export function appendLoopEvent(workspace: string, draft: ExecutionEventDraft): void {
  const log = sharedExecutionEventLog(join(workspace, ".evolveloop", "execution-events.jsonl"));
  log.append(draft);
}
