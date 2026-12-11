/**
 * Render a timeline from persisted execution events only.
 * An empty log produces no lines. Nothing is invented to fill silence.
 */

import type { ExecutionEvent } from "./execution-events.js";

function clock(timestamp: string): string | null {
  const parsed = new Date(timestamp);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(11, 19);
}

/** One block per event. The clock is omitted when the timestamp is not a real date. */
export function formatTimelineBlock(event: ExecutionEvent): string {
  const stamp = clock(event.timestamp);
  const head = stamp
    ? `${stamp}  ${event.type}`
    : `#${String(event.sequence).padStart(4, "0")}  ${event.type}`;
  const summary = event.summary.replace(/\s+/g, " ").trim();
  return summary ? `${head}\n          ${summary}` : head;
}

export function formatTimeline(events: readonly ExecutionEvent[]): string[] {
  return events.map(formatTimelineBlock);
}

export function formatEventsNdjson(events: readonly ExecutionEvent[]): string {
  return events.map((event) => JSON.stringify(event)).join("\n");
}
