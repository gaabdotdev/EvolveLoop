/**
 * Chat Runtime — conversational layer; does not mutate project files via agent prose.
 */

import { chatToolsPromptSpec, executeChatTool, type ChatToolCall } from "./tools.js";
import { completeChat } from "./provider.js";
import { appendChatMessage, loadChatHistory } from "../session/continuity.js";
import { getOrCreateSession } from "../mode-controller.js";
import { getOrCreateBrief } from "../build-brief/store.js";
import { contextSummaryForPrompt } from "../project-context/engine.js";
import { recordTokenUsage } from "../routing/complexity.js";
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
  provider?: { kind: string; model?: string };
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

function runTools(
  workspace: string,
  toolCalls: ChatToolCall[] | undefined,
): { tool_results: ReturnType<typeof executeChatTool>[]; handoff?: unknown } {
  const tool_results = [];
  let handoff: unknown;
  for (const call of toolCalls ?? []) {
    const result = executeChatTool(workspace, call);
    tool_results.push(result);
    appendChatMessage(workspace, {
      role: "tool",
      content: JSON.stringify(result),
      tool_name: call.name,
    });
    if (call.name === "request_mode_transition" && result.ok) {
      handoff = result.result;
    }
  }
  return { tool_results, handoff };
}

/**
 * Offline/sync chat turn — used by unit tests and default CLI without --live.
 */
export function processChatTurn(input: ChatTurnInput): ChatTurnResult {
  appendChatMessage(input.workspace, {
    role: "user",
    content: input.userMessage,
  });
  const { tool_results, handoff } = runTools(input.workspace, input.toolCalls);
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
    provider: { kind: "stub" },
  };
}

/**
 * Live chat turn via local Ollama (or injected assistantMessage).
 */
export async function processChatTurnLive(
  input: ChatTurnInput & { model?: string },
): Promise<ChatTurnResult> {
  if (input.assistantMessage) {
    return processChatTurn(input);
  }

  appendChatMessage(input.workspace, {
    role: "user",
    content: input.userMessage,
  });
  const { tool_results, handoff } = runTools(input.workspace, input.toolCalls);
  const system_context = buildChatSystemContext(input.workspace);
  const history = loadChatHistory(input.workspace, 12).filter(
    (m) => m.role === "user" || m.role === "assistant",
  );
  const completion = await completeChat({
    system: system_context,
    model: input.model,
    messages: history.map((m) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
    })),
  });

  let assistant: string;
  if (completion.ok) {
    assistant = completion.text;
    recordTokenUsage(input.workspace, {
      input_tokens: completion.input_tokens,
      output_tokens: completion.output_tokens,
      input_kind: completion.input_tokens == null ? "unavailable" : "reported",
      output_kind: completion.output_tokens == null ? "unavailable" : "reported",
    });
  } else if (handoff) {
    assistant = "Transição de modo solicitada. Verifique o Mode Controller.";
  } else {
    assistant = `Chat live indisponível (${completion.kind}): ${completion.text}`;
  }

  appendChatMessage(input.workspace, { role: "assistant", content: assistant });
  const refreshed = getOrCreateSession(input.workspace);
  return {
    session_id: refreshed.session_id,
    mode: refreshed.interaction_mode,
    messages: loadChatHistory(input.workspace, 50),
    tool_results,
    system_context,
    handoff,
    provider: { kind: completion.kind, model: completion.model },
  };
}
