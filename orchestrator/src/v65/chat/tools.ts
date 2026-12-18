/**
 * Chat-side tools — read/analysis + brief update + mode transition request.
 * Mutable project ops are denied here; Build owns mutations.
 */

import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  authorize,
  type AuthorityContext,
} from "../../authority/capability-authority.js";
import { resolveAutonomyPolicy, chatMayMutate } from "../autonomy/profiles.js";
import { updateBrief, loadBriefHead } from "../build-brief/store.js";
import { requestModeTransition, getOrCreateSession } from "../mode-controller.js";
import { contextSummaryForPrompt, queryFacts } from "../project-context/engine.js";
import type { BuildBriefPatch, ModeTransitionRequest } from "../types.js";

export interface ChatToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

export interface ChatToolResult {
  ok: boolean;
  name: string;
  result?: unknown;
  error?: string;
}

export const CHAT_TOOL_NAMES = [
  "get_project_context",
  "get_build_brief",
  "update_build_brief",
  "read_workspace_file",
  "request_mode_transition",
] as const;

export type ChatToolName = (typeof CHAT_TOOL_NAMES)[number];

function denyWrite(workspace: string): ChatToolResult | null {
  const session = getOrCreateSession(workspace);
  const policy = resolveAutonomyPolicy(session.autonomy_profile);
  if (chatMayMutate(policy)) return null;
  return {
    ok: false,
    name: "policy",
    error: "Chat não pode mutar o projecto neste perfil — use Build após handoff.",
  };
}

export function executeChatTool(
  workspace: string,
  call: ChatToolCall,
  authority?: AuthorityContext,
): ChatToolResult {
  const name = call.name as ChatToolName;
  const session = getOrCreateSession(workspace);
  const policy = resolveAutonomyPolicy(session.autonomy_profile, authority);

  switch (name) {
    case "get_project_context": {
      return {
        ok: true,
        name,
        result: {
          summary: contextSummaryForPrompt(workspace),
          facts: queryFacts(workspace, { excludeClaims: false }),
        },
      };
    }
    case "get_build_brief": {
      return { ok: true, name, result: loadBriefHead(workspace) };
    }
    case "update_build_brief": {
      // Brief metadata is allowed in Chat (specification), not file mutations.
      const patch = call.arguments.patch as BuildBriefPatch | undefined;
      if (!patch || typeof patch !== "object") {
        return { ok: false, name, error: "patch object obrigatório" };
      }
      const brief = updateBrief(workspace, patch, {
        session_id: session.session_id,
        create_if_missing: true,
      });
      return { ok: true, name, result: { brief_id: brief.brief_id, version: brief.version } };
    }
    case "read_workspace_file": {
      const rel = String(call.arguments.path ?? "");
      const auth = authorize({
        capability: "filesystem.read",
        permissions: { filesystem: "read" },
        targetPath: resolve(workspace, rel),
        context: {
          ...policy.chat_authority,
          workspaceRoot: workspace,
        },
      });
      if (auth.decision === "deny") {
        return { ok: false, name, error: auth.reason };
      }
      const abs = resolve(workspace, rel);
      if (!abs.startsWith(resolve(workspace))) {
        return { ok: false, name, error: "path fora do workspace" };
      }
      if (!existsSync(abs)) {
        return { ok: false, name, error: "ficheiro inexistente" };
      }
      const content = readFileSync(abs, "utf8");
      return {
        ok: true,
        name,
        result: {
          path: rel,
          content: content.length > 32_000 ? content.slice(0, 32_000) + "\n…[truncated]" : content,
        },
      };
    }
    case "request_mode_transition": {
      const target = String(call.arguments.target ?? "").toUpperCase();
      if (target !== "CHAT" && target !== "BUILD") {
        return { ok: false, name, error: "target deve ser CHAT ou BUILD" };
      }
      const req: ModeTransitionRequest = {
        target: target as "CHAT" | "BUILD",
        reason: String(call.arguments.reason ?? "model_request"),
        force: Boolean(call.arguments.force),
        requested_by: "model",
      };
      const result = requestModeTransition(workspace, req, {
        policy,
        operatorConfirmed: Boolean(call.arguments.operator_confirmed),
      });
      return { ok: result.ok, name, result };
    }
    default: {
      const blocked = denyWrite(workspace);
      if (blocked) {
        return { ok: false, name: call.name, error: `Tool desconhecida ou proibida no Chat: ${call.name}` };
      }
      return { ok: false, name: call.name, error: `Tool desconhecida: ${call.name}` };
    }
  }
}

export function chatToolsPromptSpec(): string {
  return [
    "Ferramentas Chat (sem mutação de código):",
    "- get_project_context()",
    "- get_build_brief()",
    "- update_build_brief({ patch })",
    "- read_workspace_file({ path })",
    "- request_mode_transition({ target: 'BUILD'|'CHAT', reason, force? })",
    "Não invente tools de escrita/execução. Build é o ambiente mutável.",
  ].join("\n");
}
