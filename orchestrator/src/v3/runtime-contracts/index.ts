/**
 * V5.1 M03 — Universal runtime / executor / capability contracts + canonical Attempt scheduler.
 *
 * Deps: M00 ADRs, M01 Attempt, M08A persistence-min, M09A governance (authorize at invoke paths).
 * Task scheduling remains v3/parallel (ADR-V51-004); this module schedules Attempts.
 */

export {
  RUNTIME_CONTRACT_VERSION,
  ATTEMPT_LIFECYCLE_STATUSES,
  TERMINAL_LIFECYCLE,
  lifecycleToPersistStatus,
  persistStatusToLifecycle,
  type AttemptLifecycleStatus,
  type CapabilityId,
  type CapabilityRisk,
  type CapabilityHealth,
  type CapabilityDescriptor,
  type ExecutorOperation,
  type OperationResult,
  type ProviderKind,
  type ProviderManifest,
  type ManifestValidation,
  type ExecutorHealthReport,
  type ExecutorSelectionRequest,
  type ExecutorRejection,
  type ExecutorSelectionDecision,
  type AttemptBudget,
  type HeartbeatSignal,
  type ProgressSnapshot,
} from "./types.js";

export {
  listKnownCapabilityIds,
  getCapabilityDescriptor,
  isKnownCapabilityId,
  describeCapabilities,
  maxRisk,
  validateCapabilitySet,
  operationsForCapability,
} from "./capability.js";

export {
  validateProviderManifest,
  builtinStubManifest,
  builtinNoPauseAdapterManifest,
} from "./manifest.js";

export {
  ProviderRegistry,
  createDefaultProviderRegistry,
  type DiscoveryError,
  type DiscoveryReport,
} from "./discovery.js";

export {
  canTransition,
  transitionLifecycle,
  isTerminalLifecycle,
  legalNextStates,
  type TransitionResult,
} from "./lifecycle.js";

export {
  StubExecutorHandle,
  createExecutorFromManifest,
  type ExecutorHandle,
  type ExecutorStartRequest,
} from "./executor.js";

export {
  emptyBudget,
  checkBudget,
  applyHeartbeat,
  progressSnapshot,
  makeHeartbeat,
  type BudgetExhaustion,
} from "./budget.js";

export {
  CanonicalAttemptScheduler,
  DEFAULT_SCHEDULER_POLICY,
  type SchedulerPolicy,
  type EnqueueAttemptInput,
  type ScheduledAttempt,
  type StartAttemptResult,
  type SchedulerTickResult,
} from "./scheduler.js";

export {
  runAdapterConformance,
  type ConformanceCheck,
  type ConformanceReport,
} from "./conformance.js";
