/**
 * V6.4 native tool loop. The provider is a stub. No network and no paid call.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { BackendExecutionRequest, BackendExecutionResult } from "../../src/v3/backends/types.js";
import { runNativeToolLoop, type NativeTool } from "../../src/v3/closed-loop/tool-loop.js";
import { ExecutionEventLog } from "../../src/v3/command-center/execution-events.js";

function result(partial: Partial<BackendExecutionResult> = {}): BackendExecutionResult {
  return {
    kind: "BackendExecutionResult",
    backend_id: "openrouter",
    execution_kind: "api_runtime",
    status: "ok",
    code: "OK",
    message: "ok",
    text: "",
    stdout: "",
    stderr: "",
    exit_code: null,
    duration_ms: 3,
    tokens_in: 10,
    tokens_out: 4,
    cost_usd: null,
    cost_provenance: "reported",
    limitations: [],
    ...partial,
  };
}

describe("V6.4 native tool loop", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function workspace(): string {
    const dir = mkdtempSync(join(tmpdir(), "v64-tools-"));
    dirs.push(dir);
    return dir;
  }

  function readTool(): NativeTool {
    return {
      name: "read_file",
      description: "Read a file inside the workspace",
      parameters: { type: "object" },
      capability: "filesystem.read",
      permissions: { filesystem: "read" },
      execute: async () => "file-contents",
    };
  }

  it("returns one completion when the model does not call a tool", async () => {
    const seen: string[] = [];
    const loop = await runNativeToolLoop({
      request: { work_id: "w", task_id: "t", prompt: "say hi", workspace_path: workspace() },
      complete: async (req) => {
        seen.push(req.prompt);
        return result({ text: "hi" });
      },
      tools: [],
      workspace: workspace(),
      model_id: "stub",
      provider_id: "openrouter",
    });
    expect(loop.gateway_calls).toBe(1);
    expect(loop.text).toBe("hi");
    expect(loop.tool_trace).toEqual([]);
    expect(seen).toEqual(["say hi"]);
  });

  it("runs tools one at a time and sends the results back", async () => {
    const ws = workspace();
    const order: string[] = [];
    let turn = 0;
    const loop = await runNativeToolLoop({
      request: { work_id: "w", task_id: "t", prompt: "read both", workspace_path: ws },
      complete: async () => {
        turn += 1;
        if (turn === 1) {
          return result({
            text: "calling",
            tool_calls: [
              { id: "a", name: "read_file", arguments_raw: JSON.stringify({ path: "a.txt" }) },
              { id: "b", name: "read_file", arguments_raw: JSON.stringify({ path: "b.txt" }) },
            ],
          });
        }
        return result({ text: "done" });
      },
      tools: [
        {
          ...readTool(),
          execute: async (args) => {
            order.push(String(args.path));
            return `saw ${String(args.path)}`;
          },
        },
      ],
      workspace: ws,
      model_id: "stub",
      provider_id: "openrouter",
    });
    expect(order).toEqual(["a.txt", "b.txt"]);
    expect(loop.text).toBe("done");
    expect(loop.tool_trace.map((entry) => entry.status)).toEqual(["executed", "executed"]);
    expect(loop.gateway_calls).toBe(2);
    const events = new ExecutionEventLog(join(ws, ".evolveloop", "execution-events.jsonl")).replay(0);
    expect(events.map((event) => event.type)).toEqual(["agent.tool.completed", "agent.tool.completed"]);
  });

  it("does not execute incomplete JSON or an unauthorized tool", async () => {
    const ws = workspace();
    let executions = 0;
    const loop = await runNativeToolLoop({
      request: { work_id: "w", task_id: "t", prompt: "try tools", workspace_path: ws },
      complete: async (req: BackendExecutionRequest) => {
        if (!req.prompt.includes("Tool results")) {
          return result({
            tool_calls: [
              { id: "bad", name: "read_file", arguments_raw: "{\"path\":" },
              { id: "shell", name: "run_shell", arguments_raw: "{\"cmd\":\"ls\"}" },
              { id: "ghost", name: "missing", arguments_raw: "{}" },
            ],
          });
        }
        return result({ text: "stopped" });
      },
      tools: [
        readTool(),
        {
          name: "run_shell",
          description: "shell",
          parameters: {},
          capability: "shell.execute",
          permissions: { shell: true },
          execute: async () => {
            executions += 1;
            return "should-not-run";
          },
        },
      ],
      workspace: ws,
      model_id: "stub",
      provider_id: "openrouter",
    });
    expect(executions).toBe(0);
    expect(loop.tool_trace.map((entry) => entry.status)).toEqual([
      "invalid_arguments",
      "rejected",
      "rejected",
    ]);
    expect(loop.text).toBe("stopped");
  });

  it("stops at the iteration cap and keeps a null token null", async () => {
    const ws = workspace();
    const loop = await runNativeToolLoop({
      request: { work_id: "w", task_id: "t", prompt: "loop", workspace_path: ws },
      max_iterations: 2,
      complete: async () =>
        result({
          tokens_in: null,
          tokens_out: null,
          cost_provenance: "UNAVAILABLE",
          tool_calls: [{ id: "a", name: "read_file", arguments_raw: "{\"path\":\"a.txt\"}" }],
        }),
      tools: [readTool()],
      workspace: ws,
      model_id: "stub",
      provider_id: "openrouter",
    });
    expect(loop.code).toBe("TOOL_LOOP_LIMIT");
    expect(loop.gateway_calls).toBe(2);
    expect(loop.tokens_in).toBeNull();
    expect(loop.tokens_out).toBeNull();
    expect(loop.tool_trace).toHaveLength(2);
  });
});
