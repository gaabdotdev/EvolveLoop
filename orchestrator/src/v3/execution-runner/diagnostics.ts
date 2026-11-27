/**
 * M01 — Structured Execution Diagnostics, Error Classification & Process Liveness.
 *
 * Design rules:
 * - EXIT_NONZERO is a symptom, never an automatic root cause.
 * - Auth failure (AUTH_FAILED) is separated from provider/network unavailability (PROVIDER_UNAVAILABLE)
 *   and quota/rate-limit (RATE_LIMITED).
 * - Network failures are separated from process/sandbox/permission failures.
 * - Operation/Attempt failures and timeouts NEVER automatically terminate the Master Work.
 */

import { redactSecrets } from "../../evidence/secret-redaction.js";

export const EXECUTION_DIAGNOSTIC_CODES = [
  "SPAWN_FAILED",
  "EXIT_NONZERO",
  "TIMEOUT",
  "AUTH_FAILED",
  "PROVIDER_UNAVAILABLE",
  "RATE_LIMITED",
  "SANDBOX_DENIED",
  "PERMISSION_DENIED",
  "PROCESS_ORPHANED",
  "OUTPUT_CAPTURE_FAILED",
  "CANCEL_FAILED",
  "CAPABILITY_UNSUPPORTED",
  "VERSION_INCOMPATIBLE",
  "UNKNOWN_FAILURE",
] as const;

export type ExecutionDiagnosticCode = (typeof EXECUTION_DIAGNOSTIC_CODES)[number];

export type DiagnosticCategory =
  | "auth"
  | "network"
  | "provider"
  | "quota"
  | "sandbox"
  | "permission"
  | "process"
  | "timeout"
  | "capability"
  | "version"
  | "output"
  | "unknown";

export interface ExecutionDiagnostic {
  /** Surface symptom code (e.g. EXIT_NONZERO, TIMEOUT, SPAWN_FAILED). */
  symptom_code: ExecutionDiagnosticCode;
  /** Underlying diagnosed cause; for EXIT_NONZERO this is NEVER EXIT_NONZERO itself. */
  root_cause_code: ExecutionDiagnosticCode;
  category: DiagnosticCategory;
  recoverable: boolean;
  /** Operation/attempt diagnostic NEVER terminates the Master Work by itself. */
  work_terminated: false;
  summary: string;
  evidence: string[];
}

export interface DiagnosticInput {
  code?: string;
  status?: "ok" | "timeout" | "failed" | "cancelled" | "blocked";
  exit_code?: number | null;
  signal?: NodeJS.Signals | null;
  stdout?: string;
  stderr?: string;
  spawn_error?: string;
  sandbox_error?: string;
  output_capture_error?: string;
  cancel_error?: string;
  orphaned_pids?: number[];
  http_status?: number;
}

const RATE_LIMIT_RE =
  /\b429\b|too many requests|usage limit|quota exceeded|rate[- ]limit(?:ing)?\s+(?:exceeded|reached|error)|spend limit|actionrequirederror/i;
const AUTH_RE =
  /unauthorized|invalid[_ -]?api[_ -]?key|authentication failed|auth[_ -]?failed|not logged in|login required|expired token|401\b/i;
const PROVIDER_NET_RE =
  /econnrefused|enotfound|eai_again|econnreset|enetunreach|ehostunreach|etimedout|socket hang up|network error|provider unavailable|service unavailable|502\b|503\b|504\b/i;
const SANDBOX_RE =
  /bwrap|bubblewrap|os_sandbox|sandbox|seccomp|landlock|operation not permitted in sandbox|unshare/i;
const PERMISSION_RE =
  /eacces|eperm|permission denied|capability_blocked|governance_denied|consent_required|forbidden|403\b/i;
const VERSION_RE =
  /version incompatible|unsupported version|minimum version|version mismatch|too old/i;
const CAPABILITY_RE =
  /capability_unsupported|unsupported capability|does not support|not supported/i;

export function classifyExecutionDiagnostic(input: DiagnosticInput): ExecutionDiagnostic {
  const blob = [
    input.code,
    input.spawn_error,
    input.sandbox_error,
    input.output_capture_error,
    input.cancel_error,
    input.stderr,
    input.stdout,
  ]
    .filter(Boolean)
    .join("\n");

  const evidence: string[] = [];
  if (input.exit_code != null) evidence.push(`exit_code=${input.exit_code}`);
  if (input.signal) evidence.push(`signal=${input.signal}`);
  if (input.http_status != null) evidence.push(`http_status=${input.http_status}`);
  if (input.spawn_error) evidence.push(`spawn_error=${input.spawn_error}`);
  if (input.sandbox_error) evidence.push(`sandbox_error=${input.sandbox_error}`);
  if (input.output_capture_error) evidence.push(`output_capture_error=${input.output_capture_error}`);
  if (input.cancel_error) evidence.push(`cancel_error=${input.cancel_error}`);
  if (input.orphaned_pids?.length) {
    evidence.push(`orphaned_pids=${input.orphaned_pids.join(",")}`);
  }

  // Specific operational failures first
  if (input.orphaned_pids && input.orphaned_pids.length > 0) {
    return {
      symptom_code: "PROCESS_ORPHANED",
      root_cause_code: "PROCESS_ORPHANED",
      category: "process",
      recoverable: true,
      work_terminated: false,
      summary: `Surviving descendant processes detected: ${input.orphaned_pids.join(", ")}`,
      evidence,
    };
  }

  if (input.cancel_error) {
    return {
      symptom_code: "CANCEL_FAILED",
      root_cause_code: "CANCEL_FAILED",
      category: "process",
      recoverable: true,
      work_terminated: false,
      summary: `Process cancellation failed: ${input.cancel_error}`,
      evidence,
    };
  }

  if (input.output_capture_error) {
    return {
      symptom_code: "OUTPUT_CAPTURE_FAILED",
      root_cause_code: "OUTPUT_CAPTURE_FAILED",
      category: "output",
      recoverable: true,
      work_terminated: false,
      summary: `Incremental output capture failed: ${input.output_capture_error}`,
      evidence,
    };
  }

  if (input.spawn_error || input.code === "SPAWN_FAILED") {
    const isPerm = PERMISSION_RE.test(blob);
    return {
      symptom_code: "SPAWN_FAILED",
      root_cause_code: isPerm ? "PERMISSION_DENIED" : "SPAWN_FAILED",
      category: isPerm ? "permission" : "process",
      recoverable: true,
      work_terminated: false,
      summary: `Process spawn failed${input.spawn_error ? `: ${input.spawn_error}` : ""}`,
      evidence,
    };
  }

  if (input.status === "timeout" || input.code === "TIMEOUT") {
    return {
      symptom_code: "TIMEOUT",
      root_cause_code: "TIMEOUT",
      category: "timeout",
      recoverable: true,
      work_terminated: false,
      summary: "Operation/Attempt timed out; Master Work remains open for recovery or retry",
      evidence,
    };
  }

  if (input.sandbox_error || input.code === "OS_SANDBOX_UNAVAILABLE" || SANDBOX_RE.test(blob)) {
    const symptom: ExecutionDiagnosticCode =
      input.exit_code != null && input.exit_code !== 0 ? "EXIT_NONZERO" : "SANDBOX_DENIED";
    return {
      symptom_code: symptom,
      root_cause_code: "SANDBOX_DENIED",
      category: "sandbox",
      recoverable: true,
      work_terminated: false,
      summary: "Sandbox constraint or unavailability blocked execution",
      evidence,
    };
  }

  const symptom: ExecutionDiagnosticCode =
    input.exit_code != null && input.exit_code !== 0
      ? "EXIT_NONZERO"
      : input.code && (EXECUTION_DIAGNOSTIC_CODES as readonly string[]).includes(input.code)
        ? (input.code as ExecutionDiagnosticCode)
        : "UNKNOWN_FAILURE";

  if (input.http_status === 429 || RATE_LIMIT_RE.test(blob)) {
    return {
      symptom_code: symptom,
      root_cause_code: "RATE_LIMITED",
      category: "quota",
      recoverable: true,
      work_terminated: false,
      summary: "Provider rate limit or usage quota reached (recoverable via alternate runtime/provider)",
      evidence,
    };
  }

  if (input.http_status === 401 || AUTH_RE.test(blob)) {
    return {
      symptom_code: symptom,
      root_cause_code: "AUTH_FAILED",
      category: "auth",
      recoverable: true,
      work_terminated: false,
      summary: "Authentication failed or credentials missing/expired",
      evidence,
    };
  }

  if (
    input.http_status === 502 ||
    input.http_status === 503 ||
    input.http_status === 504 ||
    PROVIDER_NET_RE.test(blob)
  ) {
    return {
      symptom_code: symptom,
      root_cause_code: "PROVIDER_UNAVAILABLE",
      category: "network",
      recoverable: true,
      work_terminated: false,
      summary: "Provider or network endpoint unavailable",
      evidence,
    };
  }

  if (input.http_status === 403 || PERMISSION_RE.test(blob)) {
    return {
      symptom_code: symptom,
      root_cause_code: "PERMISSION_DENIED",
      category: "permission",
      recoverable: true,
      work_terminated: false,
      summary: "Permission, consent, or capability policy denied execution",
      evidence,
    };
  }

  if (VERSION_RE.test(blob)) {
    return {
      symptom_code: symptom,
      root_cause_code: "VERSION_INCOMPATIBLE",
      category: "version",
      recoverable: false,
      work_terminated: false,
      summary: "Executor or adapter version is incompatible",
      evidence,
    };
  }

  if (CAPABILITY_RE.test(blob)) {
    return {
      symptom_code: symptom,
      root_cause_code: "CAPABILITY_UNSUPPORTED",
      category: "capability",
      recoverable: false,
      work_terminated: false,
      summary: "Requested operation capability is not supported by this executor",
      evidence,
    };
  }

  return {
    symptom_code: symptom,
    root_cause_code: "UNKNOWN_FAILURE",
    category: "unknown",
    recoverable: true,
    work_terminated: false,
    summary:
      symptom === "EXIT_NONZERO"
        ? `Process exited with non-zero code (${input.exit_code ?? "null"}) without a specific known error signature`
        : "Execution failed without a specific known error signature",
    evidence,
  };
}

export interface ProcessLivenessState {
  process_alive: boolean;
  heartbeat_received: boolean;
  useful_progress: boolean;
  last_output_at: string | null;
  silent_duration_ms: number;
  diagnosis:
    | "active_output"
    | "heartbeat_only_no_output"
    | "alive_silent_within_budget"
    | "alive_silent_idle"
    | "exited";
}

export function diagnoseProcessLiveness(params: {
  process_alive: boolean;
  heartbeat_received: boolean;
  last_output_at: string | null;
  now_ms?: number;
  spawned_at_ms: number;
  progress_idle_ms: number;
}): ProcessLivenessState {
  const now = params.now_ms ?? Date.now();
  const lastActivityMs = params.last_output_at
    ? Date.parse(params.last_output_at)
    : params.spawned_at_ms;
  const silentDurationMs = Math.max(0, now - lastActivityMs);
  const usefulProgress = params.last_output_at !== null && silentDurationMs < params.progress_idle_ms;

  if (!params.process_alive) {
    return {
      process_alive: false,
      heartbeat_received: params.heartbeat_received,
      useful_progress: false,
      last_output_at: params.last_output_at,
      silent_duration_ms: silentDurationMs,
      diagnosis: "exited",
    };
  }

  if (usefulProgress) {
    return {
      process_alive: true,
      heartbeat_received: params.heartbeat_received,
      useful_progress: true,
      last_output_at: params.last_output_at,
      silent_duration_ms: silentDurationMs,
      diagnosis: "active_output",
    };
  }

  if (params.heartbeat_received && params.last_output_at === null) {
    return {
      process_alive: true,
      heartbeat_received: true,
      useful_progress: false,
      last_output_at: null,
      silent_duration_ms: silentDurationMs,
      diagnosis: "heartbeat_only_no_output",
    };
  }

  return {
    process_alive: true,
    heartbeat_received: params.heartbeat_received,
    useful_progress: false,
    last_output_at: params.last_output_at,
    silent_duration_ms: silentDurationMs,
    diagnosis:
      silentDurationMs < params.progress_idle_ms
        ? "alive_silent_within_budget"
        : "alive_silent_idle",
  };
}

const SECRET_FLAG_RE = /^--(api[-_]?key|token|secret|password|auth|bearer|credential)s?$/i;

/**
 * Redacts secrets from argv while preserving command structure.
 */
export function redactArgv(argv: string[], extraCanaries?: string[]): string[] {
  const out: string[] = [];
  let redactNext = false;
  for (const arg of argv) {
    if (redactNext) {
      out.push("[REDACTED_SECRET]");
      redactNext = false;
      continue;
    }
    const eqIdx = arg.indexOf("=");
    if (eqIdx > 0) {
      const flag = arg.slice(0, eqIdx);
      if (SECRET_FLAG_RE.test(flag) || /(?:KEY|SECRET|TOKEN|PASSWORD)$/i.test(flag)) {
        out.push(`${flag}=[REDACTED_SECRET]`);
        continue;
      }
    }
    if (SECRET_FLAG_RE.test(arg)) {
      out.push(arg);
      redactNext = true;
      continue;
    }
    out.push(redactSecrets(arg, { extraCanaries, redactSensitivePaths: true }));
  }
  return out;
}
