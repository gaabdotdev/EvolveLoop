/**
 * Chat Runtime — conversational layer; does not mutate project files via agent prose.
 */

import { chatToolsPromptSpec, executeChatTool, type ChatToolCall } from "./tools.js";
import { appendChatMessage, loadChatHistory } from "../session/continuity.js";
import { getOrCreateSession } from "../mode-controller.js";
import { getOrCreateBrief } from "../build-brief/store.js";
import { contextSummaryForPrompt } from "../project-context/engine.js";
import type { ChatMessage } from "../types.js";

export interface ChatTurnInput {
  workspace: string;
  userMessage: string;
  /** Optional precomputed assistant text (when provider is mocked/injected). */
  assistantMessage?: string;
  toolCalls?: ChatToolCall[];
}

export interface ChatTurnResult {
  session_id: string;
  mode: "CHAT" | "BUILD";
  messages: ChatMessage[];
  tool_results: ReturnType<typeof executeChatTool>[];
  system_context: string;
  handoff?: unknown;
}

export function buildChatSystemContext(workspace: string): string {
  const session = getOrCreateSession(workspace);
  const brief = getOrCreateBrief(workspace);
  return [
    "És o interlocutor técnico do EvolveLoop em modo CHAT.",
    "Discutir ≠ executar. Não modifiques ficheiros do projecto.",
    "Consolida decisões no Build Brief. Quando o utilizador quiser implementar e o Brief estiver pronto, chama request_mode_transition({ target: 'BUILD' }).",
    `Modo actual: ${session.interaction_mode}. Estado execução: ${session.execution_state}.`,
    `Autonomia: ${session.autonomy_profile}.`,
    `Brief v${brief.version}: ${brief.project.objective || "(sem objectivo)"}`,
    "Contexto do projecto (sem agent_claim):",
    contextSummaryForPrompt(workspace),
    chatToolsPromptSpec(),
  ].join("\n");
}

/**
 * Process one chat turn: persist user message, run tools, persist assistant.
 * Provider completion is injected (assistantMessage) so tests stay offline.
 */
export function processChatTurn(input: ChatTurnInput): ChatTurnResult {
  const session = getOrCreateSession(input.workspace);
  if (session.interaction_mode !== "CHAT") {
    // Still allow conversation while BUILD UI is selected — Mode Controller owns mode.
    // Chat runtime may run in BUILD interaction only for inspect dialogue; prefer CHAT.
  }

  appendChatMessage(input.workspace, {
    role: "user",
    content: input.userMessage,
  });

  const tool_results = [];
  let handoff: unknown;
  for (const call of input.toolCalls ?? []) {
    const result = executeChatTool(input.workspace, call);
    tool_results.push(result);
    appendChatMessage(input.workspace, {
      role: "tool",
      content: JSON.stringify(result),
      tool_name: call.name,
    });
    if (call.name === "request_mode_transition" && result.ok) {
      handoff = result.result;
    }
  }

  const assistant =
    input.assistantMessage ??
    (handoff
      ? "Transição de modo solicitada. Verifique o Mode Controller."
      : "Mensagem recebida. Continue a especificar o projecto no Chat.");

  appendChatMessage(input.workspace, {
    role: "assistant",
    content: assistant,
  });

  const refreshed = getOrCreateSession(input.workspace);
  return {
    session_id: refreshed.session_id,
    mode: refreshed.interaction_mode,
    messages: loadChatHistory(input.workspace, 50),
    tool_results,
    system_context: buildChatSystemContext(input.workspace),
    handoff,
  };
}
