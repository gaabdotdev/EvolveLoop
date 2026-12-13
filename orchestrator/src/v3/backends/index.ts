export type {
  OrchestratorBackendId,
  BackendExecutionKind,
  BackendCapabilitySupport,
  BackendCapabilityDescriptor,
  BackendCapabilities,
  BackendModelInfo,
  BackendModelDiscoveryResult,
  BackendModelValidationResult,
  BackendErrorCategory,
  BackendHealthResult,
  BackendToolDefinition,
  BackendToolCall,
  BackendMessage,
  BackendExecutionRequest,
  BackendExecutionResult,
  OrchestratorBackend,
} from "./types.js";

export {
  CursorOrchestratorBackend,
  defaultProbeCursorCli,
  parseCursorHelpFlags,
  parseCursorModelsOutput,
  buildCursorInvokeArgv,
  type CursorCliResolution,
  type CursorCliFeatureFlags,
  type CursorBackendOptions,
} from "./cursor-backend.js";

export {
  AntigravityOrchestratorBackend,
  defaultProbeAntigravityCli,
  parseAntigravityHelpFlags,
  parseAntigravityModelsOutput,
  buildAntigravityInvokeArgv,
  type AntigravityCliResolution,
  type AntigravityCliFeatureFlags,
  type AntigravityBackendOptions,
} from "./antigravity-backend.js";

export {
  OpenRouterOrchestratorBackend,
  type OpenRouterBackendOptions,
} from "./openrouter-backend.js";

export {
  OllamaOrchestratorBackend,
  type OllamaBackendOptions,
} from "./ollama-backend.js";

export {
  OrchestratorBackendRegistry,
  BackendRegistryError,
  createDefaultBackendRegistry,
  resolveActiveOrchestratorBackend,
  type BackendSummaryEntry,
  type ResolvedActiveBackend,
  type FailedActiveBackendResolution,
  type ActiveBackendResolution,
  type DefaultRegistryOptions,
} from "./registry.js";

export { backendToCircuitAdapter } from "./adapter-bridge.js";
