/**
 * Regression: StockFlow attempt 2 was SIGKILLed at 10 min while still writing
 * code, and the piped shell then threw ERR_USE_AFTER_CLOSE.
 */
import { PassThrough } from "node:stream";
import * as readline from "node:readline";
import { describe, expect, it } from "vitest";
import { ask } from "../../src/v3/evolve-shell/repl.js";
import {
  HARNESS_TIMEOUT_DEFAULT_MS,
  HARNESS_TIMEOUT_MAX_MS,
  HARNESS_TIMEOUT_MIN_MS,
  resolveHarnessTimeoutMs,
} from "../../src/v3/evolve-shell/shell-start-execution.js";

describe("resolveHarnessTimeoutMs", () => {
  it("defaults to 45 minutes when unset", () => {
    expect(resolveHarnessTimeoutMs({})).toBe(HARNESS_TIMEOUT_DEFAULT_MS);
    expect(HARNESS_TIMEOUT_DEFAULT_MS).toBe(45 * 60_000);
  });

  it("clamps values that would remove the limit", () => {
    expect(resolveHarnessTimeoutMs({ EVOLVELOOP_HARNESS_TIMEOUT_MS: "0" })).toBe(
      HARNESS_TIMEOUT_MIN_MS,
    );
    expect(
      resolveHarnessTimeoutMs({ EVOLVELOOP_HARNESS_TIMEOUT_MS: "999999999" }),
    ).toBe(HARNESS_TIMEOUT_MAX_MS);
    expect(resolveHarnessTimeoutMs({ EVOLVELOOP_HARNESS_TIMEOUT_MS: "nope" })).toBe(
      HARNESS_TIMEOUT_DEFAULT_MS,
    );
  });

  it("accepts an in-range override", () => {
    expect(resolveHarnessTimeoutMs({ EVOLVELOOP_HARNESS_TIMEOUT_MS: "120000" })).toBe(
      120_000,
    );
  });
});

describe("ask on closed readline", () => {
  it("resolves empty when stdin already ended", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const rl = readline.createInterface({ input, output, terminal: false });
    input.end();
    await new Promise((resolve) => rl.once("close", resolve));
    await expect(ask(rl, "> ")).resolves.toBe("");
  });
});
