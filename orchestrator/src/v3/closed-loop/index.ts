export { sessionCapabilities, type ExecutionSessionCapabilities } from "./capabilities.js";
export { classifyFailure, type ClassifiedFailure, type FailureClass } from "./classify.js";
export { observeExecution, type StructuredObservation } from "./observe.js";
export {
  affectedFromDiff,
  buildRepairContext,
  collectWorkspaceRepairEvidence,
  type RepairContext,
  type WorkspaceRepairEvidence,
} from "./repair.js";
export {
  canAdaptRepairStrategy,
  detectRepairEffect,
  loadUntrackedExcerpts,
  nextRepairStrategy,
  type RepairAttemptRecord,
  type RepairOutcomeCode,
  type RepairStrategyId,
} from "./repair-effect.js";
export { runNativeToolLoop, type NativeTool, type ToolLoopResult } from "./tool-loop.js";
export { applyScopeIntervention, type ScopeIntervention } from "./intervention.js";
export { settleAuthorizedDelivery, type DeliverySettlement } from "./settle.js";
export { listVerificationCommands } from "./verify-commands.js";
export {
  loadRepairHistory,
  appendRepairHistory,
  writeImmutablePrompt,
  appendLoopEvent,
} from "./history.js";
