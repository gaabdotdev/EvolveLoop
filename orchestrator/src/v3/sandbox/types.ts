/**
 * Sandbox backend contracts — OS isolation, not git worktree.
 */

import type { SandboxProfile } from "../security/types.js";

export type SandboxBackendId = "docker" | "bubblewrap" | "unavailable";

export type SandboxAvailability =
  | { available: true; backend_id: SandboxBackendId; version_hint?: string; notes: string[] }
  | { available: false; backend_id: SandboxBackendId; reason: string; notes: string[] };

export interface SandboxExecRequest {
  argv: string[];
  cwd?: string;
  env?: Record<string, string>;
  profile: SandboxProfile;
  /** Injected secrets (never logged). */
  secrets?: Record<string, string>;
  stdin?: string;
}

/** Evidence captured before controlled container cleanup. */
export interface DockerExecEvidence {
  container_id: string;
  image_digest: string | null;
  command: string;
  exit_code: number | null;
  status: string;
  stdout_ref: string | null;
  stderr_ref: string | null;
  workspace_id: string | null;
  workspace_hash: string | null;
  started_at: string;
  finished_at: string;
  duration_ms: number;
  cleanup_status: "completed" | "failed" | "skipped" | "partial";
  evidence_path?: string;
}

export interface SandboxExecResult {
  kind: "SandboxExecResult";
  backend_id: SandboxBackendId;
  exit_code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timed_out: boolean;
  duration_ms: number;
  pid?: number;
  pgid?: number;
  starttime?: string;
  blocked?: boolean;
  block_reason?: string;
  limitations: string[];
  /** Present when the docker backend completed create→collect→cleanup. */
  docker_evidence?: DockerExecEvidence;
}

export interface SandboxBackend {
  readonly backend_id: SandboxBackendId;
  probe(): SandboxAvailability;
  exec(request: SandboxExecRequest): Promise<SandboxExecResult>;
}
