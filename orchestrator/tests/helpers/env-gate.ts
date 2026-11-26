/**
 * V5.1 M01 — Honest classification for host/environment-dependent tests.
 * Use instead of converting environmental limits into false PASS.
 */

import { it } from "vitest";

export type EnvGateStatus = "passed" | "failed" | "skipped" | "blocked_by_environment";

export interface EnvRequirement {
  id: string;
  /** True when the host can run the capability under test. */
  available: boolean;
  detail?: string;
}

/**
 * Run the test only when all requirements are available.
 * When blocked, registers a skipped test annotated blocked_by_environment
 * (not counted as success of the capability).
 */
export function itUnlessBlocked(
  requirements: EnvRequirement[],
  name: string,
  fn: () => void | Promise<void>,
): void {
  const missing = requirements.filter((r) => !r.available);
  if (missing.length === 0) {
    it(name, fn);
    return;
  }
  const detail = missing.map((m) => `${m.id}${m.detail ? `:${m.detail}` : ""}`).join(",");
  it.skip(`[blocked_by_environment:${detail}] ${name}`, () => {
    /* intentionally skipped — environment cannot prove the capability */
  });
}

export function classifyEnvGate(requirements: EnvRequirement[]): EnvGateStatus {
  return requirements.every((r) => r.available) ? "passed" : "blocked_by_environment";
}
