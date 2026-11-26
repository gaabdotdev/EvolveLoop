/**
 * V5.1 M01 — Lifecycle: semantic contracts + OS-owned run controls.
 * pause (SIGSTOP) ≠ cancel (SIGTERM→SIGKILL). Never alias.
 */

export {
  pauseOwnedRuns,
  resumeOwnedRuns,
  cancelOwnedRuns,
  registerOwnedProcessSession,
  type RunControlAction,
  type RunControlOpts,
  type RunControlResult,
  type RunControlSessionResult,
} from "./run-controls.js";

export {
  LIFECYCLE_CONTRACTS,
  LifecycleSemanticsError,
  assertNoForbiddenAlias,
  declareAdapterLifecycle,
  isLifecycleSupported,
  type LifecycleOperation,
  type LifecycleEffect,
  type LifecycleOperationContract,
  type AdapterLifecycleCapabilities,
} from "./operations.js";
