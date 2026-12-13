import { describe, expect, it } from "vitest";
import { OllamaOrchestratorBackend } from "../../src/v3/backends/ollama-backend.js";
import { createDefaultBackendRegistry } from "../../src/v3/backends/registry.js";
import { specialistWorkerPrompt } from "../../src/v3/specialists/bind-team.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("ollama orchestrator backend", () => {
  it("is registered beside the other backends and does not replace them", () => {
    const ids = createDefaultBackendRegistry({ env: {} }).listIds();
    expect(ids).toContain("ollama");
    expect(ids).toContain("openrouter");
    expect(ids).toContain("cursor");
    expect(ids).toContain("antigravity");
  });

  it("fails closed when the configured model is absent", async () => {
    const backend = new OllamaOrchestratorBackend({
      defaultModel: "qwen3:8b",
      fetchImpl: async () => jsonResponse({ models: [{ name: "other:latest" }] }),
    });
    const health = await backend.healthCheck();
    expect(health.ok).toBe(false);
    expect(health.code).toBe("MODEL_MISSING");
    const exec = await backend.execute({
      work_id: "w",
      task_id: "t",
      prompt: "ping",
      workspace_path: "/tmp",
      model: "qwen3:8b",
    });
    expect(exec.status).toBe("blocked");
    expect(exec.cost_usd).toBeNull();
  });

  it("returns a structured tool call and reported token counts", async () => {
    const seen: Array<{ url: string; think?: boolean; tools?: number }> = [];
    const backend = new OllamaOrchestratorBackend({
      defaultModel: "qwen3:8b",
      fetchImpl: async (input, init) => {
        const url = String(input);
        const payload = init?.body ? (JSON.parse(String(init.body)) as { think?: boolean; tools?: unknown[] }) : {};
        seen.push({ url, think: payload.think, tools: payload.tools?.length });
        if (url.endsWith("/api/tags")) return jsonResponse({ models: [{ name: "qwen3:8b" }] });
        return jsonResponse({
          model: "qwen3:8b",
          message: {
            content: "",
            tool_calls: [{ function: { name: "fs.read", arguments: { path: "lib.mjs" } } }],
          },
          prompt_eval_count: 11,
          eval_count: 4,
        });
      },
    });
    const exec = await backend.execute({
      work_id: "w",
      task_id: "t",
      prompt: "read lib.mjs",
      workspace_path: "/tmp",
      tools: [{ name: "fs.read", description: "read", parameters: { type: "object" } }],
    });
    expect(exec.status).toBe("ok");
    expect(exec.backend_id).toBe("ollama");
    expect(exec.tool_calls?.[0]?.name).toBe("fs.read");
    expect(exec.tool_calls?.[0]?.arguments_raw).toBe('{"path":"lib.mjs"}');
    expect(exec.tokens_in).toBe(11);
    expect(exec.tokens_out).toBe(4);
    expect(exec.cost_usd).toBeNull();
    expect(exec.cost_provenance).toBe("reported");
    expect(seen.some((row) => row.think === false && row.tools === 1)).toBe(true);
  });

  it("keeps the specialist prompt from granting tools", () => {
    const prompt = specialistWorkerPrompt({
      profileName: "Frontend Developer",
      profileId: "engineering-frontend-developer",
      body: "Write the UI.",
      objective: "Fix lib.mjs",
      criteria: ["npm test passes"],
      constraints: ["Do not edit test.mjs"],
    });
    expect(prompt).toContain("does not grant tools");
    expect(prompt).toContain("engineering-frontend-developer");
    expect(prompt).not.toContain("allowShell");
  });
});
