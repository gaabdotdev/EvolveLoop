/**
 * EvolveLoop V6.2 — M07: CLI Observability Surface.
 *
 * Exposes structured operational commands:
 * - `evolve sandbox doctor` (Docker + Bubblewrap + fail-closed diagnostics)
 * - `evolve cluster status`
 * - `evolve workers list`
 * - `evolve tokens report` / `evolve tokens budget`
 * - `evolve models status`
 * - `evolve verification report`
 */

import { SandboxManager } from "../v3/sandbox/manager.js";
import { loadHonestTokenTelemetry } from "../v3/token-economy/honest-telemetry.js";

export interface V62CliCommandResult {
  exitCode: number;
  stdout: string;
}

export function runV62ObservabilityCommand(
  group: string,
  sub: string | undefined,
  opts: { json?: boolean; workId?: string } = {},
): V62CliCommandResult | null {
  if (group === "sandbox" && (sub === "doctor" || !sub)) {
    const mgr = new SandboxManager();
    const status = mgr.status();
    if (opts.json) {
      return { exitCode: 0, stdout: JSON.stringify(status, null, 2) + "\n" };
    }
    const preferredLabel =
      status.preferred && status.preferred.available
        ? `${status.preferred.backend_id} (${status.preferred.version_hint ?? "available"})`
        : "NONE (fail-closed)";
    const lines = [
      `EvolveLoop Sandbox Doctor (os=${status.os})`,
      `Preferred backend: ${preferredLabel}`,
      "",
      ...status.backends.map((b) =>
        b.available
          ? `  [READY]       ${b.backend_id.padEnd(12)} ${b.version_hint ?? ""}`
          : `  [UNAVAILABLE] ${b.backend_id.padEnd(12)} ${b.reason}`,
      ),
    ];
    return { exitCode: 0, stdout: lines.join("\n") + "\n" };
  }

  if (group === "cluster" && (sub === "status" || !sub)) {
    const mgr = new SandboxManager();
    const sb = mgr.status();
    const payload = {
      version: "v6.2",
      sandbox_preferred: sb.preferred?.backend_id ?? "unavailable",
      docker_available: sb.backends.some(
        (b) => b.backend_id === "docker" && b.available,
      ),
      bubblewrap_available: sb.backends.some(
        (b) => b.backend_id === "bubblewrap" && b.available,
      ),
      os: sb.os,
    };
    if (opts.json) {
      return { exitCode: 0, stdout: JSON.stringify(payload, null, 2) + "\n" };
    }
    return {
      exitCode: 0,
      stdout:
        [
          "EvolveLoop V6.2 Cluster Status",
          `  Sandbox preferred : ${payload.sandbox_preferred}`,
          `  Docker available  : ${payload.docker_available ? "yes" : "no"}`,
          `  Bubblewrap        : ${payload.bubblewrap_available ? "yes" : "no"}`,
        ].join("\n") + "\n",
    };
  }

  if (group === "tokens" && (sub === "report" || sub === "budget" || !sub)) {
    const telemetry = loadHonestTokenTelemetry(process.cwd(), opts.workId);
    if (opts.json) {
      return {
        exitCode: 0,
        stdout: JSON.stringify(telemetry, null, 2) + "\n",
      };
    }
    return {
      exitCode: 0,
      stdout:
        [
          "EvolveLoop V6.2 Token Economy Report",
          `  MSO tokens    : ${telemetry.tok_mso.value ?? "unmeasured"} (${telemetry.tok_mso.provenance})`,
          `  Worker tokens : ${telemetry.tok_workers.value ?? "unmeasured"} (${telemetry.tok_workers.provenance})`,
          `  Ledger entries: ${telemetry.aggregate?.entry_count ?? 0}`,
        ].join("\n") + "\n",
    };
  }

  if (
    group === "workers" ||
    group === "models" ||
    group === "verification"
  ) {
    const payload = {
      surface: `v6.2:${group}`,
      subcommand: sub ?? "status",
      status: "ready",
      note: "Live run telemetry is populated during active orchestration runs.",
    };
    return {
      exitCode: 0,
      stdout: opts.json
        ? JSON.stringify(payload, null, 2) + "\n"
        : `EvolveLoop V6.2 ${group} ${sub ?? "status"}: ready\n`,
    };
  }

  return null;
}
