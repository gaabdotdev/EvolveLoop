import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listVerificationCommands } from "../../src/v3/closed-loop/verify-commands.js";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) {
    const d = dirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

describe("V6.5 verification commands for Python projects", () => {
  it("detects pytest via pytest.ini + .venv python", () => {
    const ws = mkdtempSync(join(tmpdir(), "v65-py-"));
    dirs.push(ws);
    writeFileSync(join(ws, "pytest.ini"), "[pytest]\n");
    mkdirSync(join(ws, ".venv", "bin"), { recursive: true });
    writeFileSync(join(ws, ".venv", "bin", "python"), "#!/bin/sh\n", { mode: 0o755 });
    const cmds = listVerificationCommands(ws);
    expect(cmds).toHaveLength(1);
    expect(cmds[0]?.id).toBe("pytest");
    expect(cmds[0]?.argv[0]).toContain(".venv/bin/python");
    expect(cmds[0]?.argv.slice(1)).toEqual(["-m", "pytest"]);
  });

  it("falls back to make check when Makefile has check target", () => {
    const ws = mkdtempSync(join(tmpdir(), "v65-make-"));
    dirs.push(ws);
    writeFileSync(join(ws, "Makefile"), "check:\n\tpytest\n");
    const cmds = listVerificationCommands(ws);
    expect(cmds.map((c) => c.id)).toEqual(["make-check"]);
  });

  it("prefers npm scripts when present", () => {
    const ws = mkdtempSync(join(tmpdir(), "v65-npm-"));
    dirs.push(ws);
    writeFileSync(join(ws, "pytest.ini"), "[pytest]\n");
    writeFileSync(
      join(ws, "package.json"),
      JSON.stringify({ scripts: { test: "node -e process.exit(0)" } }),
    );
    expect(listVerificationCommands(ws).map((c) => c.id)).toEqual(["test"]);
  });
});
