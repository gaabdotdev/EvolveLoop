/**
 * Structured observation. Indirect harness output is not a tool event.
 */

import type { BackendExecutionResult } from "../backends/types.js";

export type ObservationProvenance =
  | "native_event"
  | "harness_event"
  | "process_observation"
  | "filesystem_observation"
  | "test_result"
  | "provider_usage"
  | "estimated"
  | "unknown";

export interface ObservationFact {
  kind: string;
  provenance: ObservationProvenance;
  value: unknown;
}

export interface StructuredObservation {
  facts: ObservationFact[];
  limitations: string[];
}

export function observeExecution(
  result: BackendExecutionResult,
): StructuredObservation {
  const harness = result.execution_kind === "cli_harness";
  const facts: ObservationFact[] = [
    {
      kind: "process.exit_code",
      provenance: "process_observation",
      value: result.exit_code,
    },
    {
      kind: "process.duration_ms",
      provenance: "process_observation",
      value: result.duration_ms,
    },
    {
      kind: "process.status",
      provenance: "process_observation",
      value: result.status,
    },
  ];
  if (result.stdout) {
    facts.push({
      kind: harness ? "harness.stdout" : "runtime.text",
      provenance: harness ? "harness_event" : "native_event",
      value: result.stdout.slice(0, 4000),
    });
  }
  if (result.stderr) {
    facts.push({
      kind: harness ? "harness.stderr" : "runtime.stderr",
      provenance: harness ? "harness_event" : "native_event",
      value: result.stderr.slice(0, 4000),
    });
  }
  if (result.tool_calls && result.tool_calls.length > 0) {
    facts.push({
      kind: harness ? "harness.tool_calls_unobserved" : "runtime.tool_calls",
      provenance: harness ? "unknown" : "native_event",
      value: result.tool_calls.map((call) => ({ id: call.id, name: call.name })),
    });
  }
  const usageKnown = result.tokens_in !== null || result.tokens_out !== null;
  facts.push({
    kind: "usage.tokens",
    provenance: usageKnown
      ? result.cost_provenance === "reported"
        ? "provider_usage"
        : result.cost_provenance === "estimated"
          ? "estimated"
          : "unknown"
      : "unknown",
    value: {
      tokens_in: result.tokens_in,
      tokens_out: result.tokens_out,
      cost_usd: result.cost_usd,
      cost_provenance: result.cost_provenance,
    },
  });
  return {
    facts,
    limitations: result.limitations,
  };
}
