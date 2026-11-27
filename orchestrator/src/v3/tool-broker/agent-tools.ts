/**
 * Adapter from canonical ToolBroker to NativeAgentRuntime AgentToolDefinition[].
 * Reuses ToolBroker + PolicyBundle directly — no parallel tool registry.
 */

import type { AgentToolDefinition, AgentToolContext } from "../agent-runtime/types.js";
import type { PolicyBundle } from "../governance-foundation/types.js";
import type { ToolBroker } from "./broker.js";

function invokeViaBroker(
  broker: ToolBroker,
  toolId: string,
  args: Record<string, unknown>,
  ctx: AgentToolContext,
  policy?: PolicyBundle,
): Promise<unknown> {
  return broker
    .invoke({
      tool_id: toolId,
      parameters: args,
      work_id: ctx.work_id,
      task_id: ctx.task_id,
      attempt_id: ctx.attempt_id,
      principal_id: ctx.principal_id,
      policy,
      approved: true,
    })
    .then((res) => {
      if (!res.ok) {
        return { error: res.code, message: res.message, status: res.status };
      }
      return res.output;
    });
}

export function buildWorkspaceAgentTools(
  broker: ToolBroker,
  policy?: PolicyBundle,
): AgentToolDefinition[] {
  return [
    {
      name: "list_files",
      action_id: "filesystem.read",
      aliases: ["filesystem.list"],
      description: "List repository files in workspace (respects .gitignore, ignores .git/node_modules)",
      parameters: {
        type: "object",
        properties: {
          subdir: { type: "string", description: "Optional relative subdirectory (default '.')" },
          path: { type: "string", description: "Alias for subdir ('.' or '/' lists workspace root)" },
          max_files: { type: "number", description: "Max files to return (default 200)" },
        },
      },
      execute: (args, ctx) => invokeViaBroker(broker, "filesystem.list", args, ctx, policy),
    },
    {
      name: "read_file",
      action_id: "filesystem.read",
      aliases: ["filesystem.read"],
      description: "Read a file in workspace (supports optional 1-based start_line and end_line)",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative path inside workspace" },
          start_line: { type: "number", description: "Optional 1-based start line" },
          end_line: { type: "number", description: "Optional 1-based end line" },
        },
        required: ["path"],
      },
      execute: (args, ctx) => invokeViaBroker(broker, "filesystem.read", args, ctx, policy),
    },
    {
      name: "write_file",
      action_id: "filesystem.write",
      aliases: ["filesystem.write"],
      description: "Create or overwrite a file inside workspace",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative path inside workspace" },
          content: { type: "string", description: "Full file content" },
        },
        required: ["path", "content"],
      },
      execute: (args, ctx) => invokeViaBroker(broker, "filesystem.write", args, ctx, policy),
    },
    {
      name: "edit_file",
      action_id: "filesystem.write",
      aliases: ["filesystem.edit"],
      description: "Replace exact target text in an existing workspace file",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative path inside workspace" },
          target: { type: "string", description: "Exact existing text to replace" },
          replacement: { type: "string", description: "Replacement text" },
        },
        required: ["path", "target", "replacement"],
      },
      execute: (args, ctx) => invokeViaBroker(broker, "filesystem.edit", args, ctx, policy),
    },
    {
      name: "run_command",
      action_id: "shell.execute",
      aliases: ["shell.exec", "shell.execute"],
      description: "Run a shell command in workspace (e.g. tests or build, short timeout)",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "Shell command to execute" },
          timeout_ms: { type: "number", description: "Timeout in ms (default 30000, max 60000)" },
        },
        required: ["command"],
      },
      execute: (args, ctx) => invokeViaBroker(broker, "shell.exec", args, ctx, policy),
    },
  ];
}
