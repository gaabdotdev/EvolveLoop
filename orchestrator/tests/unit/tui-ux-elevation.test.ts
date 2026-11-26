import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SPRITE_ACTIVE,
  SPRITE_IDLE,
  SPRITE_ALERT,
  selectMascotSprite,
  resolveMascotPalette,
  colorForMascotChar,
  tokenizeMascotLine,
  MASCOT_COLLAPSE_COLUMNS,
  MASCOT_INLINE_EMBLEM,
} from "../../src/cli/tui/Mascot.js";
import {
  truncateObjective55,
  invariantLedSymbol,
  invariantLedColor,
} from "../../src/cli/tui/HeaderBreadcrumbs.js";
import {
  normalizeGrillChoices,
  CUSTOM_CHOICE_LABEL,
} from "../../src/cli/tui/GrillQuestionSelect.js";
import {
  signingProgressBar,
  SIGNING_WINDOW_MS,
} from "../../src/cli/tui/GoalContractReview.js";
import { formatCollapsedCycleLine } from "../../src/cli/tui/ExecutionLive.js";
import {
  applyAtCompletion,
  extractAtMentionQuery,
  filterAtFiles,
  scanWorkspaceFiles,
} from "../../src/cli/tui/useCommandInput.js";
import { parseSlashCommand } from "../../src/cli/tui/slash-commands.js";

describe("Tardígrado Mascot — 7 lines, 4-density palette & responsive collapse", () => {
  it("each official sprite has exactly 7 lines", () => {
    expect(SPRITE_ACTIVE).toHaveLength(7);
    expect(SPRITE_IDLE).toHaveLength(7);
    expect(SPRITE_ALERT).toHaveLength(7);
  });

  it("maps orchestrator states to the right sprite", () => {
    expect(selectMascotSprite("EXECUTING")).toBe(SPRITE_ACTIVE);
    expect(selectMascotSprite("PLANNING")).toBe(SPRITE_ACTIVE);
    expect(selectMascotSprite("VERIFYING")).toBe(SPRITE_ACTIVE);
    expect(selectMascotSprite("IDLE")).toBe(SPRITE_IDLE);
    expect(selectMascotSprite("GRILLING")).toBe(SPRITE_IDLE);
    expect(selectMascotSprite("CONTRACT_REVIEW")).toBe(SPRITE_IDLE);
    expect(selectMascotSprite("STALE_LOCK")).toBe(SPRITE_ALERT);
    expect(selectMascotSprite("ERROR")).toBe(SPRITE_ALERT);
    expect(selectMascotSprite("RECOVERY")).toBe(SPRITE_ALERT);
  });

  it("uses exact 4-density palette for normal, signed, error, and recovery", () => {
    const normal = resolveMascotPalette("IDLE", false);
    expect(normal).toEqual({
      solid: "#FAFAFA",
      dense: "#71717A",
      medium: "#3F3F46",
      light: "#27272A",
    });
    expect(colorForMascotChar("█", normal)).toBe("#FAFAFA");
    expect(colorForMascotChar("▓", normal)).toBe("#71717A");
    expect(colorForMascotChar("▒", normal)).toBe("#3F3F46");
    expect(colorForMascotChar("░", normal)).toBe("#27272A");

    const signed = resolveMascotPalette("EXECUTING", true);
    expect(signed.solid).toBe("#22C55E");

    const err = resolveMascotPalette("STALE_LOCK", false);
    expect(err).toEqual({
      solid: "#EF4444",
      dense: "#B91C1C",
      medium: "#7F1D1D",
      light: "#450A0A",
    });

    const rec = resolveMascotPalette("RECOVERY", false);
    expect(rec.solid).toBe("#F59E0B");
  });

  it("tokenizes line spans and defines <85 col inline emblem", () => {
    expect(MASCOT_COLLAPSE_COLUMNS).toBe(85);
    expect(MASCOT_INLINE_EMBLEM).toBe("░▒▓█▄ evolveLoop");
    const spans = tokenizeMascotLine("░▒▓█", resolveMascotPalette("IDLE"));
    expect(spans).toHaveLength(4);
  });
});

describe("HeaderBreadcrumbs & Invariant LEDs", () => {
  it("truncates objective to <= 55 chars", () => {
    const long = "A".repeat(70);
    const t = truncateObjective55(long);
    expect(t.length).toBe(55);
    expect(t.endsWith("…")).toBe(true);
  });

  it("maps invariant LED symbols and colors", () => {
    expect(invariantLedSymbol("pending")).toBe("□");
    expect(invariantLedSymbol("verifying")).toBe("▣");
    expect(invariantLedSymbol("passed")).toBe("■");
    expect(invariantLedSymbol("violated")).toBe("✖");
    expect(invariantLedColor("passed")).toBe("#22C55E");
    expect(invariantLedColor("violated")).toBe("#EF4444");
  });
});

describe("Grill-Me opinionative choices & Goal Contract signing", () => {
  it("normalizes up to 3 opinionative choices + fixed 4th [✎] Outro option", () => {
    const choices = normalizeGrillChoices({
      id: "q-1",
      prompt_pt: "Escopo?",
      internal_en: "scope",
      default_answer: "A",
      field: "scope",
      choices: ["Op 1", "Op 2", "Op 3", "Op 4", "Outro..."],
    });
    expect(choices).toHaveLength(4);
    expect(choices[0]).toBe("Op 1");
    expect(choices[2]).toBe("Op 3");
    expect(choices[3]).toBe(CUSTOM_CHOICE_LABEL);
  });

  it("Goal Contract signing progress bar and window", () => {
    expect(SIGNING_WINDOW_MS).toBe(1500);
    expect(signingProgressBar(false)).toBe("[░░░░]");
    expect(signingProgressBar(true)).toBe("[██░░]");
    expect(signingProgressBar(true, true)).toBe("[████]");
  });
});

describe("ExecutionLive collapsed cycle & @file autocomplete & slash commands", () => {
  it("formats collapsed cycle semantic diff line", () => {
    const line = formatCollapsedCycleLine({
      cycle: 1,
      elapsed: "00:14s",
      clarityBefore: 88,
      clarityAfter: 92,
      invariantsPassed: 2,
      invariantsTotal: 3,
    });
    expect(line).toBe(
      "▸ CYCLE 01 [00:14s]  clarity: 88% ──▶ 92% · 2/3 invariantes verdes",
    );
  });

  it("extracts @ query, filters workspace files, and completes @path", () => {
    const dir = mkdtempSync(join(tmpdir(), "el-tui-at-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src", "app.ts"), "");
      writeFileSync(join(dir, "README.md"), "");
      const files = scanWorkspaceFiles(dir);
      expect(files).toContain("src/app.ts");
      expect(extractAtMentionQuery("ver @app")).toBe("app");
      expect(filterAtFiles(files, "app")).toEqual(["src/app.ts"]);
      expect(applyAtCompletion("ver @app", "src/app.ts")).toBe("ver @src/app.ts ");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("parses /contract, /grill, /provider, /cycles", () => {
    expect(parseSlashCommand("/contract")).toEqual({
      kind: "slash",
      command: "contract",
      args: "",
    });
    expect(parseSlashCommand("/grill")).toEqual({
      kind: "slash",
      command: "grill",
      args: "",
    });
    expect(parseSlashCommand("/provider")).toEqual({
      kind: "slash",
      command: "provider",
      args: "",
    });
    expect(parseSlashCommand("/cycles")).toEqual({
      kind: "slash",
      command: "cycles",
      args: "",
    });
  });
});
