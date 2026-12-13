/**
 * V6.3 — Unified execution event history.
 *
 * StateDB remains the current-state owner (ADR-002 / ADR-003 §2.4).
 * This log is append-only history. It does not mutate runs, policies, or verdicts.
 * The measurement plane remains the telemetry system; this schema is the
 * command-center stream the TUI and monitor clients replay.
 */

import { randomUUID } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { redactSecrets, sanitizeDeep } from "../../evidence/secret-redaction.js";

export const EXECUTION_EVENT_SCHEMA_VERSION = 1 as const;

export const EXECUTION_EVENT_TYPES = [
  "runtime.started",
  "runtime.stopped",
  "runtime.heartbeat",
  "runtime.recovered",
  "run.created",
  "run.started",
  "run.stage.changed",
  "run.paused",
  "run.resumed",
  "run.completed",
  "run.blocked",
  "run.failed",
  "goal.received",
  "goal.validated",
  "goal.rejected",
  "plan.started",
  "plan.created",
  "plan.updated",
  "task.created",
  "task.started",
  "task.completed",
  "task.blocked",
  "agent.created",
  "agent.initializing",
  "agent.status.changed",
  "agent.heartbeat",
  "agent.idle",
  "agent.blocked",
  "agent.completed",
  "agent.failed",
  "agent.cancelled",
  "agent.tool.started",
  "agent.tool.completed",
  "agent.tool.failed",
  "agent.file.read",
  "agent.file.changed",
  "agent.diff.created",
  "provider.request.started",
  "provider.first_token",
  "provider.request.completed",
  "provider.request.failed",
  "docker.container.created",
  "docker.container.started",
  "docker.container.stopped",
  "docker.container.failed",
  "verification.started",
  "verification.completed",
  "verification.failed",
  "recovery.started",
  "recovery.completed",
  "recovery.failed",
  "recovery.no_effect",
  "recovery.strategy_updated",
  "attention.required",
  "approval.requested",
  "approval.accepted",
  "approval.rejected",
  "client.attached",
  "client.detached",
] as const;

export type ExecutionEventType = (typeof EXECUTION_EVENT_TYPES)[number];

const EVENT_TYPE_SET = new Set<string>(EXECUTION_EVENT_TYPES);

/** High-frequency or reconstructable-from-later-state events. Safe to drop under pressure. */
const DISCARDABLE_TYPES = new Set<ExecutionEventType>([
  "runtime.heartbeat",
  "agent.heartbeat",
  "agent.idle",
  "agent.file.read",
]);

export type ExecutionSeverity = "info" | "warning" | "approval" | "critical";

export interface ExecutionEvent {
  event_id: string;
  schema_version: typeof EXECUTION_EVENT_SCHEMA_VERSION;
  sequence: number;
  run_id?: string;
  session_id?: string;
  task_id?: string;
  agent_id?: string;
  parent_agent_id?: string | null;
  timestamp: string;
  monotonic_time_ms: number;
  type: ExecutionEventType;
  stage?: string;
  severity: ExecutionSeverity;
  summary: string;
  metadata?: Record<string, unknown>;
}

export interface ExecutionEventDraft {
  event_id?: string;
  type: ExecutionEventType;
  summary: string;
  severity?: ExecutionSeverity;
  run_id?: string;
  session_id?: string;
  task_id?: string;
  agent_id?: string;
  parent_agent_id?: string | null;
  stage?: string;
  metadata?: Record<string, unknown>;
  timestamp?: string;
  monotonic_time_ms?: number;
}

export type AppendExecutionEventResult =
  | { status: "appended"; event: ExecutionEvent }
  | { status: "duplicate"; event: ExecutionEvent }
  | { status: "dropped"; reason: "backpressure" }
  | { status: "rejected"; reason: string };

export function isExecutionEventType(value: string): value is ExecutionEventType {
  return EVENT_TYPE_SET.has(value);
}

export function isDiscardableExecutionEvent(
  type: ExecutionEventType,
  severity: ExecutionSeverity,
): boolean {
  if (severity === "critical" || severity === "approval") return false;
  return DISCARDABLE_TYPES.has(type);
}

export interface ExecutionEventLogOptions {
  /** Hot index size. Critical events are still appended to disk when this is full. */
  maxRetained?: number;
  /** Dedup window. An id evicted from this window can be appended again. */
  idWindow?: number;
}

const DEFAULT_MAX_RETAINED = 2000;
const DEFAULT_ID_WINDOW = 10_000;

function waitMs(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** One writer at a time for a log file, including writers in other processes. */
function withEventLock<T>(lockPath: string, fn: () => T): T {
  mkdirSync(dirname(lockPath), { recursive: true });
  const deadline = Date.now() + 2000;
  let fd: number | null = null;
  while (Date.now() < deadline) {
    try {
      fd = openSync(lockPath, "wx");
      break;
    } catch {
      try {
        if (Date.now() - statSync(lockPath).mtimeMs > 5000) unlinkSync(lockPath);
      } catch {
        // The lock disappeared between the failed create and the stat.
      }
      waitMs(5);
    }
  }
  if (fd == null) throw new Error("execution_event_lock_timeout");
  try {
    return fn();
  } finally {
    closeSync(fd);
    try {
      unlinkSync(lockPath);
    } catch {
      // Another waiter may already have replaced the lock file.
    }
  }
}

const sharedLogs = new Map<string, ExecutionEventLog>();

/** One log object per resolved path in this process. The file lock covers other processes. */
export function sharedExecutionEventLog(filePath: string): ExecutionEventLog {
  const key = resolve(filePath);
  const existing = sharedLogs.get(key);
  if (existing) return existing;
  const created = new ExecutionEventLog(key);
  sharedLogs.set(key, created);
  return created;
}

export class ExecutionEventLog {
  readonly path: string;
  private nextSequence = 1;
  private corrupt = 0;
  private dropped = 0;
  private readonly maxRetained: number;
  private readonly idWindow: number;
  private readonly retained: ExecutionEvent[] = [];
  private readonly byId = new Map<string, ExecutionEvent>();
  private readonly idOrder: string[] = [];
  private readonly listeners = new Set<(event: ExecutionEvent) => void>();

  constructor(filePath: string, options?: ExecutionEventLogOptions) {
    this.path = filePath;
    this.maxRetained = options?.maxRetained ?? DEFAULT_MAX_RETAINED;
    this.idWindow = Math.max(options?.idWindow ?? DEFAULT_ID_WINDOW, this.maxRetained);
    mkdirSync(dirname(filePath), { recursive: true });
    if (existsSync(filePath)) this.load();
  }

  lastSequence(): number {
    return this.nextSequence - 1;
  }

  /** Live subscribers. Snapshot polling remains a reconciliation fallback. */
  onAppend(listener: (event: ExecutionEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  corruptCount(): number {
    return this.corrupt;
  }

  droppedCount(): number {
    return this.dropped;
  }

  /** Events still held in memory. Disk history can be larger. */
  recent(): ExecutionEvent[] {
    return [...this.retained];
  }

  append(draft: ExecutionEventDraft): AppendExecutionEventResult {
    if (!isExecutionEventType(draft.type)) {
      return { status: "rejected", reason: "unknown_type" };
    }
    const summary = redactSecrets(typeof draft.summary === "string" ? draft.summary : "").trim();
    if (!summary) return { status: "rejected", reason: "empty_summary" };

    const eventId = draft.event_id?.trim() || randomUUID();
    const severity = draft.severity ?? "info";
    const discardable = isDiscardableExecutionEvent(draft.type, severity);

    return withEventLock(`${this.path}.lock`, () => {
      const duplicate = this.syncSequence(eventId);
      if (duplicate) return { status: "duplicate" as const, event: duplicate };
      if (discardable && this.retained.length >= this.maxRetained) {
        this.dropped += 1;
        return { status: "dropped" as const, reason: "backpressure" as const };
      }

      const metadata = draft.metadata
        ? (sanitizeDeep(draft.metadata) as Record<string, unknown>)
        : undefined;
      const event: ExecutionEvent = {
        event_id: eventId,
        schema_version: EXECUTION_EVENT_SCHEMA_VERSION,
        sequence: this.nextSequence,
        timestamp:
          typeof draft.timestamp === "string" && draft.timestamp.trim()
            ? draft.timestamp
            : new Date().toISOString(),
        monotonic_time_ms:
          typeof draft.monotonic_time_ms === "number" && Number.isFinite(draft.monotonic_time_ms)
            ? draft.monotonic_time_ms
            : Math.round(performance.now()),
        type: draft.type,
        severity,
        summary,
      };
      if (draft.run_id) event.run_id = draft.run_id;
      if (draft.session_id) event.session_id = draft.session_id;
      if (draft.task_id) event.task_id = draft.task_id;
      if (draft.agent_id) event.agent_id = draft.agent_id;
      if (draft.parent_agent_id !== undefined) event.parent_agent_id = draft.parent_agent_id;
      if (draft.stage) event.stage = redactSecrets(draft.stage);
      if (metadata && Object.keys(metadata).length > 0) event.metadata = metadata;

      this.nextSequence += 1;
      this.remember(event);
      appendFileSync(this.path, `${JSON.stringify(event)}\n`, "utf8");
      for (const listener of this.listeners) {
        try {
          listener(event);
        } catch {
          // A subscriber cannot roll back a persisted event.
        }
      }
      return { status: "appended" as const, event };
    });
  }

  /**
   * Events with sequence greater than `afterSequence`, in sequence order.
   * Reads the JSONL file so memory eviction does not hide persisted history.
   */
  replay(afterSequence: number): ExecutionEvent[] {
    if (!Number.isInteger(afterSequence) || afterSequence < 0) return [];
    if (!existsSync(this.path)) return [];
    const text = readFileSync(this.path, "utf8");
    const out: ExecutionEvent[] = [];
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      const parsed = parseStoredEvent(line);
      if (!parsed) continue;
      if (parsed.sequence > afterSequence) out.push(parsed);
    }
    out.sort((a, b) => a.sequence - b.sequence);
    return out;
  }

  /** Disk is the sequence source of truth. Returns a stored duplicate of `eventId` when present. */
  private syncSequence(eventId: string): ExecutionEvent | null {
    if (!existsSync(this.path)) {
      this.nextSequence = 1;
      return null;
    }
    const text = readFileSync(this.path, "utf8");
    let max = 0;
    let duplicate: ExecutionEvent | null = null;
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      const parsed = parseStoredEvent(line);
      if (!parsed) continue;
      if (parsed.sequence > max) max = parsed.sequence;
      if (parsed.event_id === eventId) duplicate = parsed;
    }
    this.nextSequence = max + 1;
    return duplicate;
  }

  private load(): void {
    const text = readFileSync(this.path, "utf8");
    let max = 0;
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      const parsed = parseStoredEvent(line);
      if (!parsed) {
        this.corrupt += 1;
        continue;
      }
      if (this.byId.has(parsed.event_id)) continue;
      this.remember(parsed);
      if (parsed.sequence > max) max = parsed.sequence;
    }
    this.nextSequence = max + 1;
  }

  private remember(event: ExecutionEvent): void {
    this.byId.set(event.event_id, event);
    this.idOrder.push(event.event_id);
    while (this.idOrder.length > this.idWindow) {
      const evicted = this.idOrder.shift();
      if (evicted) this.byId.delete(evicted);
    }
    this.retained.push(event);
    while (this.retained.length > this.maxRetained) this.retained.shift();
  }
}

function parseStoredEvent(line: string): ExecutionEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<ExecutionEvent>;
  if (row.schema_version !== EXECUTION_EVENT_SCHEMA_VERSION) return null;
  if (typeof row.event_id !== "string" || !row.event_id) return null;
  if (typeof row.sequence !== "number" || !Number.isInteger(row.sequence) || row.sequence < 1) {
    return null;
  }
  if (typeof row.type !== "string" || !isExecutionEventType(row.type)) return null;
  if (typeof row.summary !== "string" || !row.summary.trim()) return null;
  if (typeof row.timestamp !== "string") return null;
  if (typeof row.monotonic_time_ms !== "number" || !Number.isFinite(row.monotonic_time_ms)) {
    return null;
  }
  if (
    row.severity !== "info" &&
    row.severity !== "warning" &&
    row.severity !== "approval" &&
    row.severity !== "critical"
  ) {
    return null;
  }
  return row as ExecutionEvent;
}
