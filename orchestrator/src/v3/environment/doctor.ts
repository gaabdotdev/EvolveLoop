/**
 * V5.1 M02 — Environment doctor entry (extends evolve runtime doctor).
 */

import { buildEnvironmentDoctorReport, formatCapabilityMatrix } from "./capability-report.js";
import type { DiscoverOptions } from "./discover.js";
import type { EnvironmentDoctorReport } from "./types.js";
import { resolveEvolveConfig, configInspectReport } from "./config-resolve.js";

export interface EnvironmentDoctorOptions extends DiscoverOptions {
  /** Include resolved config provenance in report. */
  include_config?: boolean;
}

export interface CombinedDoctorPayload {
  kind: "EvolveDoctorReport";
  environment: EnvironmentDoctorReport;
  config?: unknown;
  /** Legacy runtime doctor checks (optional attach). */
  runtime?: unknown;
}

export function runEnvironmentDoctor(
  opts: EnvironmentDoctorOptions = {},
): CombinedDoctorPayload {
  const environment = buildEnvironmentDoctorReport(opts);
  const payload: CombinedDoctorPayload = {
    kind: "EvolveDoctorReport",
    environment,
  };
  if (opts.include_config) {
    const resolved = resolveEvolveConfig({
      workspace: opts.workspace,
    });
    payload.config = configInspectReport(resolved);
  }
  return payload;
}

export function printEnvironmentDoctor(
  opts: EnvironmentDoctorOptions = {},
): { report: CombinedDoctorPayload; lines: string[]; exitCode: number } {
  const report = runEnvironmentDoctor(opts);
  const lines = formatCapabilityMatrix(report.environment);
  return {
    report,
    lines,
    exitCode: report.environment.core.ok ? 0 : 2,
  };
}
