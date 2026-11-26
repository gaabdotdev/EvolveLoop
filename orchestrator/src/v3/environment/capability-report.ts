/**
 * V5.1 M02 — Capability report helpers (core vs optional).
 */

import type {
  CapabilityEntry,
  CapabilityState,
  EnvironmentDoctorReport,
  EnvironmentSnapshot,
} from "./types.js";
import { discoverEnvironment, type DiscoverOptions } from "./discover.js";

export function summarizeCapabilities(caps: CapabilityEntry[]): EnvironmentDoctorReport["summary"] {
  const summary = {
    available: 0,
    missing: 0,
    incompatible: 0,
    degraded: 0,
    unverified: 0,
    blocked: 0,
  };
  for (const c of caps) {
    summary[c.state] += 1;
  }
  return summary;
}

export function filterByRequirement(
  caps: CapabilityEntry[],
  requirement: CapabilityEntry["requirement"],
): CapabilityEntry[] {
  return caps.filter((c) => c.requirement === requirement);
}

export function filterByState(
  caps: CapabilityEntry[],
  states: CapabilityState[],
): CapabilityEntry[] {
  const set = new Set(states);
  return caps.filter((c) => set.has(c.state));
}

/** Build the M02 doctor report from a snapshot (or fresh discovery). */
export function buildEnvironmentDoctorReport(
  opts: DiscoverOptions | { snapshot: EnvironmentSnapshot } = {},
): EnvironmentDoctorReport {
  const snapshot =
    "snapshot" in opts && opts.snapshot
      ? opts.snapshot
      : discoverEnvironment(opts as DiscoverOptions);

  return {
    kind: "EnvironmentDoctorReport",
    checked_at: snapshot.checked_at,
    snapshot,
    core: {
      ok: snapshot.core_ok,
      blockers: snapshot.core_blockers,
    },
    summary: summarizeCapabilities(snapshot.capabilities),
    safety: {
      auto_install: false,
      auto_agent_invoke: false,
    },
  };
}

/** Human-readable lines for CLI (no secrets). */
export function formatCapabilityMatrix(report: EnvironmentDoctorReport): string[] {
  const lines: string[] = [
    `Environment doctor — Core ${report.core.ok ? "OK" : "BLOCKED"}`,
    `checked_at: ${report.checked_at}`,
    `summary: available=${report.summary.available} missing=${report.summary.missing} incompatible=${report.summary.incompatible} degraded=${report.summary.degraded} unverified=${report.summary.unverified} blocked=${report.summary.blocked}`,
    `safety: auto_install=${report.safety.auto_install} auto_agent_invoke=${report.safety.auto_agent_invoke}`,
    "",
    "=== CORE ===",
  ];
  for (const c of filterByRequirement(report.snapshot.capabilities, "core")) {
    lines.push(formatCapLine(c));
  }
  lines.push("", "=== OPTIONAL ===");
  for (const c of filterByRequirement(report.snapshot.capabilities, "optional")) {
    lines.push(formatCapLine(c));
  }
  if (report.core.blockers.length) {
    lines.push("", "Core blockers:");
    for (const b of report.core.blockers) lines.push(`  - ${b}`);
  }
  for (const n of report.snapshot.notes) {
    lines.push(`note: ${n}`);
  }
  return lines;
}

function formatCapLine(c: CapabilityEntry): string {
  const ver = c.version ? ` ver=${c.version}` : "";
  const path = c.path ? ` path=${c.path}` : "";
  return `[${c.state}] ${c.name} (${c.category})${ver}${path} — ${c.depends_on_resource}; impact: ${c.impact_if_absent}; fix: ${c.remediation}`;
}
