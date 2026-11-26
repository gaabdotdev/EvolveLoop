/**
 * V5.1 M03 — Provider/Executor manifest validation.
 * Invalid manifests are rejected before execution; never corrupt Work state.
 */

import { isKnownCapabilityId } from "./capability.js";
import type {
  CapabilityId,
  ExecutorOperation,
  ManifestValidation,
  ProviderKind,
  ProviderManifest,
} from "./types.js";
import { RUNTIME_CONTRACT_VERSION } from "./types.js";

const ALL_OPS: ReadonlySet<string> = new Set([
  "discover",
  "describe",
  "healthCheck",
  "capabilities",
  "prepare",
  "start",
  "invoke",
  "inspect",
  "stream",
  "readOutput",
  "pause",
  "cancel",
  "terminate",
  "resume",
  "recover",
  "detach",
  "attach",
]);

const KINDS: ReadonlySet<string> = new Set([
  "builtin",
  "external",
  "adapter",
  "native",
]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Validate and normalize a raw manifest object.
 * Does not throw — returns structured errors for Core-safe discovery.
 */
export function validateProviderManifest(raw: unknown): ManifestValidation {
  const errors: string[] = [];
  if (!isRecord(raw)) {
    return { ok: false, code: "manifest_not_object", errors: ["manifest must be an object"] };
  }

  if (raw.kind !== "ProviderManifest" && raw.kind !== undefined) {
    errors.push(`unexpected kind: ${String(raw.kind)}`);
  }

  const contractVersion = raw.contract_version;
  if (contractVersion !== RUNTIME_CONTRACT_VERSION && contractVersion !== 1) {
    errors.push(
      `incompatible contract_version: ${String(contractVersion)} (need ${RUNTIME_CONTRACT_VERSION})`,
    );
  }

  const executorId = raw.executor_id;
  if (typeof executorId !== "string" || executorId.trim() === "") {
    errors.push("executor_id required (non-empty string)");
  }

  const version = raw.version;
  if (typeof version !== "string" || version.trim() === "") {
    errors.push("version required");
  }

  const entrypoint = raw.entrypoint;
  if (typeof entrypoint !== "string" || entrypoint.trim() === "") {
    errors.push("entrypoint required");
  }

  const providerKind = raw.provider_kind;
  if (typeof providerKind !== "string" || !KINDS.has(providerKind)) {
    errors.push("provider_kind must be builtin|external|adapter|native");
  }

  const capsRaw = raw.capabilities;
  if (!Array.isArray(capsRaw)) {
    errors.push("capabilities must be an array");
  } else {
    for (const c of capsRaw) {
      if (typeof c !== "string" || !isKnownCapabilityId(c)) {
        errors.push(`unknown or invalid capability: ${String(c)}`);
      }
    }
  }

  const opsRaw = raw.supported_operations;
  if (!Array.isArray(opsRaw)) {
    errors.push("supported_operations must be an array");
  } else {
    for (const op of opsRaw) {
      if (typeof op !== "string" || !ALL_OPS.has(op)) {
        errors.push(`unknown operation: ${String(op)}`);
      }
    }
  }

  // Honesty: if process.pause capability claimed, pause must be in supported_operations.
  if (Array.isArray(capsRaw) && Array.isArray(opsRaw)) {
    if (capsRaw.includes("process.pause") && !opsRaw.includes("pause")) {
      errors.push("capability process.pause requires supported_operations to include pause");
    }
    if (capsRaw.includes("process.resume") && !opsRaw.includes("resume")) {
      errors.push("capability process.resume requires supported_operations to include resume");
    }
    if (opsRaw.includes("pause") && !capsRaw.includes("process.pause")) {
      errors.push("operation pause requires capability process.pause (no silent pause)");
    }
  }

  const envReq = raw.env_requirements;
  if (envReq !== undefined && !Array.isArray(envReq)) {
    errors.push("env_requirements must be an array when present");
  } else if (Array.isArray(envReq)) {
    for (const e of envReq) {
      if (typeof e !== "string") errors.push("env_requirements entries must be strings");
    }
  }

  if (errors.length > 0) {
    return { ok: false, code: "manifest_invalid", errors };
  }

  const manifest: ProviderManifest = {
    kind: "ProviderManifest",
    contract_version: RUNTIME_CONTRACT_VERSION,
    executor_id: String(executorId).trim(),
    display_name:
      typeof raw.display_name === "string" && raw.display_name.trim()
        ? raw.display_name.trim()
        : String(executorId).trim(),
    version: String(version).trim(),
    provider_kind: providerKind as ProviderKind,
    entrypoint: String(entrypoint).trim(),
    env_requirements: Array.isArray(envReq)
      ? (envReq as string[]).filter((e) => typeof e === "string")
      : [],
    capabilities: capsRaw as CapabilityId[],
    supported_operations: opsRaw as ExecutorOperation[],
    vendor_label:
      typeof raw.vendor_label === "string" ? raw.vendor_label : undefined,
    limitations: Array.isArray(raw.limitations)
      ? (raw.limitations as unknown[]).filter((x): x is string => typeof x === "string")
      : [],
  };

  return { ok: true, manifest };
}

/** Built-in deterministic stub executor for contract tests / offline Core. */
export function builtinStubManifest(): ProviderManifest {
  return {
    kind: "ProviderManifest",
    contract_version: RUNTIME_CONTRACT_VERSION,
    executor_id: "evolveloop.stub",
    display_name: "EvolveLoop Stub Executor",
    version: "1.0.0",
    provider_kind: "builtin",
    entrypoint: "runtime-contracts/stub",
    env_requirements: [],
    capabilities: [
      "executor.discover",
      "executor.health",
      "executor.prepare",
      "process.start",
      "process.inspect",
      "process.cancel",
    ],
    supported_operations: [
      "discover",
      "describe",
      "healthCheck",
      "capabilities",
      "prepare",
      "start",
      "invoke",
      "inspect",
      "cancel",
      "terminate",
    ],
    limitations: [
      "No pause/resume/stream — not announced",
      "In-process async simulation only",
      "Not a vendor harness",
    ],
  };
}

/** Example adapter-shaped manifest that honestly omits pause. */
export function builtinNoPauseAdapterManifest(): ProviderManifest {
  return {
    kind: "ProviderManifest",
    contract_version: RUNTIME_CONTRACT_VERSION,
    executor_id: "evolveloop.adapter.nopause",
    display_name: "No-Pause Adapter Fixture",
    version: "1.0.0",
    provider_kind: "adapter",
    entrypoint: "runtime-contracts/nopause",
    env_requirements: [],
    capabilities: [
      "executor.discover",
      "executor.health",
      "process.start",
      "process.inspect",
      "process.cancel",
    ],
    supported_operations: [
      "discover",
      "describe",
      "healthCheck",
      "capabilities",
      "prepare",
      "start",
      "invoke",
      "inspect",
      "cancel",
      "terminate",
    ],
    vendor_label: "fixture",
    limitations: ["pause unsupported — returns unsupported, never simulates"],
  };
}
