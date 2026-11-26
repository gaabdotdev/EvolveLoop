/**
 * V5.1 M05 — Binding e resolução de ModelProvider para o Agent Runtime.
 * Tratamento explícito de ausência de modelo (NO_MODEL_OR_EXECUTOR_AVAILABLE).
 */

import type { ModelProvider } from "../model-providers/types.js";

export interface ResolvedProviderResult {
  available: boolean;
  provider?: ModelProvider;
  code: string;
  message: string;
}

export function resolveModelProvider(provider?: ModelProvider): ResolvedProviderResult {
  if (!provider) {
    return {
      available: false,
      code: "NO_MODEL_OR_EXECUTOR_AVAILABLE",
      message: "No model provider or authorized executor available for reasoning task",
    };
  }

  return {
    available: true,
    provider,
    code: "OK",
    message: "Model provider bound",
  };
}
