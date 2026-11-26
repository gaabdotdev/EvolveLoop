/**
 * V5.1 M06 — Tool Broker canónico.
 * Ponto único de validação, autorização no Policy Engine, execução, redação e evidência.
 */

import { authorizeInvoke } from "../governance-foundation/authorize-invoke.js";
import { ToolRegistry } from "./registry.js";
import { redactSensitiveData } from "./redaction.js";
import type {
  ToolInvocationRequest,
  ToolInvocationResult,
  ToolDefinition,
} from "./types.js";

export interface ToolBrokerOptions {
  workspace_root?: string;
  registry?: ToolRegistry;
}

export class ToolBroker {
  private workspaceRoot: string;
  private registry: ToolRegistry;

  constructor(options?: ToolBrokerOptions) {
    this.workspaceRoot = options?.workspace_root || process.cwd();
    this.registry = options?.registry || new ToolRegistry();
  }

  getRegistry(): ToolRegistry {
    return this.registry;
  }

  registerTool(tool: ToolDefinition): void {
    this.registry.registerTool(tool);
  }

  async invoke(req: ToolInvocationRequest): Promise<ToolInvocationResult> {
    const startTime = Date.now();
    const tool = this.registry.getTool(req.tool_id);

    if (!tool) {
      return {
        ok: false,
        tool_id: req.tool_id,
        verdict: "deny",
        status: "failed",
        code: "TOOL_NOT_FOUND",
        message: `Tool '${req.tool_id}' is not registered in Tool Broker`,
        duration_ms: Date.now() - startTime,
      };
    }

    // 1. Autorização via Policy Engine (M09A)
    if (req.policy) {
      const auth = authorizeInvoke({
        action: tool.action_id,
        identity: {
          principal_id: req.principal_id || "agent",
          principal_kind: "agent",
        },
        work: {
          work_id: req.work_id,
          task_id: req.task_id,
          attempt_id: req.attempt_id,
        },
        subject: {
          kind: tool.source_kind === "mcp" ? "mcp" : "tool",
          id: tool.id,
        },
        grant_source: "authority",
        policy: req.policy,
        consent: {
          mcp: req.mcp_consent_granted ?? false,
        },
        approved: req.approved ?? (req.mcp_consent_granted === true),
        workspace_root: this.workspaceRoot,
      });

      if (auth.verdict !== "allow") {
        return {
          ok: false,
          tool_id: tool.id,
          verdict: "deny",
          status: "policy_denied",
          code: "POLICY_DENIED",
          message: `Tool execution denied by policy: ${auth.reason}`,
          duration_ms: Date.now() - startTime,
        };
      }
    }

    // 2. Execução
    try {
      const rawOutput = await tool.execute(req.parameters, {
        work_id: req.work_id,
        task_id: req.task_id,
        attempt_id: req.attempt_id,
        principal_id: req.principal_id || "agent",
        workspace_root: this.workspaceRoot,
      });

      // 3. Redação de dados sensíveis
      const redactedOutput = redactSensitiveData(rawOutput);
      const durationMs = Date.now() - startTime;

      return {
        ok: true,
        tool_id: tool.id,
        verdict: "allow",
        status: "succeeded",
        code: "OK",
        message: "Tool executed successfully",
        output: redactedOutput,
        duration_ms: durationMs,
        evidence: {
          tool_id: tool.id,
          action_id: tool.action_id,
          timestamp: new Date().toISOString(),
          output_summary: typeof redactedOutput === "object" ? "JSON_RESULT" : String(redactedOutput).slice(0, 50),
        },
      };
    } catch (err) {
      const durationMs = Date.now() - startTime;
      return {
        ok: false,
        tool_id: tool.id,
        verdict: "allow",
        status: "failed",
        code: "EXECUTION_ERROR",
        message: err instanceof Error ? err.message : String(err),
        duration_ms: durationMs,
      };
    }
  }
}
