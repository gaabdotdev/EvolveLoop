import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { updateBrief, getOrCreateBrief } from "../../src/v65/build-brief/store.js";
import { provenanced } from "../../src/v65/build-brief/schema.js";
import { startBuild } from "../../src/v65/build-runtime/runtime.js";
import { createAuthorizedBuildExecutor } from "../../src/v65/build-runtime/authorized-bridge.js";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) {
    const d = dirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

describe("V6.5 authorized bridge (dry_run)", () => {
  it("materializes Goal Contract and calls startAuthorizedExecution dry_run", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "v65-bridge-"));
    dirs.push(workspace);
    getOrCreateBrief(workspace, { name: "Demo", objective: "Build a todo API" });
    updateBrief(workspace, {
      architecture: { backend: provenanced("Node", "decision_approved") },
      acceptance_criteria: [
        { id: "AC1", description: "API up", mandatory: true, status: "confirmed" },
      ],
      outstanding_questions: [],
    });

    const result = await startBuild({
      workspace,
      requested_by: "user",
      execute: createAuthorizedBuildExecutor({ dry_run: true }),
    });

    expect(result.ok).toBe(true);
    expect(result.outcome?.status).toBe("running");
    expect(result.frozen_brief_path).toBeTruthy();
  });
});
