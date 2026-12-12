/**
 * V6.4 session capabilities derived from the adapter contract.
 * `partial` is the existing BackendCapabilitySupport value for partial support.
 * `unknown` is only used when this process did not observe the capability.
 */

import type { OrchestratorBackend } from "../backends/types.js";
import type { BackendCapabilitySupport } from "../backends/types.js";

export interface SessionCapability {
  support: BackendCapabilitySupport;
  evidence: string;
}

export interface ExecutionSessionCapabilities {
  streaming: SessionCapability;
  structuredEvents: SessionCapability;
  persistentNativeSession: SessionCapability;
  logicalResume: SessionCapability;
  nativeResume: SessionCapability;
  toolCallVisibility: SessionCapability;
  toolExecutionControl: SessionCapability;
  cancellation: SessionCapability;
  interactiveContinuation: SessionCapability;
  artifactCollection: SessionCapability;
  usageReporting: SessionCapability;
}

function fromAdapter(
  support: BackendCapabilitySupport,
  notes: string,
  evidence?: string,
): SessionCapability {
  return { support, evidence: evidence ?? notes };
}

export function sessionCapabilities(
  backend: OrchestratorBackend,
): ExecutionSessionCapabilities {
  const caps = backend.getCapabilities();
  const harness = backend.execution_kind === "cli_harness";
  return {
    streaming: fromAdapter(caps.streaming.support, caps.streaming.notes, caps.streaming.evidence),
    structuredEvents: harness
      ? {
          support: "unsupported",
          evidence: "CLI harness exposes process output, not a structured tool event stream",
        }
      : {
          support: "partial",
          evidence: "OpenRouter returns tool_calls on the completed JSON body, not a live stream",
        },
    persistentNativeSession: harness
      ? {
          support: "unsupported",
          evidence: "Harness session_id identifies the spawned process, not a resumable transcript",
        }
      : {
          support: "unsupported",
          evidence: "OpenRouter execute() drops the AbortController when the request finishes",
        },
    logicalResume: {
      support: "supported",
      evidence: "Repair invocations keep the MSO session_id and write a new prompt file",
    },
    nativeResume: {
      support: "unsupported",
      evidence: "No current adapter continues the provider's own conversation",
    },
    toolCallVisibility: harness
      ? {
          support: "unsupported",
          evidence: "Internal harness tool calls are not emitted to the Core",
        }
      : fromAdapter(
          caps.tool_calling.support,
          caps.tool_calling.notes,
          caps.tool_calling.evidence,
        ),
    toolExecutionControl: harness
      ? {
          support: "unsupported",
          evidence: "Tools run inside the harness process",
        }
      : {
          support: "supported",
          evidence: "Core tool loop executes only complete calls that Capability Authority allows",
        },
    cancellation: fromAdapter(
      caps.cancellation.support,
      caps.cancellation.notes,
      caps.cancellation.evidence,
    ),
    interactiveContinuation: {
      support: "partial",
      evidence: "A new invocation can carry a repair instruction. The sent prompt file is not rewritten",
    },
    artifactCollection: {
      support: "partial",
      evidence: "Stdout, stderr, exit code, and validator command results are stored. Full workspace snapshot is not",
    },
    usageReporting: fromAdapter(
      caps.token_accounting.support,
      caps.token_accounting.notes,
      caps.token_accounting.evidence,
    ),
  };
}
