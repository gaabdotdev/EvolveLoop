/**
 * V5.1 M03 — Heartbeat, progress, and budget tracking (minimum viable).
 */

import type {
  AttemptBudget,
  AttemptLifecycleStatus,
  HeartbeatSignal,
  ProgressSnapshot,
} from "./types.js";

export function emptyBudget(partial?: Partial<AttemptBudget>): AttemptBudget {
  return {
    kind: "AttemptBudget",
    time_ms_used: 0,
    tokens_used: 0,
    tool_calls_used: 0,
    retries_used: 0,
    ...partial,
  };
}

export type BudgetExhaustion =
  | { exhausted: false }
  | {
      exhausted: true;
      dimension: "time" | "tokens" | "tool_calls" | "retries";
      message: string;
    };

export function checkBudget(b: AttemptBudget): BudgetExhaustion {
  if (b.time_ms_limit != null && b.time_ms_used >= b.time_ms_limit) {
    return {
      exhausted: true,
      dimension: "time",
      message: `time budget exhausted (${b.time_ms_used}/${b.time_ms_limit} ms)`,
    };
  }
  if (b.token_limit != null && b.tokens_used >= b.token_limit) {
    return {
      exhausted: true,
      dimension: "tokens",
      message: `token budget exhausted (${b.tokens_used}/${b.token_limit})`,
    };
  }
  if (b.tool_call_limit != null && b.tool_calls_used >= b.tool_call_limit) {
    return {
      exhausted: true,
      dimension: "tool_calls",
      message: `tool call budget exhausted (${b.tool_calls_used}/${b.tool_call_limit})`,
    };
  }
  if (b.retry_limit != null && b.retries_used >= b.retry_limit) {
    return {
      exhausted: true,
      dimension: "retries",
      message: `retry budget exhausted (${b.retries_used}/${b.retry_limit})`,
    };
  }
  return { exhausted: false };
}

export function applyHeartbeat(
  budget: AttemptBudget,
  signal: HeartbeatSignal,
  startedAtMs?: number,
): AttemptBudget {
  const next = { ...budget };
  if (startedAtMs != null) {
    next.time_ms_used = Math.max(
      next.time_ms_used,
      Date.parse(signal.at) - startedAtMs,
    );
  }
  return next;
}

export function progressSnapshot(input: {
  attempt_id: string;
  lifecycle: AttemptLifecycleStatus;
  budget: AttemptBudget;
  last_heartbeat_at?: string;
  message?: string;
}): ProgressSnapshot {
  let percent_hint: number | undefined;
  if (input.budget.time_ms_limit && input.budget.time_ms_limit > 0) {
    percent_hint = Math.min(
      99,
      Math.floor((100 * input.budget.time_ms_used) / input.budget.time_ms_limit),
    );
  }
  return {
    kind: "ProgressSnapshot",
    attempt_id: input.attempt_id,
    lifecycle: input.lifecycle,
    last_heartbeat_at: input.last_heartbeat_at,
    budget: input.budget,
    percent_hint,
    message: input.message,
  };
}

export function makeHeartbeat(
  attempt_id: string,
  source: HeartbeatSignal["source"],
  extras?: Partial<HeartbeatSignal>,
): HeartbeatSignal {
  return {
    kind: "HeartbeatSignal",
    attempt_id,
    at: new Date().toISOString(),
    source,
    ...extras,
  };
}
