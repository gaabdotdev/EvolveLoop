/**
 * V5.1 M09A — Append-only allow/deny decision registry (in-memory + optional sink).
 */

import type { DecisionLogEntry, InvokeAuthorityDecision } from "./types.js";

export type DecisionLogSink = (entry: DecisionLogEntry) => void;

let seq = 0;

function nextDecisionId(): string {
  seq += 1;
  return `inv-dec-${Date.now().toString(36)}-${seq}`;
}

export function allocateDecisionId(): string {
  return nextDecisionId();
}

/**
 * In-memory decision log. Does not persist secrets — only decision metadata.
 */
export class InvokeDecisionLog {
  private readonly entries: DecisionLogEntry[] = [];
  private readonly sink?: DecisionLogSink;

  constructor(opts?: { sink?: DecisionLogSink }) {
    this.sink = opts?.sink;
  }

  record(decision: InvokeAuthorityDecision): DecisionLogEntry {
    const entry: DecisionLogEntry = {
      ...decision,
      logged_at: new Date().toISOString(),
    };
    this.entries.push(entry);
    this.sink?.(entry);
    return entry;
  }

  list(filter?: {
    work_id?: string;
    verdict?: "allow" | "deny";
    action?: string;
  }): DecisionLogEntry[] {
    let out = [...this.entries];
    if (filter?.work_id) {
      out = out.filter((e) => e.work.work_id === filter.work_id);
    }
    if (filter?.verdict) {
      out = out.filter((e) => e.verdict === filter.verdict);
    }
    if (filter?.action) {
      out = out.filter((e) => e.action === filter.action);
    }
    return out;
  }

  clear(): void {
    this.entries.length = 0;
  }

  get size(): number {
    return this.entries.length;
  }
}

/** Process-wide default log for invoke authority (tests may replace via setDefaultDecisionLog). */
let defaultLog = new InvokeDecisionLog();

export function getDefaultDecisionLog(): InvokeDecisionLog {
  return defaultLog;
}

export function setDefaultDecisionLog(log: InvokeDecisionLog): void {
  defaultLog = log;
}

export function resetDefaultDecisionLog(): void {
  defaultLog = new InvokeDecisionLog();
}
