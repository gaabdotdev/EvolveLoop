/**
 * V5.1 M02 — Environment discovery, capabilities, scoped config, secrets.
 */

export type {
  CapabilityState,
  CapabilityCategory,
  RequirementClass,
  CapabilityEntry,
  EnvironmentSnapshot,
  ConfigScope,
  SecretRef,
  EvolveConfigV1,
  ConfigValueProvenance,
  ResolvedEvolveConfig,
  ConfigIssueLite,
  MigrationResult,
  EnvironmentDoctorReport,
} from "./types.js";

export {
  CONFIG_SCOPE_ORDER,
  EVOLVE_CONFIG_SCHEMA_VERSION,
} from "./types.js";

export {
  discoverEnvironment,
  capabilityState,
  pathSizeHint,
  type DiscoverOptions,
  type DiscoverProbes,
} from "./discover.js";

export {
  summarizeCapabilities,
  filterByRequirement,
  filterByState,
  buildEnvironmentDoctorReport,
  formatCapabilityMatrix,
} from "./capability-report.js";

export {
  validateEvolveConfigObject,
  defaultEvolveConfig,
} from "./config-schema.js";

export {
  migrateEvolveConfig,
  serializeEvolveConfig,
} from "./config-migrate.js";

export {
  resolveEvolveConfig,
  explainConfigValue,
  configInspectReport,
  defaultConfigPaths,
  type ResolveConfigOptions,
  type ConfigLayerPaths,
} from "./config-resolve.js";

export {
  looksLikeSecretKey,
  validateSecretRef,
  secretPresence,
  redactSecrets,
  redactConfigForReport,
} from "./secrets.js";

export {
  runEnvironmentDoctor,
  printEnvironmentDoctor,
  type EnvironmentDoctorOptions,
  type CombinedDoctorPayload,
} from "./doctor.js";
