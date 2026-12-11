import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ETA_UNAVAILABLE,
  ExecutionEventLog,
  classifyAttention,
  estimateEta,
  filterPalette,
  formatTimeline,
  resolveTerminalDensity,
} from "../../src/v3/command-center/index.js";

function tempLog(name: string, opts?: { maxRetained?: number }): ExecutionEventLog {
  const dir = mkdtempSync(path.join(tmpdir(), "v63-events-"));
  return new ExecutionEventLog(path.join(dir, name), opts);
}

describe("V6.3 execution event log", () => {
  it("assigns sequence ids independent of timestamps and replays after a cursor", () => {
    const log = tempLog("events.jsonl");
    const later = log.append({
      type: "run.started",
      summary: "run started",
      timestamp: "2030-01-01T00:00:00.000Z",
      monotonic_time_ms: 50,
    });
    const earlier = log.append({
      type: "goal.received",
      summary: "goal received",
      timestamp: "2020-01-01T00:00:00.000Z",
      monotonic_time_ms: 10,
    });
    expect(later.status).toBe("appended");
    expect(earlier.status).toBe("appended");
    if (later.status !== "appended" || earlier.status !== "appended") return;
    expect(later.event.sequence).toBe(1);
    expect(earlier.event.sequence).toBe(2);
    const replay = log.replay(1);
    expect(replay.map((event) => event.type)).toEqual(["goal.received"]);
    expect(log.replay(0).map((event) => event.sequence)).toEqual([1, 2]);
  });

  it("dedups by event id and skips corrupt lines", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "v63-corrupt-"));
    const file = path.join(dir, "events.jsonl");
    writeFileSync(file, "not-json\n", "utf8");
    const log = new ExecutionEventLog(file);
    expect(log.corruptCount()).toBe(1);
    const first = log.append({
      event_id: "evt-1",
      type: "task.completed",
      summary: "task completed",
    });
    const second = log.append({
      event_id: "evt-1",
      type: "task.completed",
      summary: "task completed again",
    });
    expect(first.status).toBe("appended");
    expect(second.status).toBe("duplicate");
    expect(log.lastSequence()).toBe(1);
    expect(log.replay(0)).toHaveLength(1);
  });

  it("drops discardable events under backpressure and keeps critical ones on disk", () => {
    const log = tempLog("pressure.jsonl", { maxRetained: 2 });
    expect(
      log.append({ type: "agent.heartbeat", summary: "beat 1" }).status,
    ).toBe("appended");
    expect(
      log.append({ type: "agent.heartbeat", summary: "beat 2" }).status,
    ).toBe("appended");
    expect(
      log.append({ type: "agent.heartbeat", summary: "beat 3" }).status,
    ).toBe("dropped");
    const failed = log.append({
      type: "run.failed",
      summary: "run failed",
      severity: "critical",
    });
    expect(failed.status).toBe("appended");
    expect(log.droppedCount()).toBe(1);
    expect(log.recent()).toHaveLength(2);
    expect(log.replay(0).map((event) => event.summary)).toEqual([
      "beat 1",
      "beat 2",
      "run failed",
    ]);
  });

  it("redacts secrets in the summary before persistence", () => {
    const log = tempLog("secrets.jsonl");
    log.append({
      type: "agent.tool.completed",
      summary: "tool saw ghp_abcdefghijklmnopqrstuvwxyz",
    });
    const raw = readFileSync(log.path, "utf8");
    expect(raw).not.toContain("ghp_");
    expect(raw).toContain("[REDACTED_SECRET]");
  });

  it("keeps sequence order across thousands of critical events without growing the hot index", () => {
    const log = tempLog("bulk.jsonl", { maxRetained: 50 });
    for (let i = 0; i < 3000; i += 1) {
      const result = log.append({
        type: "task.created",
        summary: `task ${i}`,
      });
      expect(result.status).toBe("appended");
    }
    expect(log.recent()).toHaveLength(50);
    const replay = log.replay(2990);
    expect(replay.map((event) => event.sequence)).toEqual([
      2991, 2992, 2993, 2994, 2995, 2996, 2997, 2998, 2999, 3000,
    ]);
    expect(log.replay(0)).toHaveLength(3000);
  });
});

describe("V6.3 command center projections", () => {
  it("renders only real events", () => {
    expect(formatTimeline([])).toEqual([]);
    const log = tempLog("timeline.jsonl");
    const appended = log.append({
      type: "agent.tool.started",
      summary: "Reading src/products/",
      timestamp: "2026-12-10T20:41:29.000Z",
    });
    expect(appended.status).toBe("appended");
    if (appended.status !== "appended") return;
    const lines = formatTimeline([appended.event]);
    expect(lines).toEqual(["20:41:29  agent.tool.started\n          Reading src/products/"]);
    expect(lines.join("\n")).not.toMatch(/analyz|thinking|spinner/i);
  });

  it("refuses an ETA without observed completed, total, and elapsed", () => {
    expect(estimateEta({}).label).toBe(ETA_UNAVAILABLE);
    expect(estimateEta({ completed: 0, total: 10, elapsed_ms: 1000 }).label).toBe(
      ETA_UNAVAILABLE,
    );
    const estimate = estimateEta({ completed: 4, total: 10, elapsed_ms: 1000 });
    expect(estimate.confidence).toBe("low");
    expect(estimate.remaining_ms).toBe(1500);
    expect(estimate.low_ms).toBe(750);
    expect(estimate.high_ms).toBe(3000);
  });

  it("classifies attention from the event and hides unavailable palette commands", () => {
    expect(classifyAttention({ type: "approval.requested", severity: "info" })).toBe(
      "approval",
    );
    expect(classifyAttention({ type: "run.failed", severity: "info" })).toBe("critical");
    expect(classifyAttention({ type: "agent.blocked", severity: "info" })).toBe("warning");
    expect(classifyAttention({ type: "run.started", severity: "info" })).toBe("informative");
    const visible = filterPalette(
      [
        { id: "inspect", label: "Inspect Agent 02", available: true },
        { id: "pause", label: "Pause execution", available: false },
        { id: "diff", label: "Open current diff", available: true },
      ],
      "agent",
    );
    expect(visible.map((item) => item.id)).toEqual(["inspect"]);
  });

  it("chooses density from the terminal size and honors an explicit override", () => {
    expect(resolveTerminalDensity(100, 40)).toBe("full");
    expect(resolveTerminalDensity(60, 20)).toBe("compact");
    expect(resolveTerminalDensity(30, 20)).toBe("minimal");
    expect(resolveTerminalDensity(100, 40, "minimal")).toBe("minimal");
  });
});
