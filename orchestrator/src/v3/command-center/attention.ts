/**
 * Classify an execution event for the attention center.
 * The class is derived from the event type and severity already recorded.
 */

import type { ExecutionEvent, ExecutionSeverity } from "./execution-events.js";

export type AttentionClass = "informative" | "warning" | "approval" | "critical";

export function classifyAttention(
  event: Pick<ExecutionEvent, "type" | "severity">,
): AttentionClass {
  if (event.type.startsWith("approval.") || event.severity === "approval") return "approval";
  if (
    event.severity === "critical" ||
    event.type === "attention.required" ||
    event.type === "run.blocked" ||
    event.type === "run.failed" ||
    event.type.endsWith(".failed")
  ) {
    return "critical";
  }
  if (
    event.severity === "warning" ||
    event.type === "agent.blocked" ||
    event.type === "task.blocked"
  ) {
    return "warning";
  }
  return "informative";
}

export function attentionLabel(severity: ExecutionSeverity, kind: AttentionClass): string {
  if (kind === "approval") return "approval";
  if (kind === "critical") return "critical";
  if (kind === "warning") return "warning";
  return severity === "info" ? "info" : kind;
}
