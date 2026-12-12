import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ExecutionEventLog } from "../../src/v3/command-center/execution-events.js";
import {
  loadCommandCenterSnapshot,
  renderCommandCenterLines,
} from "../../src/v3/command-center/index.js";

describe("V6.3 command center view", () => {
  it("shows an empty execution area instead of invented activity", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "v63-center-"));
    const snapshot = loadCommandCenterSnapshot(dir);
    expect(snapshot.agents).toEqual([]);
    expect(snapshot.events).toEqual([]);
    expect(snapshot.tokens_mso).toBe("indisponível");
    expect(snapshot.eta_label).toBe("ETA unavailable");
    const lines = renderCommandCenterLines({
      snapshot,
      area: "execution",
      density: "full",
      nav: false,
      paletteOpen: false,
      query: "",
      paused: false,
    }).map((line) => line.text);
    expect(lines[0]).toBe("EVOLVELOOP COMMAND CENTER");
    expect(lines.join("\n")).toContain("Nenhum evento persistido");
    expect(lines.join("\n")).not.toMatch(/analyz|thinking|Agent 01/i);
  });

  it("renders a persisted event and hides the monitor command without a socket", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "v63-center-log-"));
    const log = new ExecutionEventLog(path.join(dir, ".evolveloop", "execution-events.jsonl"));
    log.append({
      type: "agent.tool.started",
      summary: "Reading src/products/",
      timestamp: "2026-12-10T20:41:29.000Z",
    });
    const snapshot = loadCommandCenterSnapshot(dir);
    expect(snapshot.events.map((event) => event.summary)).toEqual(["Reading src/products/"]);
    expect(snapshot.runtime_socket).toBe(false);
    const lines = renderCommandCenterLines({
      snapshot,
      area: "execution",
      density: "compact",
      nav: true,
      paletteOpen: true,
      query: "monitor",
      paused: false,
    }).map((line) => line.text);
    expect(lines.join("\n")).toContain("Reading src/products/");
    expect(lines.join("\n")).toContain("Nenhum comando disponível");
  });
});
