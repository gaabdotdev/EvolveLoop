/**
 * V5.1 M07 — External Adapters Barrel.
 */

export type {
  AdapterLifecycleState,
  ExternalAdapterManifest,
  AdapterConsentScope,
  AsyncAdapterExecution,
} from "./types.js";

export {
  CANONICAL_ADAPTER_MANIFESTS,
} from "./manifests.js";

export {
  ConsentManager,
} from "./consent.js";

export {
  ExternalAdapterRegistry,
} from "./registry.js";

export {
  AsyncAdapterBridge,
  type StartAdapterExecutionRequest,
} from "./bridge.js";
