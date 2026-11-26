/**
 * V5.1 M05 — Native Agent Runtime Unit Tests.
 * Testa o loop agêntico nativo, limites, policy checks e falha explícita sem modelo.
 */

import { describe, it, expect } from "vitest";
import {
  NativeAgentRuntime,
  resolveModelProvider,
  detectRepetitiveLoop,
} from "../../src/v3/agent-runtime/index.js";
import type { ModelProvider, ModelInvokeRequest, ModelInvokeResult } from "../../src/v3/model-providers/types.js";
import type { PolicyBundle } from "../../src/v3/governance-foundation/types.js";

function createMockProvider(responses: string[]): ModelProvider {
  let callIdx = 0;
  return {
    provider_id: "mock-provider",
    locality: "local",
    async healthCheck() {
      return {
        kind: "ModelHealth",
        provider_id: "mock-provider",
        ok: true,
        code: "OK",
        message: "Mock ready",
        checked_at: new Date().toISOString(),
        limitations: [],
      };
    },
    async invoke(req: ModelInvokeRequest): Promise<ModelInvokeResult> {
      const text = responses[callIdx] ?? responses[responses.length - 1];
      callIdx++;
      return {
        kind: "ModelInvokeResult",
        provider_id: "mock-provider",
        status: "ok",
        code: "OK",
        message: "Success",
        text,
        tokens_in: 50,
        tokens_out: 25,
        cost_provenance: "reported",
        limitations: [],
      };
    },
  };
}

describe("V5.1 M05 — Native Agent Runtime", () => {
  describe("1. Explicit failure without model provider", () => {
    it("fails with NO_MODEL_OR_EXECUTOR_AVAILABLE when no provider configured", async () => {
      const runtime = new NativeAgentRuntime();
      const res = await runtime.executeTask("Analyze architecture", {
        work_id: "w-1",
        task_id: "t-1",
      });

      expect(res.ok).toBe(false);
      expect(res.status).toBe("no_model_available");
      expect(res.code).toBe("NO_MODEL_OR_EXECUTOR_AVAILABLE");
      expect(res.message).toContain("No model provider or authorized executor available");
    });

    it("resolveModelProvider returns clear availability report", () => {
      const res = resolveModelProvider(undefined);
      expect(res.available).toBe(false);
      expect(res.code).toBe("NO_MODEL_OR_EXECUTOR_AVAILABLE");
    });
  });

  describe("2. Autonomous reasoning and action loop", () => {
    it("executes multi-step reasoning: tool call -> observation -> final answer", async () => {
      const provider = createMockProvider([
        JSON.stringify({
          type: "tool_call",
          thought: "Need to check configuration",
          tool_name: "read_config",
          tool_args: { key: "database_url" },
        }),
        JSON.stringify({
          type: "final_answer",
          thought: "Config verified",
          answer: "Database URL is postgres://localhost:5432/db",
        }),
      ]);

      const runtime = new NativeAgentRuntime();
      const res = await runtime.executeTask("Inspect database config", {
        work_id: "w-10",
        task_id: "t-10",
        model_provider: provider,
        tools: [
          {
            name: "read_config",
            description: "Reads configuration keys",
            action_id: "filesystem.read",
            parameters: { key: "string" },
            async execute(args) {
              return { key: args.key, value: "postgres://localhost:5432/db" };
            },
          },
        ],
      });

      expect(res.ok).toBe(true);
      expect(res.status).toBe("succeeded");
      expect(res.output).toContain("Database URL is postgres://localhost:5432/db");
      expect(res.steps).toHaveLength(2);
      expect(res.steps[0].action.type).toBe("tool_call");
      expect(res.steps[0].observation).toEqual({ key: "database_url", value: "postgres://localhost:5432/db" });
      expect(res.steps[1].action.type).toBe("final_answer");
      expect(res.total_tool_calls).toBe(1);
    });
  });

  describe("3. Policy Engine integration (authorizeInvoke)", () => {
    const permissivePolicy: PolicyBundle = {
      kind: "PolicyBundle",
      version: 1,
      workspace_root: "/test",
      filesystem: { deny_outside_workspace: true, default_write: "allow" },
      shell: { default: "allow" },
      network: { default: "allow" },
      secrets: { default: "deny" },
      adapters: { require_consent: true },
      mcp: { require_consent: true },
      approval_required_actions: [],
    };

    const restrictivePolicy: PolicyBundle = {
      kind: "PolicyBundle",
      version: 1,
      workspace_root: "/test",
      filesystem: { deny_outside_workspace: true, default_write: "deny" },
      shell: { default: "deny" },
      network: { default: "deny" },
      secrets: { default: "deny" },
      adapters: { require_consent: true },
      mcp: { require_consent: true },
      approval_required_actions: ["shell.exec"],
    };

    it("allows tool call when policy allows the action", async () => {
      const provider = createMockProvider([
        JSON.stringify({
          type: "tool_call",
          tool_name: "read_file",
          tool_args: { path: "README.md" },
        }),
        JSON.stringify({
          type: "final_answer",
          answer: "File contents read successfully",
        }),
      ]);

      const runtime = new NativeAgentRuntime();
      const res = await runtime.executeTask("Read README", {
        work_id: "w-20",
        task_id: "t-20",
        model_provider: provider,
        policy: permissivePolicy,
        tools: [
          {
            name: "read_file",
            description: "Reads file",
            action_id: "filesystem.read",
            parameters: { path: "string" },
            async execute() {
              return { content: "# Readme Content" };
            },
          },
        ],
      });

      expect(res.ok).toBe(true);
      expect(res.steps[0].policy_verdict).toBe("allow");
    });

    it("denies tool call and feeds denial back to context when policy rejects", async () => {
      const provider = createMockProvider([
        JSON.stringify({
          type: "tool_call",
          tool_name: "dangerous_tool",
          tool_args: {},
        }),
        JSON.stringify({
          type: "final_answer",
          answer: "Understood, permission denied",
        }),
      ]);

      const runtime = new NativeAgentRuntime();
      const res = await runtime.executeTask("Execute dangerous tool", {
        work_id: "w-21",
        task_id: "t-21",
        model_provider: provider,
        policy: restrictivePolicy,
        tools: [
          {
            name: "dangerous_tool",
            description: "Unauthorized tool",
            action_id: "shell.exec",
            parameters: {},
            async execute() {
              return { error: "Should not run" };
            },
          },
        ],
      });

      expect(res.steps[0].policy_verdict).toBe("deny");
      expect(res.steps[0].observation).toHaveProperty("error", "POLICY_DENIED");
      expect(res.steps[1].action.type).toBe("final_answer");
    });
  });

  describe("4. Execution controls and budget limits", () => {
    it("halts when max_iterations is exceeded", async () => {
      let callCount = 0;
      const provider: ModelProvider = {
        provider_id: "iter-provider",
        locality: "local",
        async healthCheck() {
          return { kind: "ModelHealth", provider_id: "iter-provider", ok: true, code: "OK", message: "ok", checked_at: "", limitations: [] };
        },
        async invoke() {
          callCount++;
          return {
            kind: "ModelInvokeResult",
            provider_id: "iter-provider",
            status: "ok",
            code: "OK",
            message: "ok",
            text: JSON.stringify({
              type: "tool_call",
              tool_name: "ping",
              tool_args: { step: callCount },
            }),
            cost_provenance: "reported",
            limitations: [],
          };
        },
      };

      const runtime = new NativeAgentRuntime();
      const res = await runtime.executeTask("Iteration limit task", {
        work_id: "w-30",
        task_id: "t-30",
        model_provider: provider,
        max_iterations: 3,
        tools: [
          {
            name: "ping",
            description: "ping",
            action_id: "ping",
            parameters: {},
            async execute(args) {
              return `pong-${args.step}`;
            },
          },
        ],
      });

      expect(res.ok).toBe(false);
      expect(res.status).toBe("budget_exhausted");
      expect(res.code).toBe("MAX_ITERATIONS_EXCEEDED");
    });

    it("detects repetitive identical tool loops", async () => {
      const provider = createMockProvider([
        JSON.stringify({
          type: "tool_call",
          tool_name: "stuck_tool",
          tool_args: { same: "query" },
        }),
      ]);

      const runtime = new NativeAgentRuntime();
      const res = await runtime.executeTask("Stuck task", {
        work_id: "w-31",
        task_id: "t-31",
        model_provider: provider,
        max_iterations: 10,
        tools: [
          {
            name: "stuck_tool",
            description: "Repeats indefinitely",
            action_id: "stuck",
            parameters: {},
            async execute() {
              return { status: "no-change" };
            },
          },
        ],
      });

      expect(res.ok).toBe(false);
      expect(res.status).toBe("loop_detected");
      expect(res.code).toBe("REPETITIVE_TOOL_LOOP");
    });
  });
});
