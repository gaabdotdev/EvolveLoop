/**
 * V5.1 M03 — Typed capability catalog + validation.
 */

import type {
  CapabilityDescriptor,
  CapabilityId,
  CapabilityRisk,
} from "./types.js";
import { RUNTIME_CONTRACT_VERSION } from "./types.js";

const CATALOG: Record<CapabilityId, Omit<CapabilityDescriptor, "kind" | "version" | "health">> = {
  "agent.reasoning": {
    id: "agent.reasoning",
    risk: "medium",
    required_permissions: ["agent.invoke"],
    implementation: "native",
    compatibility: { min_contract_version: 1 },
    limitations: ["Requires Agent Runtime (M05) or authorized adapter"],
  },
  "agent.code_execution": {
    id: "agent.code_execution",
    risk: "high",
    required_permissions: ["shell.execute", "filesystem.write"],
    implementation: "adapter",
    compatibility: { min_contract_version: 1 },
    limitations: ["Side effects in workspace; approval may be required"],
  },
  "process.start": {
    id: "process.start",
    risk: "medium",
    required_permissions: ["process.start"],
    implementation: "adapter",
    compatibility: { min_contract_version: 1 },
    limitations: ["Core-owned spawn only"],
  },
  "process.inspect": {
    id: "process.inspect",
    risk: "low",
    required_permissions: ["process.inspect"],
    implementation: "adapter",
    compatibility: { min_contract_version: 1 },
    limitations: [],
  },
  "process.cancel": {
    id: "process.cancel",
    risk: "medium",
    required_permissions: ["process.cancel"],
    implementation: "adapter",
    compatibility: { min_contract_version: 1 },
    limitations: ["cancel accepted ≠ process terminated"],
  },
  "process.pause": {
    id: "process.pause",
    risk: "medium",
    required_permissions: ["process.pause"],
    implementation: "adapter",
    compatibility: { min_contract_version: 1 },
    limitations: ["Must not be announced unless truly supported"],
  },
  "process.resume": {
    id: "process.resume",
    risk: "medium",
    required_permissions: ["process.resume"],
    implementation: "adapter",
    compatibility: { min_contract_version: 1 },
    limitations: ["resume requested ≠ resumed"],
  },
  "process.terminate": {
    id: "process.terminate",
    risk: "high",
    required_permissions: ["process.terminate"],
    implementation: "adapter",
    compatibility: { min_contract_version: 1 },
    limitations: ["Hard kill; may leave partial effects"],
  },
  "process.stream": {
    id: "process.stream",
    risk: "low",
    required_permissions: ["process.inspect"],
    implementation: "adapter",
    compatibility: { min_contract_version: 1 },
    limitations: ["Optional; file-backed stdio is the durable fallback"],
  },
  "filesystem.read": {
    id: "filesystem.read",
    risk: "low",
    required_permissions: ["filesystem.read"],
    implementation: "deterministic",
    compatibility: { min_contract_version: 1 },
    limitations: ["Workspace-scoped by policy"],
  },
  "filesystem.write": {
    id: "filesystem.write",
    risk: "high",
    required_permissions: ["filesystem.write"],
    implementation: "deterministic",
    compatibility: { min_contract_version: 1 },
    limitations: ["Default deny without grant/approval"],
  },
  "shell.execute": {
    id: "shell.execute",
    risk: "critical",
    required_permissions: ["shell.execute"],
    implementation: "deterministic",
    compatibility: { min_contract_version: 1 },
    limitations: ["Default deny; approval for sensitive"],
  },
  "git.commit": {
    id: "git.commit",
    risk: "high",
    required_permissions: ["git.mutate"],
    implementation: "deterministic",
    compatibility: { min_contract_version: 1 },
    limitations: ["Mutates VCS; approval recommended"],
  },
  "mcp.tools.invoke": {
    id: "mcp.tools.invoke",
    risk: "high",
    required_permissions: ["mcp.invoke"],
    implementation: "provider",
    compatibility: { min_contract_version: 1 },
    limitations: ["Requires MCP consent (M09A)"],
  },
  "memory.read": {
    id: "memory.read",
    risk: "low",
    required_permissions: ["memory.read"],
    implementation: "native",
    compatibility: { min_contract_version: 1 },
    limitations: ["Continuity memory is M08B"],
  },
  "memory.write": {
    id: "memory.write",
    risk: "medium",
    required_permissions: ["memory.write"],
    implementation: "native",
    compatibility: { min_contract_version: 1 },
    limitations: ["Continuity memory is M08B"],
  },
  "executor.prepare": {
    id: "executor.prepare",
    risk: "low",
    required_permissions: [],
    implementation: "native",
    compatibility: { min_contract_version: 1 },
    limitations: ["No side effects beyond validation"],
  },
  "executor.recover": {
    id: "executor.recover",
    risk: "medium",
    required_permissions: ["executor.recover"],
    implementation: "native",
    compatibility: { min_contract_version: 1 },
    limitations: ["Uses persistence-min recovery; does not auto-close Work"],
  },
  "executor.health": {
    id: "executor.health",
    risk: "low",
    required_permissions: [],
    implementation: "native",
    compatibility: { min_contract_version: 1 },
    limitations: [],
  },
  "executor.discover": {
    id: "executor.discover",
    risk: "low",
    required_permissions: [],
    implementation: "native",
    compatibility: { min_contract_version: 1 },
    limitations: ["Discovery ≠ authorization"],
  },
};

export function listKnownCapabilityIds(): CapabilityId[] {
  return Object.keys(CATALOG) as CapabilityId[];
}

export function getCapabilityDescriptor(id: CapabilityId): CapabilityDescriptor {
  const base = CATALOG[id];
  return {
    kind: "CapabilityDescriptor",
    version: RUNTIME_CONTRACT_VERSION,
    ...base,
  };
}

export function isKnownCapabilityId(id: string): id is CapabilityId {
  return id in CATALOG;
}

export function describeCapabilities(
  ids: readonly CapabilityId[],
): CapabilityDescriptor[] {
  return ids.map(getCapabilityDescriptor);
}

export function maxRisk(ids: readonly CapabilityId[]): CapabilityRisk {
  const order: CapabilityRisk[] = ["low", "medium", "high", "critical"];
  let max: CapabilityRisk = "low";
  for (const id of ids) {
    const r = CATALOG[id]?.risk ?? "medium";
    if (order.indexOf(r) > order.indexOf(max)) max = r;
  }
  return max;
}

export function validateCapabilitySet(
  ids: readonly string[],
): { ok: true; ids: CapabilityId[] } | { ok: false; unknown: string[] } {
  const unknown = ids.filter((id) => !isKnownCapabilityId(id));
  if (unknown.length > 0) return { ok: false, unknown };
  return { ok: true, ids: ids as CapabilityId[] };
}

/** Capability → operations that typically implement it. */
export function operationsForCapability(
  id: CapabilityId,
): readonly string[] {
  const map: Partial<Record<CapabilityId, readonly string[]>> = {
    "process.start": ["prepare", "start", "invoke"],
    "process.inspect": ["inspect", "healthCheck"],
    "process.cancel": ["cancel"],
    "process.pause": ["pause"],
    "process.resume": ["resume"],
    "process.terminate": ["terminate"],
    "process.stream": ["stream", "readOutput"],
    "executor.prepare": ["prepare"],
    "executor.recover": ["recover"],
    "executor.health": ["healthCheck"],
    "executor.discover": ["discover", "describe", "capabilities"],
  };
  return map[id] ?? [];
}
