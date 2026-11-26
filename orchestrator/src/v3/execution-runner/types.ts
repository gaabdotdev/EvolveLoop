/**
 * ExecutionRunner — single choke point for external process spawn (V0-SEC-01).
 */

import type { CapabilityAction, SandboxProfile } from "../security/types.js";
import type { AuthorityContext } from "../../authority/capability-authority.js";
import type { ExecutionDiagnostic, ProcessLivenessState } from "./diagnostics.js";

/**
 * V5.1 M01 / ADR-V51-012 — separate timeout layers.
 * `timeout_ms` remains the total Attempt wall-clock (compat).
 */
export interface AttemptTimeoutPolicy {
  /** Time allowed for process spawn/boot before first evidence of life. */
  spawn_boot_ms?: number;
  /** Time without stdout/stderr/heartbeat progress before soft timeout. */
  progress_idle_ms?: number;
  /** Hard wall-clock for the whole Attempt (maps to legacy timeout_ms). */
  total_ms?: number;
}

export function resolveAttemptTimeouts(
  req: Pick<ExecutionRunnerRequest, "timeout_ms" | "timeouts">,
): Required<AttemptTimeoutPolicy> {
  const total = req.timeouts?.total_ms ?? req.timeout_ms ?? 60_000;
  return {
    spawn_boot_ms: req.timeouts?.spawn_boot_ms ?? Math.min(120_000, total),
    progress_idle_ms: req.timeouts?.progress_idle_ms ?? total,
    total_ms: total,
  };
}

export interface ExecutionRunnerRequest {
  /** Absolute or workspace-relative argv[0]; resolved via realpath when existing. */
  argv: string[];
  cwd: string;
  /** Workspace root for symlink/realpath confinement. */
  workspace_root: string;
  /** @deprecated Prefer timeouts.total_ms — kept as wall-clock total. */
  timeout_ms?: number;
  /** Layered timeouts (spawn / progress / total). */
  timeouts?: AttemptTimeoutPolicy;
  /** Extra env keys beyond STRICT_ENV_ALLOWLIST (still scrubbed — never full process.env). */
  env_extra_allowlist?: string[];
  /** Optional explicit env values for allowlisted keys only. */
  env?: Record<string, string>;
  /** Max bytes kept from stdout/stderr after filter + redaction. */
  max_output_bytes?: number;
  /** Redact lines matching these regexes from captured stdout/stderr. */
  stdout_deny_patterns?: RegExp[];
  /**
   * Optional capability to check before spawn (V0-SEC-05).
   * When set, Capability Gate default-denies destructive/sensitive → blocked.
   */
  capability?: CapabilityAction;
  profile?: SandboxProfile;
  authority?: AuthorityContext;
  /** Caller already obtained approval for require_approval capabilities. */
  capability_approved?: boolean;
  /**
   * V5.1 M09A — when set, ExecutionRunner routes through authorizeInvoke
   * (identity + Work/Task context + policy) before capability gate.
   */
  governance?: {
    principal_id: string;
    principal_kind: "operator" | "agent" | "system";
    work_id: string;
    task_id: string;
    attempt_id?: string;
    subject_kind?: "tool" | "agent" | "shell" | "filesystem" | "network" | "secrets";
    subject_id?: string;
    grant_source?: "operator" | "authority" | "approval";
  };
  /** Grace period before SIGKILL after SIGTERM (default 2000) — cooperative cancel then escalate. */
  kill_grace_ms?: number;
  /**
   * When true, inherit real HOME (still only if "HOME" is allowlisted via env_extra).
   * Default false → ephemeral HOME (V0-SEC-03).
   */
  inherit_home?: boolean;
  /**
   * V1-SEC-01 — wrap spawn in bubblewrap (workspace RW, system RO, isolate /home+ssh).
   * Fail-closed: any truthy value (true | "require") blocks when bwrap is unavailable.
   * Silent host fallback is forbidden (AUD-STUB-01).
   */
  os_sandbox?: boolean | "require";
  /** V1-SEC-03 — force --unshare-net inside os_sandbox wrap. */
  unshare_net?: boolean;
  /** M01 — Dry-run mode: validates paths/env/sandbox/policy without requiring external executable or spawning. */
  dry_run?: boolean;
  /** M01 — Optional run identifier for incremental log storage. */
  run_id?: string;
  /** M01 — Optional directory for incremental stdout/stderr log persistence. */
  log_dir?: string;
  /** M01 — Optional incremental output callbacks. */
  on_stdout_chunk?: (chunk: string) => void;
  on_stderr_chunk?: (chunk: string) => void;
  /** M01 — Optional extra secret canaries to redact from argv and output. */
  secret_canaries?: string[];
  /** M01 — Skip executable version probe when true (e.g. tight unit tests). */
  skip_version_probe?: boolean;
}

export type TerminationReason =
  | "exit_zero"
  | "exit_nonzero"
  | "signal"
  | "timeout_spawn_boot"
  | "timeout_progress_idle"
  | "timeout_total"
  | "cancelled"
  | "spawn_failed"
  | "blocked"
  | "dry_run";

export interface KnownDescendantRecord {
  pid: number;
  ppid: number;
  pgid: number;
  cmdline: string;
}

export interface InvocationMetadata {
  run_id: string;
  executable: string | null;
  executable_version: string | null;
  argv_redacted: string[];
  cwd: string;
  env_effective_keys: string[];
  env_allowlist: string[];
  sandbox: {
    used: boolean;
    backend: "bubblewrap" | "none";
    isolates_home?: boolean;
    isolates_ssh?: boolean;
    unshare_net: boolean;
    restrictions: string[];
    gaps: string[];
  };
  pid: number | null;
  pgid: number | null;
  timestamps: {
    spawned_at: string | null;
    first_output_at: string | null;
    exited_at: string | null;
    collected_at: string;
  };
  output_capture: {
    incremental: boolean;
    stdout_bytes: number;
    stderr_bytes: number;
    storage_ref: string | null;
    capture_error: string | null;
  };
  exit_code: number | null;
  signal: NodeJS.Signals | null;
  termination_reason: TerminationReason;
  known_descendants: KnownDescendantRecord[];
  descendant_scan_supported: boolean;
  timeout_policy: Required<AttemptTimeoutPolicy>;
  cancel_policy: {
    method: "pgid_sigterm_then_sigkill" | "none";
    grace_ms: number;
    supported: boolean;
  };
  /** Explicit reason for every missing required field (never hidden behind generic prose). */
  missing_fields: Record<string, string>;
}

export interface ExecutionRunnerResult {
  kind: "ExecutionRunnerResult";
  status: "ok" | "timeout" | "failed" | "cancelled" | "blocked";
  code: string;
  exit_code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  duration_ms: number;
  pid?: number;
  pgid?: number;
  argv: string[];
  cwd: string;
  ephemeral_home?: string;
  /** Present when os_sandbox wrap was planned/applied. */
  os_sandbox?: {
    used: boolean;
    backend: "bubblewrap" | "none";
    isolates_home?: boolean;
    isolates_ssh?: boolean;
    gaps?: string[];
  };
  /** M01 — Full structured invocation metadata. */
  invocation?: InvocationMetadata;
  /** M01 — Structured diagnostic (EXIT_NONZERO is symptom, never automatic root cause). */
  diagnostic?: ExecutionDiagnostic;
  /** M01 — Liveness state distinguishing process_alive, heartbeat_received, useful_progress. */
  liveness?: ProcessLivenessState;
  limitations: string[];
}

export interface ExecutionHandle {
  pid: number;
  pgid: number;
  starttime?: string;
  cancel(signal?: NodeJS.Signals): { signalled: boolean; reason: string };
}

/**
 * V0-SEC-01 — single ExecutionRunner interface/port.
 * All external execution must go through an implementation of this contract.
 * (Named *Port so it does not clash with the `ExecutionRunner` class value.)
 */
export interface ExecutionRunnerPort {
  run(req: ExecutionRunnerRequest): Promise<ExecutionRunnerResult>;
  /** Short deterministic ops (git status/diff) — same path/env/gate pipeline. */
  runSync(req: ExecutionRunnerRequest): ExecutionRunnerResult;
  cancel(pid: number, signal?: NodeJS.Signals): { signalled: boolean; reason: string };
}

/** Canonical interface name from V0 metas (== ExecutionRunnerPort). */
export type ExecutionRunner = ExecutionRunnerPort;
