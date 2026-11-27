/**
 * V5.1 M05 — Controles de execução do Agent Runtime.
 * Budget enforcement, loop detection e proteções contra travamento.
 */

import type { AgentStepRecord } from "./types.js";

export interface ControlLimits {
  max_iterations: number;
  max_tool_calls: number;
  max_time_ms: number;
  max_tokens: number;
}

export const DEFAULT_CONTROL_LIMITS: ControlLimits = {
  max_iterations: 25,
  max_tool_calls: 30,
  max_time_ms: 600_000, // 10 minutos
  max_tokens: 100_000,
};

export function checkIterationLimit(currentIteration: number, limit: number): boolean {
  return currentIteration >= limit;
}

export function checkToolCallLimit(currentToolCalls: number, limit: number): boolean {
  return currentToolCalls >= limit;
}

export function checkTimeout(elapsedMs: number, limitMs: number): boolean {
  return elapsedMs >= limitMs;
}

export function checkTokenLimit(totalTokens: number, limit: number): boolean {
  return totalTokens >= limit;
}

/**
 * Detecta repetição em loop: se o modelo chamou a mesma ferramenta com os mesmos argumentos
 * consecutivamente por 3 ou mais vezes sem progresso.
 */
export function detectRepetitiveLoop(recentSteps: AgentStepRecord[], windowSize: number = 3): boolean {
  if (recentSteps.length < windowSize) return false;
  const slice = recentSteps.slice(-windowSize);
  const first = slice[0];
  if (!first.action.tool_name) return false;

  const firstKey = `${first.action.tool_name}:${JSON.stringify(first.action.tool_args || {})}`;
  return slice.every((s) => {
    const key = `${s.action.tool_name}:${JSON.stringify(s.action.tool_args || {})}`;
    return key === firstKey;
  });
}

export function detectConsecutiveNoops(
  recentSteps: AgentStepRecord[],
  maxNoops: number = 3,
): boolean {
  if (recentSteps.length < maxNoops) return false;
  const slice = recentSteps.slice(-maxNoops);
  return slice.every((s) => s.action.type === "noop");
}
