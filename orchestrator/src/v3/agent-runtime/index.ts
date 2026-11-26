/**
 * V5.1 M05 — Native Agent Runtime Barrel.
 */

export type {
  AgentRuntimeOptions,
  AgentToolDefinition,
  AgentToolContext,
  AgentActionRequest,
  AgentStepRecord,
  AgentLoopState,
  AgentLoopResult,
} from "./types.js";

export {
  DEFAULT_CONTROL_LIMITS,
  checkIterationLimit,
  checkToolCallLimit,
  checkTimeout,
  checkTokenLimit,
  detectRepetitiveLoop,
  type ControlLimits,
} from "./controls.js";

export {
  resolveModelProvider,
  type ResolvedProviderResult,
} from "./provider-binding.js";

export {
  assemblePrompt,
  parseActionResponse,
} from "./context.js";

export {
  NativeAgentRuntime,
} from "./loop.js";
