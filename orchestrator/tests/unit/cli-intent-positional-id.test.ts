/**
 * Regression: multiline `evolve intent --text` must not become goal_contract_id.
 * enrichArgsWithPositional used argv[4] even when argv[3] was a flag.
 */
import { describe, expect, it } from "vitest";
import { enrichArgsWithPositional } from "../../src/cli/agents-surface.js";

const OBJECTIVE = `# Projeto: StockFlow

Desenvolva um sistema de gerenciamento de estoque voltado para pequenos comércios.`;

describe("enrichArgsWithPositional", () => {
  it("does not treat --text value as positional id", () => {
    const argv = [
      "node",
      "evolve.js",
      "intent",
      "--text",
      OBJECTIVE,
      "--workspace",
      "/tmp/stockflow",
      "--confirm-mso",
      "true",
    ];
    const parsed = {
      group: "intent",
      command: "help",
      text: OBJECTIVE,
      workspace: "/tmp/stockflow",
      "confirm-mso": "true",
    };
    const enriched = enrichArgsWithPositional(argv, parsed);
    expect(enriched.id).toBeUndefined();
    expect(enriched.text).toBe(OBJECTIVE);
  });

  it("still captures a subcommand positional id", () => {
    const argv = ["node", "evolve.js", "agents", "inspect", "agent-123"];
    const enriched = enrichArgsWithPositional(argv, {
      group: "agents",
      command: "inspect",
    });
    expect(enriched.id).toBe("agent-123");
  });

  it("does not capture a flag that follows the subcommand", () => {
    const argv = ["node", "evolve.js", "agents", "logs", "--json"];
    const enriched = enrichArgsWithPositional(argv, {
      group: "agents",
      command: "logs",
      json: "true",
    });
    expect(enriched.id).toBeUndefined();
  });
});
