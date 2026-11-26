/**
 * V5.1 M04 — Skills Engine portável e independente de host.
 * Barrel de exportações canónicas.
 */

export type {
  SkillManifest,
  SkillPackage,
  SkillDiscoveryReport,
  SkillValidationResult,
  SkillPolicy,
  SkillUsageRecord,
  SkillExportResult,
} from "./types.js";

export {
  validateSkillManifest,
  parseSkillFrontmatter,
  loadSkillManifestFromDir,
} from "./manifest.js";

export {
  SkillsEngine,
  type SkillsEngineOptions,
} from "./engine.js";

export {
  exportSkillToHost,
  syncCanonicalToCursor,
} from "./exporter.js";

export {
  verifySkillConformance,
  runSkillEvals,
  type SkillConformanceResult,
} from "./conformance.js";
