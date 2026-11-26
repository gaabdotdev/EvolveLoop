/**
 * V5.1 M08A — Persistência / reconciliação mínima (fatia de M08).
 * Fora de escopo: handoff completo, memória rica, Evidence Bus (M08B).
 */

export type {
  RecoveryClass,
  PartialEffectClass,
  AttemptCheckpoint,
  CanonicalAttempt,
  CanonicalTask,
  CanonicalSessionRef,
  CanonicalWorkGraph,
  RecoveryDecision,
  RecoveryScanReport,
  RecoveryDiagnosticReport,
  AttemptPersistStepName,
} from "./types.js";

export {
  NON_TERMINAL_ATTEMPT_STATUSES,
  isTerminalAttemptStatus,
  isNonTerminalAttemptStatus,
} from "./types.js";

export {
  CanonicalWorkStore,
  CanonicalStoreError,
  newAttemptId,
  newCheckpointId,
  newDecisionId,
} from "./canonical-store.js";

export {
  PersistWriteIntentStore,
  PersistWriteError,
  reconcilePendingWrites,
  type PersistWriteIntent,
  type PersistWriteStep,
  type PersistWriteIntentStatus,
  type PersistStepStatus,
} from "./write-reconciler.js";

export {
  classifyPartialEffect,
  mayAutoRetryAfterEffect,
  type EffectObservation,
} from "./effect-class.js";

export {
  createCheckpoint,
  createSuccessorAttempt,
  CheckpointError,
  type CreateCheckpointInput,
  type SuccessorAttemptInput,
} from "./checkpoint.js";

export {
  RecoveryManager,
  RecoveryManagerError,
  classifyRecovery,
  defaultProcessProbe,
  type ProcessProbe,
  type ProcessProbeResult,
  type ClassifyInput,
} from "./recovery-manager.js";

export {
  diagnoseRecovery,
  createPersistenceMinStack,
  resolvePersistenceMinPaths,
  type PersistenceMinPaths,
} from "./diagnostic.js";

export {
  registerAttemptWithReconcile,
  type RegisterAttemptInput,
  type RegisterAttemptResult,
} from "./register.js";
