/**
 * V5.1 M03 — Attempt lifecycle state machine (canonical transitions).
 * Work/Task status must not be a mechanical copy of Attempt lifecycle.
 */

import type { AttemptLifecycleStatus } from "./types.js";
import { TERMINAL_LIFECYCLE } from "./types.js";

const ALLOWED: Record<AttemptLifecycleStatus, readonly AttemptLifecycleStatus[]> = {
  CREATED: ["PREPARING", "CANCELLED", "FAILED"],
  PREPARING: ["RUNNING", "CANCELLED", "FAILED", "UNKNOWN"],
  RUNNING: [
    "PAUSE_REQUESTED",
    "CANCEL_REQUESTED",
    "SUCCEEDED",
    "FAILED",
    "TIMED_OUT",
    "INTERRUPTED",
    "UNKNOWN",
  ],
  PAUSE_REQUESTED: ["PAUSED", "RUNNING", "CANCEL_REQUESTED", "FAILED", "INTERRUPTED"],
  PAUSED: ["RUNNING", "CANCEL_REQUESTED", "CANCELLED", "RECOVERY_REQUIRED"],
  CANCEL_REQUESTED: ["CANCELLED", "FAILED", "INTERRUPTED", "RUNNING"],
  CANCELLED: [],
  SUCCEEDED: [],
  FAILED: ["RECOVERY_REQUIRED"],
  TIMED_OUT: ["RECOVERY_REQUIRED"],
  INTERRUPTED: ["RECOVERY_REQUIRED", "UNKNOWN"],
  UNKNOWN: ["RECOVERY_REQUIRED", "RUNNING", "FAILED", "CANCELLED"],
  RECOVERY_REQUIRED: ["PREPARING", "RUNNING", "FAILED", "CANCELLED"],
};

export function isTerminalLifecycle(s: AttemptLifecycleStatus): boolean {
  return TERMINAL_LIFECYCLE.has(s);
}

export function canTransition(
  from: AttemptLifecycleStatus,
  to: AttemptLifecycleStatus,
): boolean {
  if (from === to) return true;
  return ALLOWED[from].includes(to);
}

export type TransitionResult =
  | { ok: true; from: AttemptLifecycleStatus; to: AttemptLifecycleStatus }
  | {
      ok: false;
      from: AttemptLifecycleStatus;
      to: AttemptLifecycleStatus;
      code: "illegal_transition";
      message: string;
    };

export function transitionLifecycle(
  from: AttemptLifecycleStatus,
  to: AttemptLifecycleStatus,
): TransitionResult {
  if (!canTransition(from, to)) {
    return {
      ok: false,
      from,
      to,
      code: "illegal_transition",
      message: `cannot transition Attempt ${from} → ${to}`,
    };
  }
  return { ok: true, from, to };
}

/** Legal next states for inspection / docs. */
export function legalNextStates(
  from: AttemptLifecycleStatus,
): readonly AttemptLifecycleStatus[] {
  return ALLOWED[from];
}
