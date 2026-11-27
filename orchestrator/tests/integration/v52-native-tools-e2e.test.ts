import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StateDb, defaultStateDbPath } from "../../src/v3/state-db/store.js";
import { startAuthorizedExecution } from "../../src/v3/evolve-shell/shell-start-execution.js";
import type { ModelProvider } from "../../src/v3/model-providers/types.js";
import { buildDeliveryCardView } from "../../src/cli/tui/delivery-card-view.js";
import { gitDiffStat } from "../../src/cli/tui/DeliveryCard.js";
import { classifyExecutionDiagnostic } from "../../src/v3/execution-runner/diagnostics.js";
import {
  deliveryStatusColor,
  deriveDeliveryStatus,
} from "../../src/cli/tui/delivery-status.js";
import { assemblePrompt, parseActionResponse } from "../../src/v3/agent-runtime/context.js";
import { NativeAgentRuntime } from "../../src/v3/agent-runtime/loop.js";
import { OllamaModelProvider } from "../../src/v3/model-providers/ollama.js";
import { ToolBroker, buildWorkspaceAgentTools } from "../../src/v3/tool-broker/index.js";

const tempDirs: string[] = [];

function makeWorkspace(): string {
  const ws = mkdtempSync(join(tmpdir(), "evolveloop-native-tools-"));
  tempDirs.push(ws);
  writeFileSync(
    join(ws, "math.mjs"),
    "export function add(a, b) {\n  return a - b;\n}\n",
    "utf-8",
  );
  writeFileSync(
    join(ws, "math.test.mjs"),
    'import assert from "node:assert/strict";\nimport { add } from "./math.mjs";\nassert.equal(add(2, 3), 5);\nconsole.log("PASS");\n',
    "utf-8",
  );
  const db = new StateDb(defaultStateDbPath(ws));
  try {
    db.saveGoalContract(
      {
        kind: "GoalContract",
        goal_contract_id: "gc-native-tools",
        version: 1,
        objective: "Fix add() in math.mjs and verify with math.test.mjs",
        scope: ["math.mjs"],
        constraints: ["Stay in workspace"],
        criteria: [
          {
            id: "c1",
            description: "node math.test.mjs exits 0",
            mandatory: true,
            verification: { kind: "test" },
          },
        ],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any,
      {
        validated: true,
        mso_confirmed: true,
        skip_structural: true,
      },
    );
  } finally {
    db.close();
  }
  return ws;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try {
      rmSync(d, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
});

describe("V5.2 NativeAgentRuntime + ToolBroker workspace integration", () => {
  it("parses <think> + ```json``` tool_calls to read, edit, run tests, and complete without Cursor", async () => {
    const ws = makeWorkspace();
    let step = 0;
    const seenPrompts: string[] = [];

    const qwenStyleProvider: ModelProvider = {
      provider_id: "ollama",
      locality: "local",
      async healthCheck() {
        return {
          kind: "ModelHealth",
          provider_id: "ollama",
          ok: true,
          code: "OK",
          message: "ready",
          checked_at: new Date().toISOString(),
          limitations: [],
        };
      },
      async invoke(req) {
        seenPrompts.push(req.prompt);
        step++;
        let text: string;
        if (step === 1) {
          text = `<think>Let me inspect math.mjs lines 1-3 first.</think>\n\`\`\`json\n${JSON.stringify({
            type: "tool_call",
            thought: "Read math.mjs",
            tool_name: "read_file",
            tool_args: { path: "math.mjs", start_line: 1, end_line: 3 },
          })}\n\`\`\``;
        } else if (step === 2) {
          text = `<think>Also verify path traversal is rejected if attempted, or edit math.mjs directly.</think>\n\`\`\`json\n${JSON.stringify({
            type: "tool_call",
            thought: "Attempt outside read to verify sandbox boundary",
            tool_name: "read_file",
            tool_args: { path: "../etc/passwd" },
          })}\n\`\`\``;
        } else if (step === 3) {
          text = `<think>Now fix the bug in math.mjs.</think>\n\`\`\`json\n${JSON.stringify({
            type: "tool_call",
            thought: "Fix add implementation",
            tool_name: "edit_file",
            tool_args: {
              path: "math.mjs",
              target: "return a - b;",
              replacement: "return a + b;",
            },
          })}\n\`\`\``;
        } else if (step === 4) {
          text = `<think>Run math.test.mjs to verify.</think>\n\`\`\`json\n${JSON.stringify({
            type: "tool_call",
            thought: "Run test suite",
            tool_name: "run_command",
            tool_args: { command: "node math.test.mjs" },
          })}\n\`\`\``;
        } else {
          text = `<think>Tests passed.</think>\n\`\`\`json\n${JSON.stringify({
            type: "final_answer",
            thought: "Verified fix",
            answer: "Fixed add() in math.mjs and node math.test.mjs passed.",
          })}\n\`\`\``;
        }
        return {
          kind: "ModelInvokeResult",
          provider_id: "ollama",
          status: "ok",
          code: "OK",
          message: "ok",
          text,
          tokens_in: 50,
          tokens_out: 25,
          cost_provenance: "UNAVAILABLE",
          limitations: [],
        };
      },
    };

    const res = await startAuthorizedExecution({
      workspace: ws,
      write: () => {},
      native_provider: qwenStyleProvider,
      external_adapters: [],
      require_workspace_evidence: true,
    });

    expect(res.started).toBe(true);
    expect(res.executor_id).toBe("native_agent_runtime");
    expect(res.executor_kind).toBe("native_runtime");
    expect(res.adapter_status).toBe("ok");
    expect(res.mso_state).toBe("TRUE-FULL-PASS");
    expect(res.verification).toEqual({ command: "node math.test.mjs", exit_code: 0 });
    expect(res.sandbox_used).toBe(false);

    // Prompt includes workspace path and root structure
    expect(seenPrompts[0]).toContain(`workspace: ${ws}`);
    expect(seenPrompts[0]).toContain("math.mjs");
    // Step 2 observation recorded path traversal denial
    expect(seenPrompts[2]).toContain("Access denied");
    // Step 4 observation recorded passing test output
    expect(seenPrompts[4]).toContain("PASS");
    // File was actually edited on disk
    expect(readFileSync(join(ws, "math.mjs"), "utf-8")).toContain("return a + b;");
  });

  it("refuses empty ok without workspace changes and renders full DeliveryCard diagnostics", async () => {
    const ws = makeWorkspace();
    const proseOnlyProvider: ModelProvider = {
      provider_id: "ollama",
      locality: "local",
      async healthCheck() {
        return {
          kind: "ModelHealth",
          provider_id: "ollama",
          ok: true,
          code: "OK",
          message: "ready",
          checked_at: new Date().toISOString(),
          limitations: [],
        };
      },
      async invoke() {
        return {
          kind: "ModelInvokeResult",
          provider_id: "ollama",
          status: "ok",
          code: "OK",
          message: "ok",
          text: "<think>Just chatting</think>I would edit math.mjs if I could.",
          tokens_in: 20,
          tokens_out: 10,
          cost_provenance: "UNAVAILABLE",
          limitations: [],
        };
      },
    };

    const res = await startAuthorizedExecution({
      workspace: ws,
      write: () => {},
      native_provider: proseOnlyProvider,
      external_adapters: [],
      require_workspace_evidence: true,
    });

    expect(res.mso_state).toBe("BLOCKED");
    expect(res.diagnostic_reason).toContain("NO_WORKSPACE_CHANGES");
    expect(res.diagnostic_detail).toContain("I would edit math.mjs");
    expect(res.sandbox_used).toBe(false);

    const status = deriveDeliveryStatus({
      kick_started: res.started,
      mso_state: res.mso_state,
      adapter_status: res.adapter_status,
      message_pt: res.message_pt,
    });
    expect(status).toBe("BLOCKED");

    const card = buildDeliveryCardView({
      status,
      diff_stat: "(sem alterações)",
      executor_id: res.executor_id,
      executor_kind: res.executor_kind,
      diagnostic_reason: res.diagnostic_reason,
      diagnostic_detail: res.diagnostic_detail,
    });
    expect(card.executor_line).toContain("native_agent_runtime");
    expect(card.reason_line).toContain("NO_WORKSPACE_CHANGES");
    expect(card.detail_lines?.join("\n")).toContain("I would edit math.mjs");
  });

  it("classifies native provider AbortError as TIMEOUT with provider, model, and timeout_ms in diagnostic_detail", async () => {
    const ws = makeWorkspace();
    const abortingProvider: ModelProvider = {
      provider_id: "ollama",
      locality: "local",
      async healthCheck() {
        return {
          kind: "ModelHealth",
          provider_id: "ollama",
          ok: true,
          code: "OK",
          message: "ready",
          model: "qwen3:8b",
          base_url: "http://127.0.0.1:11434",
          checked_at: new Date().toISOString(),
          limitations: [],
        };
      },
      async invoke(req) {
        return {
          kind: "ModelInvokeResult",
          provider_id: "ollama",
          status: "failed",
          code: "TIMEOUT",
          message: `ollama (qwen3:8b) em http://127.0.0.1:11434 excedeu timeout de ${req.timeout_ms}ms`,
          model: "qwen3:8b",
          cost_provenance: "UNAVAILABLE",
          limitations: [],
        };
      },
    };

    const res = await startAuthorizedExecution({
      workspace: ws,
      write: () => {},
      native_provider: abortingProvider,
      external_adapters: [],
    });

    expect(res.mso_state).toBe("BLOCKED");
    expect(res.adapter_status).toBe("timeout");
    expect(res.diagnostic_reason).toBe("TIMEOUT");
    expect(res.diagnostic_detail).toContain("ollama");
    expect(res.diagnostic_detail).toContain("qwen3:8b");
    expect(res.diagnostic_detail).toContain("180000ms");
  });

  it("supports list_files and filesystem.list alias via ToolBroker, recovers from turn-1 error JSON, and parses {name, arguments}", async () => {
    const ws = makeWorkspace();
    const broker = new ToolBroker({ workspace_root: ws });
    const tools = buildWorkspaceAgentTools(broker);

    // Parser accepts {"name": "list_files", "arguments": {}} without explicit type
    const parsedAlias = parseActionResponse('{"name": "list_files", "arguments": {}}');
    expect(parsedAlias.type).toBe("tool_call");
    expect(parsedAlias.tool_name).toBe("list_files");
    expect(parsedAlias.tool_args).toEqual({});

    let turn = 0;
    const seenPrompts: string[] = [];
    const recoveringProvider: ModelProvider = {
      provider_id: "ollama",
      locality: "local",
      async healthCheck() {
        return {
          kind: "ModelHealth",
          provider_id: "ollama",
          ok: true,
          code: "OK",
          message: "ready",
          model: "qwen3:8b",
          checked_at: new Date().toISOString(),
          limitations: [],
        };
      },
      async invoke(req) {
        seenPrompts.push(req.prompt);
        turn++;
        let text: string;
        if (turn === 1) {
          // Turn 1: model emits an error JSON object -> loop must inject corrective feedback, not exit
          text = '{"error": "confused"}';
        } else if (turn === 2) {
          // Turn 2: model uses full alias "filesystem.list" via {"name", "arguments"}
          text = '{"name": "filesystem.list", "arguments": {}}';
        } else if (turn === 3) {
          // Turn 3: model uses canonical "list_files"
          text = '{"tool_name": "list_files", "tool_args": {}}';
        } else {
          text = '{"type": "final_answer", "thought": "done", "answer": "listed files"}';
        }
        return {
          kind: "ModelInvokeResult",
          provider_id: "ollama",
          status: "ok",
          code: "OK",
          message: "ok",
          model: "qwen3:8b",
          text,
          tokens_in: 100,
          tokens_out: 20,
          cost_provenance: "UNAVAILABLE",
          limitations: [],
        };
      },
    };

    const runtime = new NativeAgentRuntime();
    const loopRes = await runtime.executeTask("List workspace files", {
      work_id: "w-alias",
      task_id: "t-alias",
      model_provider: recoveringProvider,
      tools,
    });

    expect(loopRes.ok).toBe(true);
    expect(loopRes.total_iterations).toBe(4);
    expect(loopRes.total_tool_calls).toBe(2);
    expect(loopRes.tokens_in).toBe(400);
    expect(loopRes.tokens_out).toBe(80);
    // Turn 2 prompt received corrective feedback with available_tools
    expect(seenPrompts[1]).toContain("INVALID_ACTION_FORMAT");
    expect(seenPrompts[1]).toContain("list_files");
    // Turn 3 & 4 prompts received actual file list (no "Tool not found in registry")
    expect(seenPrompts[2]).toContain("math.mjs");
    expect(seenPrompts[3]).toContain("math.mjs");
    expect(seenPrompts.join("\n")).not.toContain("not found in registry");
  });

  it("captures prompt_eval_count and eval_count from Ollama done:true streaming chunk", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/api/tags")) {
        return new Response(JSON.stringify({ models: [{ name: "qwen3:8b" }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      const ndjson = [
        JSON.stringify({ response: '{"type":"final_answer",', done: false }),
        JSON.stringify({ response: '"answer":"ok"}', done: false }),
        JSON.stringify({ response: "", done: true, prompt_eval_count: 321, eval_count: 45 }),
      ].join("\n") + "\n";
      return new Response(ndjson, {
        status: 200,
        headers: { "content-type": "application/x-ndjson" },
      });
    }) as typeof fetch;

    try {
      const provider = new OllamaModelProvider({ baseUrl: "http://127.0.0.1:11434", model: "qwen3:8b" });
      const res = await provider.invoke({ prompt: "hi" });
      expect(res.status).toBe("ok");
      expect(res.tokens_in).toBe(321);
      expect(res.tokens_out).toBe(45);
      expect(res.text).toBe('{"type":"final_answer","answer":"ok"}');

      const card = buildDeliveryCardView({
        status: "UNVERIFIED",
        diff_stat: "(sem alterações)",
        tokens_workers: (res.tokens_in ?? 0) + (res.tokens_out ?? 0),
      });
      expect(card.tokens_line).toContain("366 (reported)");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("sends options.num_ctx and resolved model in OllamaModelProvider", async () => {
    const originalFetch = globalThis.fetch;
    let capturedBody: Record<string, unknown> | null = null;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/api/tags")) {
        return new Response(JSON.stringify({ models: [{ name: "qwen3:8b" }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(
        JSON.stringify({ response: "ok", done: true, prompt_eval_count: 10, eval_count: 2 }) + "\n",
        { status: 200, headers: { "content-type": "application/x-ndjson" } },
      );
    }) as typeof fetch;

    try {
      const provider = new OllamaModelProvider({ baseUrl: "http://127.0.0.1:11434", model: "qwen3:8b" });
      const res = await provider.invoke({ prompt: "hello" });
      expect(res.model).toBe("qwen3:8b");
      expect((capturedBody as { options?: { num_ctx?: number } } | null)?.options?.num_ctx).toBe(16384);
      expect((capturedBody as { think?: boolean } | null)?.think).toBe(false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("truncates giant observations and compacts older history in assemblePrompt", () => {
    const huge = "x".repeat(9000);
    const steps = Array.from({ length: 6 }, (_, i) => ({
      step_number: i + 1,
      thought: `step ${i + 1}`,
      action: { type: "tool_call" as const, tool_name: "read_file", tool_args: { path: `f${i}.ts` } },
      observation: { content: i === 5 ? huge : `short-obs-${i}-${"y".repeat(300)}` },
      duration_ms: 10,
      timestamp: new Date().toISOString(),
    }));

    const prompt = assemblePrompt({
      task_description: "Test truncation",
      steps,
    });

    expect(prompt).toContain("[truncado: use start_line/end_line ou filtre o caminho]");
    expect(prompt).toContain("[compactado]");
    expect(prompt.length).toBeLessThan(12_000);
  });

  it("aborts immediately after 3 consecutive noops with MALFORMED_MODEL_OUTPUT and raw sample", async () => {
    const ws = makeWorkspace();
    let calls = 0;
    const brokenProvider: ModelProvider = {
      provider_id: "ollama",
      locality: "local",
      async healthCheck() {
        return {
          kind: "ModelHealth",
          provider_id: "ollama",
          ok: true,
          code: "OK",
          message: "ready",
          model: "qwen3:8b",
          checked_at: new Date().toISOString(),
          limitations: [],
        };
      },
      async invoke() {
        calls++;
        return {
          kind: "ModelInvokeResult",
          provider_id: "ollama",
          status: "ok",
          code: "OK",
          message: "ok",
          model: "qwen3:8b",
          text: `{broken json turn ${calls}`,
          tokens_in: 50,
          tokens_out: 10,
          cost_provenance: "UNAVAILABLE",
          limitations: [],
        };
      },
    };

    const logs: string[] = [];
    const phases: boolean[] = [];
    const res = await startAuthorizedExecution({
      workspace: ws,
      write: (l) => logs.push(l),
      native_provider: brokenProvider,
      external_adapters: [],
      onPhaseChange: (p) => phases.push(p.sandbox_used),
    });

    expect(calls).toBe(3);
    expect(phases).toEqual([false]);
    expect(res.mso_state).toBe("BLOCKED");
    expect(res.diagnostic_reason).toBe("MALFORMED_MODEL_OUTPUT");
    expect(res.diagnostic_detail).toContain("qwen3:8b");
    expect(res.diagnostic_detail).toContain("{broken json turn 3");
    expect(logs.some((l) => l.includes("[turn 1] noop"))).toBe(true);
  });

  it("rejects final_answer after write_file without run_command and passes only after run_command exitCode=0, populating DeliveryCard Verificação", async () => {
    const ws = makeWorkspace();
    let step = 0;
    const seenPrompts: string[] = [];

    const prematureFinishProvider: ModelProvider = {
      provider_id: "ollama",
      locality: "local",
      async healthCheck() {
        return {
          kind: "ModelHealth",
          provider_id: "ollama",
          ok: true,
          code: "OK",
          message: "ready",
          model: "qwen3:8b",
          checked_at: new Date().toISOString(),
          limitations: [],
        };
      },
      async invoke(req) {
        seenPrompts.push(req.prompt);
        step++;
        let text: string;
        if (step === 1) {
          text = JSON.stringify({
            type: "tool_call",
            thought: "Write helper file",
            tool_name: "write_file",
            tool_args: {
              path: "math.mjs",
              content: "export function add(a, b) {\n  return a + b;\n}\n",
            },
          });
        } else if (step === 2) {
          // Premature final_answer right after write_file without run_command
          text = JSON.stringify({
            type: "final_answer",
            thought: "Done writing",
            answer: "Wrote math.mjs",
          });
        } else if (step === 3) {
          text = JSON.stringify({
            type: "tool_call",
            thought: "Run verification test after rejection",
            tool_name: "run_command",
            tool_args: { command: "node math.test.mjs" },
          });
        } else {
          text = JSON.stringify({
            type: "final_answer",
            thought: "Verified",
            answer: "Verified math.mjs with node math.test.mjs",
          });
        }
        return {
          kind: "ModelInvokeResult",
          provider_id: "ollama",
          status: "ok",
          code: "OK",
          message: "ok",
          model: "qwen3:8b",
          text,
          tokens_in: 60,
          tokens_out: 20,
          cost_provenance: "UNAVAILABLE",
          limitations: [],
        };
      },
    };

    const res = await startAuthorizedExecution({
      workspace: ws,
      write: () => {},
      native_provider: prematureFinishProvider,
      external_adapters: [],
      require_workspace_evidence: true,
    });

    // Must have been rejected at step 2 with VERIFICATION_REQUIRED before running step 3
    expect(seenPrompts[2]).toContain("VERIFICATION_REQUIRED");
    expect(res.mso_state).toBe("TRUE-FULL-PASS");
    expect(res.verification).toEqual({ command: "node math.test.mjs", exit_code: 0 });

    const status = deriveDeliveryStatus({
      kick_started: res.started,
      mso_state: res.mso_state,
      adapter_status: res.adapter_status,
      verification: res.verification,
    });
    expect(status).toBe("PASS");

    const card = buildDeliveryCardView({
      status,
      diff_stat: "math.mjs | 2 +-",
      verification: res.verification,
      tokens_workers: (res.tokens_in ?? 0) + (res.tokens_out ?? 0),
    });
    expect(card.verification_line).toBe("Verificação: node math.test.mjs (exit 0)");
    expect(deliveryStatusColor("UNVERIFIED")).toBe("yellow");
  });

  it("does not misclassify test_rate_limit.py as RATE_LIMITED", () => {
    const diag = classifyExecutionDiagnostic({
      status: "failed",
      code: "MAX_ITERATIONS_EXCEEDED",
      stderr: "Error in tests/test_rate_limit.py: AssertionError at line 12",
    });
    expect(diag.root_cause_code).not.toBe("RATE_LIMITED");
  });

  it("includes untracked files in gitDiffStat for new git repos", async () => {
    const { spawnSync } = await import("node:child_process");
    const ws = makeWorkspace();
    spawnSync("git", ["init"], { cwd: ws });
    spawnSync("git", ["config", "user.email", "qa@example.com"], { cwd: ws });
    spawnSync("git", ["config", "user.name", "QA"], { cwd: ws });
    spawnSync("git", ["add", "math.mjs", "math.test.mjs"], { cwd: ws });
    spawnSync("git", ["commit", "-m", "init"], { cwd: ws });

    writeFileSync(join(ws, "api_rate_limit.py"), "# new file\n", "utf-8");
    const stat = gitDiffStat(ws);
    expect(stat).toContain("api_rate_limit.py (untracked)");
    expect(stat).not.toBe("(sem alterações)");
  });

  it("normalizes list_files({ path: '/' }) to workspace root and gives clear message for outside paths", async () => {
    const ws = makeWorkspace();
    const broker = new ToolBroker({ workspace_root: ws });
    const tools = buildWorkspaceAgentTools(broker);
    const listTool = tools.find((t) => t.name === "list_files")!;

    const rootRes = (await listTool.execute(
      { path: "/" },
      { work_id: "w-1", task_id: "t-1", principal_id: "agent" },
    )) as { count: number; files: string[] };
    expect(rootRes.files).toContain("math.mjs");

    const errRes = (await listTool.execute(
      { path: "../outside" },
      { work_id: "w-1", task_id: "t-1", principal_id: "agent" },
    )) as { error?: string; message?: string };
    expect(errRes.error).toBe("EXECUTION_ERROR");
    expect(errRes.message).toContain("relative to the workspace");
  });
});
