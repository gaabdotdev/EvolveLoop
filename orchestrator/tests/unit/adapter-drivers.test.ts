import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { resolveV3DataPaths } from "../../src/v3/paths.js";
import { getAdapterDriver, listAdapterDrivers } from "../../src/v3/adapters/drivers/registry.js";

describe("Adapter drivers", () => {
  it("exposes four drivers; cursor always can_invoke", () => {
    const drivers = listAdapterDrivers();
    expect(drivers).toHaveLength(4);
    expect(getAdapterDriver("cursor").can_invoke).toBe(true);
    // claude/codex/antigravity can_invoke mirrors CLI presence (environment-dependent)
    for (const id of ["claude-code", "codex", "antigravity"] as const) {
      expect(typeof getAdapterDriver(id).can_invoke).toBe("boolean");
    }
  });

  let tmp: string;
  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "drv-"));
  });
  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it("claude-code dry-run writes prompt even when CLI absent (V5.1 M01-E)", async () => {
    const paths = resolveV3DataPaths(tmp);
    const driver = getAdapterDriver("claude-code");
    const result = await driver.invoke(paths, {
      work_id: "w1",
      task_id: "t1",
      provider_mode: "mock",
      note: "continue",
    });
    expect(result.status).toBe("accepted");
    expect(result.code).toBe("DRY_RUN_PROMPT_WRITTEN");
    expect(result.bridge_ref).toBeTruthy();
    const promptFiles = await fs.readdir(
      path.join(paths.root, "harness-prompts", "w1"),
    );
    expect(promptFiles.some((f) => f.endsWith(".md"))).toBe(true);
  });

  it("codex/antigravity dry-run accepted without CLI; real mode blocks when absent", async () => {
    const paths = resolveV3DataPaths(tmp);
    const prev = process.env.EVOLVELOOP_HARNESS_CONSENT;
    process.env.EVOLVELOOP_HARNESS_CONSENT = "true";
    try {
      for (const id of ["codex", "antigravity"] as const) {
        const driver = getAdapterDriver(id);
        const dry = await driver.invoke(paths, {
          work_id: "w1",
          task_id: "t1",
          provider_mode: "mock",
        });
        expect(dry.status).toBe("accepted");
        expect(dry.code).toBe("DRY_RUN_PROMPT_WRITTEN");

        if (driver.can_invoke) continue;
        const real = await driver.invoke(paths, {
          work_id: "w1",
          task_id: "t1",
          provider_mode: "real",
        });
        expect(real.status).toBe("blocked");
        expect(real.code).toBe("CLI_NOT_AVAILABLE");
      }
    } finally {
      if (prev === undefined) delete process.env.EVOLVELOOP_HARNESS_CONSENT;
      else process.env.EVOLVELOOP_HARNESS_CONSENT = prev;
    }
  });

  it("cursor without ir_path fails closed (not accepted)", async () => {
    const paths = resolveV3DataPaths(tmp);
    const result = await getAdapterDriver("cursor").invoke(paths, {
      work_id: "w1",
      task_id: "t1",
    });
    expect(result.status).toBe("failed");
    expect(result.code).toBe("IR_PATH_REQUIRED");
  });
});
