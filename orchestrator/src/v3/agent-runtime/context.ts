/**
 * V5.1 M05 — Context assembler and structured action parser for native Agent Runtime.
 */

import type { AgentActionRequest, AgentStepRecord, AgentToolDefinition } from "./types.js";

const MAX_OBSERVATION_CHARS = 6_000;
const RECENT_FULL_STEPS = 4;

function formatObservation(obs: unknown, compact: boolean): string {
  const raw = JSON.stringify(obs) ?? "null";
  if (compact) {
    if (obs && typeof obs === "object" && "error" in (obs as Record<string, unknown>)) {
      return JSON.stringify({ error: (obs as Record<string, unknown>).error });
    }
    if (raw.length <= 200) return raw;
    return `${raw.slice(0, 200)}… [compactado]`;
  }
  if (raw.length <= MAX_OBSERVATION_CHARS) return raw;
  return `${raw.slice(0, MAX_OBSERVATION_CHARS)}\n...[truncado: use start_line/end_line ou filtre o caminho]`;
}

export function assemblePrompt(options: {
  system_prompt?: string;
  task_description: string;
  acceptance_criteria?: string[];
  tools?: AgentToolDefinition[];
  steps: AgentStepRecord[];
}): string {
  const parts: string[] = [];

  parts.push("=== SYSTEM ===");
  parts.push(
    options.system_prompt ||
      "You are a native EvolveLoop autonomous agent. You must reason step-by-step and either call a tool or provide a final answer.",
  );

  if (options.tools && options.tools.length > 0) {
    parts.push("\n=== AVAILABLE TOOLS ===");
    parts.push(
      `Use ONLY these exact tool_name values: ${options.tools.map((t) => t.name).join(", ")}.`,
    );
    for (const t of options.tools) {
      const schema = t.parameters as { required?: string[]; properties?: Record<string, unknown> };
      const reqList = Array.isArray(schema?.required) && schema.required.length > 0
        ? ` (required: ${schema.required.join(", ")})`
        : "";
      parts.push(`- Tool '${t.name}'${reqList}: ${t.description}`);
      parts.push(`  Parameters: ${JSON.stringify(t.parameters)}`);
    }
    parts.push("\nResponse format MUST be a single valid JSON object matching one of these schemas:");
    parts.push(`1. To call a tool:
{"type": "tool_call", "thought": "Reasoning here", "tool_name": "${options.tools[0]?.name ?? "list_files"}", "tool_args": {}}`);
    parts.push(`2. To provide final answer (ONLY after editing/verifying in workspace):
{"type": "final_answer", "thought": "Final reasoning", "answer": "<your final result>"}`);
  }

  if (options.acceptance_criteria && options.acceptance_criteria.length > 0) {
    parts.push("\n=== ACCEPTANCE CRITERIA ===");
    for (const c of options.acceptance_criteria) {
      parts.push(`- [ ] ${c}`);
    }
  }

  parts.push("\n=== CURRENT TASK ===");
  parts.push(options.task_description);

  if (options.steps.length > 0) {
    parts.push("\n=== EXECUTION HISTORY ===");
    const compactCutoff = Math.max(0, options.steps.length - RECENT_FULL_STEPS);
    for (let i = 0; i < options.steps.length; i++) {
      const s = options.steps[i]!;
      const compact = i < compactCutoff;
      parts.push(`Step ${s.step_number}:`);
      if (s.thought && !compact) parts.push(`  Thought: ${s.thought}`);
      if (s.action.type === "tool_call") {
        parts.push(`  Action: call '${s.action.tool_name}' with args ${JSON.stringify(s.action.tool_args)}`);
        parts.push(`  Observation: ${formatObservation(s.observation, compact)}`);
      } else if (s.action.type === "final_answer") {
        parts.push(`  Final Answer: ${compact ? String(s.action.answer ?? "").slice(0, 200) : s.action.answer}`);
      }
      if (s.action.type !== "tool_call" && s.observation !== undefined) {
        parts.push(`  Feedback: ${formatObservation(s.observation, compact)}`);
      }
    }
  }

  return parts.join("\n");
}

function stripThinkBlocks(text: string): string {
  // Remove <think>...</think> blocks emitted by reasoning models (e.g. qwen3)
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<think>[\s\S]*$/gi, "")
    .trim();
}

function tryParseActionJson(candidate: string): AgentActionRequest | null {
  try {
    const parsed = JSON.parse(candidate);
    if (!parsed || typeof parsed !== "object") return null;

    if (
      parsed.type === "tool_call" ||
      parsed.type === "final_answer" ||
      parsed.type === "ask_approval"
    ) {
      return {
        type: parsed.type,
        tool_name: parsed.tool_name ?? parsed.name ?? parsed.tool,
        tool_args: parsed.tool_args ?? parsed.arguments ?? parsed.args ?? parsed.parameters ?? {},
        thought: parsed.thought,
        answer: parsed.answer,
      };
    }

    // Equivalent local-model tool call formats without explicit "type": "tool_call"
    const inferredName = parsed.tool_name ?? parsed.name ?? parsed.tool;
    if (typeof inferredName === "string" && inferredName.trim().length > 0) {
      const rawArgs =
        parsed.tool_args ?? parsed.arguments ?? parsed.args ?? parsed.parameters ?? {};
      const toolArgs =
        typeof rawArgs === "string"
          ? (() => {
              try {
                return JSON.parse(rawArgs) as Record<string, unknown>;
              } catch {
                return {};
              }
            })()
          : (rawArgs as Record<string, unknown>);
      return {
        type: "tool_call",
        tool_name: inferredName.trim(),
        tool_args: toolArgs && typeof toolArgs === "object" ? toolArgs : {},
        thought: typeof parsed.thought === "string" ? parsed.thought : undefined,
      };
    }

    // Error objects returned by models must trigger corrective feedback, not final_answer
    if ("error" in parsed) {
      return {
        type: "noop",
        thought: "Model returned error JSON object",
        answer: candidate,
      };
    }

    // Legacy finish/result JSON shape (used in M11 release-gate fixtures)
    if (parsed.action === "finish" && typeof parsed.result === "string") {
      return {
        type: "final_answer",
        thought: typeof parsed.thought === "string" ? parsed.thought : "Finished",
        answer: parsed.result,
      };
    }
  } catch {
    // Not valid JSON
  }
  return null;
}

export function parseActionResponse(rawText: string): AgentActionRequest {
  if (!rawText || !rawText.trim()) {
    return { type: "noop", thought: "Empty model response" };
  }

  const cleaned = stripThinkBlocks(rawText);
  if (!cleaned) {
    return { type: "noop", thought: "Empty model response after stripping think block" };
  }

  // 1. Prefer JSON inside ```json ... ``` or ``` ... ``` code fences
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)\s*```/gi;
  let fenceMatch: RegExpExecArray | null;
  while ((fenceMatch = fenceRegex.exec(cleaned)) !== null) {
    const inner = fenceMatch[1]?.trim();
    if (!inner) continue;
    const action = tryParseActionJson(inner);
    if (action) return action;
    const innerObj = inner.match(/\{[\s\S]*\}/);
    if (innerObj) {
      const nestedAction = tryParseActionJson(innerObj[0]);
      if (nestedAction) return nestedAction;
    }
  }

  // 2. Fallback to raw JSON object in cleaned text
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    const action = tryParseActionJson(jsonMatch[0]);
    if (action) return action;
  }

  // 3. If it looks like malformed JSON or a tool_call attempt, return noop so loop can send corrective feedback
  if (
    cleaned.startsWith("{") ||
    /"(?:tool_name|tool_call|tool_args|arguments)"/i.test(cleaned)
  ) {
    return {
      type: "noop",
      thought: "Malformed JSON action from model",
      answer: cleaned,
    };
  }

  // 4. Default interpretation: treat as final answer
  return {
    type: "final_answer",
    thought: "Direct response from model",
    answer: cleaned,
  };
}
