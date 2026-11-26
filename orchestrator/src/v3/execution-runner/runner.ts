/**
 * Unique ExecutionRunner — V0-SEC-01..05:
 * realpath + symlink escape block, strict env scrub + ephemeral HOME,
 * secret redaction, detached pgid, SIGTERM→SIGKILL, Capability Gate.
 */

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import {
  cancelProcessTree,
  cancelProcessTreeEscalating,
  discoverDescendants,
  identifyProcess,
  type SupervisedProcessIdentity,
} from "../sandbox/process-supervisor.js";
import { planBwrapWrapper } from "../sandbox/bwrap-wrapper.js";
import { STRICT_ENV_ALLOWLIST } from "../security/types.js";
import { capabilityGate } from "../security/capability-gate.js";
import { pathEscapesWorkspace } from "../../authority/capability-authority.js";
import { redactSecrets } from "../../evidence/secret-redaction.js";
import { filterProcessOutput } from "../token-economy/stdout-filter.js";
import {
  authorizeInvoke,
  createDefaultPolicyBundle,
} from "../governance-foundation/index.js";
import {
  classifyExecutionDiagnostic,
  diagnoseProcessLiveness,
  redactArgv,
} from "./diagnostics.js";
import type {
  ExecutionHandle,
  ExecutionRunnerPort,
  ExecutionRunnerRequest,
  ExecutionRunnerResult,
  InvocationMetadata,
  KnownDescendantRecord,
  TerminationReason,
} from "./types.js";
import { resolveAttemptTimeouts } from "./types.js";

const LIMITATIONS = [
  "Base confinement: realpath + cwd + env scrub; OS sandbox optional via os_sandbox",
  "Cancel uses kill(-pgid) SIGTERM→SIGKILL with /proc starttime reuse guard",
  "Env allowlist strict: PATH, LANG, TERM + ephemeral HOME",
  "Stdout/stderr pass deterministic secret redaction",
];

function resolveOsSandboxSpawn(
  req: ExecutionRunnerRequest,
  cwd: string,
  workspace: string,
  env: NodeJS.ProcessEnv,
): {
  argv: string[];
  meta: NonNullable<ExecutionRunnerResult["os_sandbox"]>;
  blocked?: ExecutionRunnerResult;
} {
  if (!req.os_sandbox) {
    return {
      argv: req.argv,
      meta: { used: false, backend: "none" },
    };
  }

  const plan = planBwrapWrapper({
    workspace_rw: workspace,
    argv: req.argv,
    cwd,
    env: Object.fromEntries(
      Object.entries(env).filter((e): e is [string, string] => e[1] != null),
    ),
    unshare_net: req.unshare_net === true,
  });

  // AUD-STUB-01 — any requested OS sandbox must fail-closed (no silent host spawn).
  if (!plan.available || plan.argv.length === 0) {
    const gaps = plan.gaps.length ? plan.gaps : ["os_sandbox_unavailable"];
    return {
      argv: req.argv,
      meta: {
        used: false,
        backend: "none",
        isolates_home: plan.isolates_home,
        isolates_ssh: plan.isolates_ssh,
        gaps,
      },
      blocked: {
        kind: "ExecutionRunnerResult",
        status: "blocked",
        code: "OS_SANDBOX_UNAVAILABLE",
        exit_code: null,
        signal: null,
        stdout: "",
        stderr: `bwrap required but unavailable: ${gaps.join(",")}`,
        duration_ms: 0,
        argv: req.argv,
        cwd,
        os_sandbox: { used: false, backend: "none", gaps },
        limitations: [
          ...LIMITATIONS,
          "os_sandbox_require_failed",
          "silent_host_fallback_forbidden",
        ],
      },
    };
  }

  // plan.argv[0] is bwrap path; rest are bwrap args including -- command
  return {
    argv: plan.argv,
    meta: {
      used: true,
      backend: "bubblewrap",
      isolates_home: plan.isolates_home,
      isolates_ssh: plan.isolates_ssh,
      gaps: plan.gaps,
    },
  };
}

export function safeRealpath(p: string): string {
  try {
    return existsSync(p) ? realpathSync(p) : resolve(p);
  } catch {
    return resolve(p);
  }
}

/**
 * V0-SEC-02 — canonical realpath + block symlink/path escape before mutation.
 */
export function assertWorkspacePath(label: string, target: string, workspaceRoot: string): string {
  const root = safeRealpath(workspaceRoot);
  const abs = resolve(target);
  if (pathEscapesWorkspace(abs, root)) {
    throw new ExecutionRunnerError("SYMLINK_OR_PATH_ESCAPE", `${label} escapes workspace: ${abs}`);
  }
  if (existsSync(abs)) {
    const real = safeRealpath(abs);
    if (pathEscapesWorkspace(real, root)) {
      throw new ExecutionRunnerError(
        "SYMLINK_OR_PATH_ESCAPE",
        `${label} realpath escapes workspace: ${real}`,
      );
    }
    return real;
  }
  // Non-existent: ensure parent chain does not escape via symlink.
  let walk = dirname(abs);
  while (walk && walk !== sep) {
    if (existsSync(walk)) {
      const realParent = safeRealpath(walk);
      if (pathEscapesWorkspace(realParent, root)) {
        throw new ExecutionRunnerError(
          "SYMLINK_OR_PATH_ESCAPE",
          `${label} parent realpath escapes workspace: ${realParent}`,
        );
      }
      break;
    }
    const parent = dirname(walk);
    if (parent === walk) break;
    walk = parent;
  }
  return abs;
}

/** Path-traversal / symlink guard usable before any filesystem mutation. */
export function guardPathBeforeMutation(target: string, workspaceRoot: string): string {
  return assertWorkspacePath("mutation_target", target, workspaceRoot);
}

function scrubEnv(
  allowExtra: string[] | undefined,
  explicit: Record<string, string> | undefined,
  ephemeralHome: string,
  inheritHome: boolean | undefined,
): NodeJS.ProcessEnv {
  const allow = new Set([...STRICT_ENV_ALLOWLIST, ...(allowExtra ?? [])]);
  // HOME is always present: ephemeral by default; real HOME only when inherit + allowlisted.
  allow.add("HOME");
  const out: NodeJS.ProcessEnv = {};
  for (const key of allow) {
    if (key === "HOME") continue;
    if (explicit && Object.prototype.hasOwnProperty.call(explicit, key)) {
      out[key] = explicit[key];
    } else if (process.env[key] != null) {
      out[key] = process.env[key];
    }
  }
  if (inheritHome && allowExtra?.includes("HOME") && process.env.HOME) {
    out.HOME = explicit?.HOME ?? process.env.HOME;
  } else if (explicit?.HOME && allowExtra?.includes("HOME")) {
    out.HOME = explicit.HOME;
  } else {
    out.HOME = ephemeralHome;
  }
  return out;
}

/**
 * V0-TOK-04 filter + secret redaction + byte cap.
 * ANSI strip, hide passed tests, dedupe stacks, head 30 + tail 20.
 */
function filterAndRedact(
  text: string,
  deny: RegExp[] | undefined,
  maxBytes: number,
  extraCanaries?: string[],
): string {
  const filtered = filterProcessOutput(text, { deny });
  let joined = redactSecrets(filtered.text, {
    extraCanaries,
    redactSensitivePaths: true,
  });
  if (Buffer.byteLength(joined, "utf-8") > maxBytes) {
    joined = joined.slice(0, maxBytes) + "\n…[truncated]";
  }
  return joined;
}

function resolveExecutableInfo(
  bin: string | undefined,
  cwd: string,
  skipVersionProbe: boolean,
): {
  executable: string | null;
  version: string | null;
  missing: Record<string, string>;
} {
  const missing: Record<string, string> = {};
  if (!bin) {
    missing.executable = "empty_argv";
    missing.executable_version = "empty_argv";
    return { executable: null, version: null, missing };
  }
  let resolvedBin: string | null = null;
  if (bin.includes("/") || bin.startsWith(".")) {
    const abs = bin.startsWith("/") ? bin : resolve(cwd, bin);
    if (existsSync(abs)) {
      resolvedBin = safeRealpath(abs);
    } else {
      missing.executable = `not_found_at_path:${abs}`;
    }
  } else {
    const whichRes = spawnSync("which", [bin], { encoding: "utf-8", timeout: 2_000 });
    if (whichRes.status === 0 && whichRes.stdout.trim()) {
      resolvedBin = whichRes.stdout.trim().split("\n")[0] ?? null;
    } else {
      missing.executable = `not_on_path:${bin}`;
    }
  }

  let version: string | null = null;
  if (!resolvedBin) {
    missing.executable_version = "executable_not_resolved";
  } else if (skipVersionProbe) {
    missing.executable_version = "version_probe_skipped";
  } else {
    try {
      const vRes = spawnSync(resolvedBin, ["--version"], {
        encoding: "utf-8",
        timeout: 1_500,
      });
      if (vRes.status === 0) {
        const line = (vRes.stdout || vRes.stderr || "").trim().split("\n")[0]?.trim();
        if (line) version = line.slice(0, 120);
        else missing.executable_version = "empty_version_output";
      } else {
        missing.executable_version = `version_probe_exit_${vRes.status ?? "null"}`;
      }
    } catch {
      missing.executable_version = "version_probe_error";
    }
  }

  return { executable: resolvedBin, version, missing };
}

function createEphemeralHome(workspaceRoot: string): string {
  const base = join(tmpdir(), "evolveloop-ephemeral-home");
  mkdirSync(base, { recursive: true });
  // Prefer under tmp; still record workspace for audit.
  void workspaceRoot;
  return mkdtempSync(join(base, "home-"));
}

function checkCapability(req: ExecutionRunnerRequest): ExecutionRunnerResult | null {
  if (!req.capability) return null;

  // M09A — when governance context is supplied, authorizeInvoke is mandatory.
  if (req.governance) {
    const gov = authorizeInvoke({
      identity: {
        principal_id: req.governance.principal_id,
        principal_kind: req.governance.principal_kind,
      },
      work: {
        work_id: req.governance.work_id,
        task_id: req.governance.task_id,
        attempt_id: req.governance.attempt_id,
      },
      action: req.capability,
      subject: {
        kind: req.governance.subject_kind ?? "shell",
        id: req.governance.subject_id ?? req.argv?.[0] ?? "execution-runner",
      },
      grant_source: req.governance.grant_source ?? "authority",
      policy: createDefaultPolicyBundle(req.workspace_root),
      authority: req.authority,
      profile: req.profile,
      workspace_root: req.workspace_root,
      approved: req.capability_approved === true,
    });
    if (gov.verdict === "deny") {
      return {
        kind: "ExecutionRunnerResult",
        status: "blocked",
        code: "GOVERNANCE_DENIED",
        exit_code: null,
        signal: null,
        stdout: "",
        stderr: gov.reason,
        duration_ms: 0,
        argv: req.argv ?? [],
        cwd: req.cwd,
        limitations: [
          ...LIMITATIONS,
          `m09a:${gov.decision_id}`,
          `authorize_invoke:${gov.reason}`,
        ],
      };
    }
    return null;
  }

  const gate = capabilityGate({
    action: req.capability,
    workspace_root: req.workspace_root,
    profile: req.profile,
    authority: req.authority,
    approved: req.capability_approved,
  });
  if (gate.verdict === "BLOCKED") {
    return {
      kind: "ExecutionRunnerResult",
      status: "blocked",
      code: "CAPABILITY_BLOCKED",
      exit_code: null,
      signal: null,
      stdout: "",
      stderr: gate.reason,
      duration_ms: 0,
      argv: req.argv ?? [],
      cwd: req.cwd,
      limitations: [...LIMITATIONS, `capability_gate:${gate.action}`],
    };
  }
  return null;
}

function preparePaths(req: ExecutionRunnerRequest): { cwd: string; workspace: string } {
  const workspace = safeRealpath(req.workspace_root);
  const cwd = assertWorkspacePath("cwd", req.cwd, workspace);
  const bin = req.argv[0]!;
  if (bin.includes("/") || bin.startsWith(".")) {
    const absBin = bin.startsWith("/") ? bin : resolve(cwd, bin);
    const inside = absBin === workspace || absBin.startsWith(workspace + sep);
    if (inside || !bin.startsWith("/")) {
      assertWorkspacePath("argv0", absBin, workspace);
    }
  }
  return { cwd, workspace };
}

export class ExecutionRunnerError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ExecutionRunnerError";
  }
}

export class ExecutionRunner implements ExecutionRunnerPort {
  private active = new Map<number, SupervisedProcessIdentity>();

  async run(req: ExecutionRunnerRequest): Promise<ExecutionRunnerResult> {
    const runId = req.run_id ?? `run-${randomUUID().slice(0, 12)}`;
    if (!req.argv?.length) {
      return this.blocked("EMPTY_ARGV", "argv required", req, runId);
    }
    const gated = checkCapability(req);
    if (gated) return gated;

    let cwd: string;
    let workspace: string;
    try {
      ({ cwd, workspace } = preparePaths(req));
    } catch (err) {
      const code = err instanceof ExecutionRunnerError ? err.code : "PATH_BLOCKED";
      return this.blocked(code, err instanceof Error ? err.message : String(err), req, runId);
    }

    const layered = resolveAttemptTimeouts(req);
    const timeout_ms = layered.total_ms;
    const max_output_bytes = req.max_output_bytes ?? 256_000;
    const ephemeral_home = createEphemeralHome(workspace);
    const env = scrubEnv(req.env_extra_allowlist, req.env, ephemeral_home, req.inherit_home);
    const envAllowlist = Array.from(new Set([...STRICT_ENV_ALLOWLIST, ...(req.env_extra_allowlist ?? []), "HOME"]));
    const envEffectiveKeys = Object.keys(env).sort();
    const redactedArgv = redactArgv(req.argv, req.secret_canaries);
    const started = Date.now();
    const grace_ms = req.kill_grace_ms ?? 2_000;

    const sandboxed = resolveOsSandboxSpawn(req, cwd, workspace, env);
    if (sandboxed.blocked) {
      try {
        rmSync(ephemeral_home, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
      const collectedAt = new Date().toISOString();
      sandboxed.blocked.diagnostic = classifyExecutionDiagnostic({
        status: "blocked",
        code: "OS_SANDBOX_UNAVAILABLE",
        sandbox_error: sandboxed.blocked.stderr,
      });
      sandboxed.blocked.invocation = {
        run_id: runId,
        executable: null,
        executable_version: null,
        argv_redacted: redactedArgv,
        cwd,
        env_effective_keys: envEffectiveKeys,
        env_allowlist: envAllowlist,
        sandbox: {
          used: false,
          backend: "none",
          isolates_home: sandboxed.meta.isolates_home,
          isolates_ssh: sandboxed.meta.isolates_ssh,
          unshare_net: req.unshare_net === true,
          restrictions: [],
          gaps: sandboxed.meta.gaps ?? [],
        },
        pid: null,
        pgid: null,
        timestamps: {
          spawned_at: null,
          first_output_at: null,
          exited_at: null,
          collected_at: collectedAt,
        },
        output_capture: {
          incremental: false,
          stdout_bytes: 0,
          stderr_bytes: 0,
          storage_ref: null,
          capture_error: null,
        },
        exit_code: null,
        signal: null,
        termination_reason: "blocked",
        known_descendants: [],
        descendant_scan_supported: false,
        timeout_policy: layered,
        cancel_policy: { method: "none", grace_ms, supported: false },
        missing_fields: {
          executable: "blocked_before_spawn",
          executable_version: "blocked_before_spawn",
          pid: "not_spawned",
          pgid: "not_spawned",
          spawned_at: "not_spawned",
          first_output_at: "not_spawned",
          exited_at: "not_spawned",
        },
      };
      return sandboxed.blocked;
    }

    // M01 — dry_run validates paths, env, sandbox, policy WITHOUT requiring external executable or spawning.
    if (req.dry_run) {
      try {
        rmSync(ephemeral_home, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
      const collectedAt = new Date().toISOString();
      const invocation: InvocationMetadata = {
        run_id: runId,
        executable: req.argv[0] ?? null,
        executable_version: null,
        argv_redacted: redactedArgv,
        cwd,
        env_effective_keys: envEffectiveKeys,
        env_allowlist: envAllowlist,
        sandbox: {
          used: sandboxed.meta.used,
          backend: sandboxed.meta.backend,
          isolates_home: sandboxed.meta.isolates_home,
          isolates_ssh: sandboxed.meta.isolates_ssh,
          unshare_net: req.unshare_net === true,
          restrictions: sandboxed.meta.used ? ["bubblewrap", ...(req.unshare_net ? ["unshare_net"] : [])] : ["cwd_realpath_confinement"],
          gaps: sandboxed.meta.gaps ?? [],
        },
        pid: null,
        pgid: null,
        timestamps: {
          spawned_at: null,
          first_output_at: null,
          exited_at: null,
          collected_at: collectedAt,
        },
        output_capture: {
          incremental: false,
          stdout_bytes: 0,
          stderr_bytes: 0,
          storage_ref: null,
          capture_error: null,
        },
        exit_code: 0,
        signal: null,
        termination_reason: "dry_run",
        known_descendants: [],
        descendant_scan_supported: false,
        timeout_policy: layered,
        cancel_policy: { method: "pgid_sigterm_then_sigkill", grace_ms, supported: true },
        missing_fields: {
          executable_version: "dry_run_no_spawn",
          pid: "dry_run_no_spawn",
          pgid: "dry_run_no_spawn",
          spawned_at: "dry_run_no_spawn",
          first_output_at: "dry_run_no_spawn",
          exited_at: "dry_run_no_spawn",
        },
      };
      return {
        kind: "ExecutionRunnerResult",
        status: "ok",
        code: "DRY_RUN_OK",
        exit_code: 0,
        signal: null,
        stdout: "",
        stderr: "",
        duration_ms: Date.now() - started,
        argv: redactedArgv,
        cwd,
        os_sandbox: sandboxed.meta,
        invocation,
        limitations: [...LIMITATIONS, "dry_run_no_process_spawned"],
      };
    }

    const execInfo = resolveExecutableInfo(req.argv[0], cwd, req.skip_version_probe === true);
    const missingFields: Record<string, string> = { ...execInfo.missing };

    // Incremental log storage setup (non-fatal if log_dir cannot be created; records capture_error).
    let logPrefix: string | null = null;
    let captureError: string | null = null;
    if (req.log_dir) {
      try {
        mkdirSync(req.log_dir, { recursive: true });
        logPrefix = join(req.log_dir, runId);
      } catch (err) {
        captureError = err instanceof Error ? err.message : String(err);
      }
    }

    const spawnArgv = sandboxed.argv;
    const spawnedAt = new Date().toISOString();
    const spawnedAtMs = Date.now();
    const child = spawn(spawnArgv[0]!, spawnArgv.slice(1), {
      cwd: sandboxed.meta.used ? undefined : cwd,
      env: sandboxed.meta.used ? {} : env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });

    const identity = child.pid != null ? identifyProcess(child.pid) : undefined;
    if (identity) this.active.set(identity.pid, identity);
    if (identity?.pid == null) missingFields.pid = "spawn_did_not_yield_pid";
    if (identity?.pgid == null) missingFields.pgid = "pgid_unavailable";

    let stdout = "";
    let stderr = "";
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let firstOutputAt: string | null = null;
    let lastOutputAt: string | null = null;
    let lastActivityMs = spawnedAtMs;
    let spawnErrorMsg: string | undefined;

    const recordChunk = (stream: "stdout" | "stderr", chunk: Buffer) => {
      const text = chunk.toString("utf-8");
      const nowIso = new Date().toISOString();
      if (!firstOutputAt) firstOutputAt = nowIso;
      lastOutputAt = nowIso;
      lastActivityMs = Date.now();
      if (stream === "stdout") {
        stdout += text;
        stdoutBytes += chunk.byteLength;
        req.on_stdout_chunk?.(text);
      } else {
        stderr += text;
        stderrBytes += chunk.byteLength;
        req.on_stderr_chunk?.(text);
      }
      if (logPrefix && !captureError) {
        try {
          const redacted = redactSecrets(text, {
            extraCanaries: req.secret_canaries,
            redactSensitivePaths: true,
          });
          appendFileSync(`${logPrefix}.${stream}.log`, redacted, "utf-8");
        } catch (err) {
          captureError = err instanceof Error ? err.message : String(err);
        }
      }
    };

    child.stdout?.on("data", (chunk: Buffer) => recordChunk("stdout", chunk));
    child.stderr?.on("data", (chunk: Buffer) => recordChunk("stderr", chunk));

    const handle: ExecutionHandle | undefined =
      identity != null
        ? {
            pid: identity.pid,
            pgid: identity.pgid,
            starttime: identity.starttime,
            cancel: (signal = "SIGTERM") => cancelProcessTree(identity, signal),
          }
        : undefined;

    let knownDescendants: KnownDescendantRecord[] = [];
    let descendantScanSupported = true;
    let cancelError: string | undefined;
    let processAliveAtEnd = false;

    try {
      const outcome = await new Promise<{
        status: "ok" | "timeout" | "failed" | "cancelled";
        exit_code: number | null;
        signal: NodeJS.Signals | null;
        termination_reason: TerminationReason;
      }>((resolvePromise) => {
        let settled = false;
        const terminateAndResolve = async (
          status: "timeout",
          termination_reason: TerminationReason,
        ) => {
          if (settled) return;
          settled = true;
          // Snapshot descendants before cancelling so we know what existed
          if (identity) {
            const scan = discoverDescendants(identity.pid, identity.pgid);
            descendantScanSupported = scan.supported;
            knownDescendants = scan.descendants;
          }
          if (identity) {
            const cancelRes = await cancelProcessTreeEscalating(identity, { grace_ms });
            if (!cancelRes.dead) {
              cancelError = cancelRes.reason;
            }
          } else if (handle) {
            handle.cancel("SIGTERM");
            await new Promise((r) => setTimeout(r, Math.min(grace_ms, 500)));
            handle.cancel("SIGKILL");
          } else if (child.pid) {
            try {
              process.kill(-child.pid, "SIGTERM");
            } catch {
              /* ignore */
            }
            await new Promise((r) => setTimeout(r, Math.min(grace_ms, 500)));
            try {
              process.kill(-child.pid, "SIGKILL");
            } catch {
              try {
                child.kill("SIGKILL");
              } catch {
                /* ignore */
              }
            }
          }
          resolvePromise({
            status,
            exit_code: null,
            signal: "SIGKILL",
            termination_reason,
          });
        };

        const timer = setTimeout(() => {
          void terminateAndResolve("timeout", "timeout_total");
        }, timeout_ms);

        // Layered progress/boot idle monitor (only fires if shorter than total_ms)
        let idleTimer: ReturnType<typeof setInterval> | undefined;
        const hasShorterIdle =
          layered.progress_idle_ms < timeout_ms || layered.spawn_boot_ms < timeout_ms;
        if (hasShorterIdle) {
          idleTimer = setInterval(() => {
            if (settled) return;
            const now = Date.now();
            if (!firstOutputAt && now - spawnedAtMs >= layered.spawn_boot_ms) {
              clearTimeout(timer);
              if (idleTimer) clearInterval(idleTimer);
              void terminateAndResolve("timeout", "timeout_spawn_boot");
              return;
            }
            if (firstOutputAt && now - lastActivityMs >= layered.progress_idle_ms) {
              clearTimeout(timer);
              if (idleTimer) clearInterval(idleTimer);
              void terminateAndResolve("timeout", "timeout_progress_idle");
            }
          }, Math.min(250, Math.max(25, Math.floor(Math.min(layered.spawn_boot_ms, layered.progress_idle_ms) / 4))));
        }

        child.on("error", (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (idleTimer) clearInterval(idleTimer);
          spawnErrorMsg = err.message;
          stderr += `\n${err.message}`;
          resolvePromise({
            status: "failed",
            exit_code: 1,
            signal: null,
            termination_reason: "spawn_failed",
          });
        });

        child.on("exit", (code, signal) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (idleTimer) clearInterval(idleTimer);
          if (signal === "SIGTERM" || signal === "SIGKILL") {
            resolvePromise({
              status: "cancelled",
              exit_code: code,
              signal,
              termination_reason: "cancelled",
            });
            return;
          }
          if (signal) {
            resolvePromise({
              status: "failed",
              exit_code: code,
              signal: signal as NodeJS.Signals,
              termination_reason: "signal",
            });
            return;
          }
          resolvePromise({
            status: code === 0 ? "ok" : "failed",
            exit_code: code,
            signal: null,
            termination_reason: code === 0 ? "exit_zero" : "exit_nonzero",
          });
        });
      });

      const exitedAt = new Date().toISOString();

      // Check for surviving descendants after exit/cancel/timeout
      let orphanedPids: number[] = [];
      if (identity) {
        const postScan = discoverDescendants(identity.pid, identity.pgid);
        descendantScanSupported = postScan.supported;
        if (postScan.descendants.length > 0) {
          knownDescendants = postScan.descendants;
          orphanedPids = postScan.descendants.map((d) => d.pid);
        }
        if (!postScan.supported && postScan.limitation) {
          missingFields.known_descendants = postScan.limitation;
        }
      } else {
        missingFields.known_descendants = "no_pid_for_descendant_scan";
      }

      if (!firstOutputAt) {
        missingFields.first_output_at = "process_produced_no_output";
      }
      if (!logPrefix) {
        missingFields.storage_ref = "log_dir_not_configured";
      }

      const filteredStdout = filterAndRedact(
        stdout,
        req.stdout_deny_patterns,
        max_output_bytes,
        req.secret_canaries,
      );
      const filteredStderr = filterAndRedact(
        stderr,
        req.stdout_deny_patterns,
        max_output_bytes,
        req.secret_canaries,
      );

      const code =
        outcome.status === "ok"
          ? "EXIT_ZERO"
          : outcome.status === "timeout"
            ? "TIMEOUT"
            : outcome.status === "cancelled"
              ? "CANCELLED"
              : spawnErrorMsg
                ? "SPAWN_FAILED"
                : "EXIT_NONZERO";

      const diagnostic =
        outcome.status === "ok" && orphanedPids.length === 0 && !captureError
          ? undefined
          : classifyExecutionDiagnostic({
              status: outcome.status,
              code,
              exit_code: outcome.exit_code,
              signal: outcome.signal,
              stdout: filteredStdout,
              stderr: filteredStderr,
              spawn_error: spawnErrorMsg,
              output_capture_error: captureError ?? undefined,
              cancel_error: cancelError,
              orphaned_pids: orphanedPids.length > 0 ? orphanedPids : undefined,
            });

      const liveness = diagnoseProcessLiveness({
        process_alive: processAliveAtEnd,
        heartbeat_received: false,
        last_output_at: lastOutputAt,
        spawned_at_ms: spawnedAtMs,
        progress_idle_ms: layered.progress_idle_ms,
      });

      const collectedAt = new Date().toISOString();
      const invocation: InvocationMetadata = {
        run_id: runId,
        executable: execInfo.executable,
        executable_version: execInfo.version,
        argv_redacted: redactedArgv,
        cwd,
        env_effective_keys: envEffectiveKeys,
        env_allowlist: envAllowlist,
        sandbox: {
          used: sandboxed.meta.used,
          backend: sandboxed.meta.backend,
          isolates_home: sandboxed.meta.isolates_home,
          isolates_ssh: sandboxed.meta.isolates_ssh,
          unshare_net: req.unshare_net === true,
          restrictions: sandboxed.meta.used
            ? ["bubblewrap", ...(req.unshare_net ? ["unshare_net"] : [])]
            : ["cwd_realpath_confinement"],
          gaps: sandboxed.meta.gaps ?? [],
        },
        pid: identity?.pid ?? null,
        pgid: identity?.pgid ?? null,
        timestamps: {
          spawned_at: spawnedAt,
          first_output_at: firstOutputAt,
          exited_at: exitedAt,
          collected_at: collectedAt,
        },
        output_capture: {
          incremental: true,
          stdout_bytes: stdoutBytes,
          stderr_bytes: stderrBytes,
          storage_ref: logPrefix,
          capture_error: captureError,
        },
        exit_code: outcome.exit_code,
        signal: outcome.signal,
        termination_reason: outcome.termination_reason,
        known_descendants: knownDescendants,
        descendant_scan_supported: descendantScanSupported,
        timeout_policy: layered,
        cancel_policy: {
          method: "pgid_sigterm_then_sigkill",
          grace_ms,
          supported: true,
        },
        missing_fields: missingFields,
      };

      return {
        kind: "ExecutionRunnerResult",
        status: outcome.status,
        code,
        exit_code: outcome.exit_code,
        signal: outcome.signal,
        stdout: filteredStdout,
        stderr: filteredStderr,
        duration_ms: Date.now() - started,
        pid: identity?.pid,
        pgid: identity?.pgid,
        argv: redactedArgv,
        cwd,
        ephemeral_home,
        os_sandbox: sandboxed.meta,
        invocation,
        diagnostic,
        liveness,
        limitations: [
          ...LIMITATIONS,
          "env_scrubbed_strict_allowlist",
          ...(sandboxed.meta.used ? ["os_sandbox_bubblewrap"] : []),
          ...(sandboxed.meta.gaps?.length ? [`os_sandbox_gaps:${sandboxed.meta.gaps.join("|")}`] : []),
          ...(!descendantScanSupported ? ["descendant_scan_unsupported_on_platform"] : []),
        ],
      };
    } finally {
      if (identity) this.active.delete(identity.pid);
      try {
        rmSync(ephemeral_home, { recursive: true, force: true });
      } catch {
        /* best-effort cleanup */
      }
    }
  }

  /**
   * Synchronous path for short git/status ops — same confinement + scrub + gate.
   * Does not use detached pgid (spawnSync); still applies path/env/redaction gates.
   */
  runSync(req: ExecutionRunnerRequest): ExecutionRunnerResult {
    if (!req.argv?.length) {
      return this.blocked("EMPTY_ARGV", "argv required", req);
    }
    const gated = checkCapability(req);
    if (gated) return gated;

    let cwd: string;
    let workspace: string;
    try {
      ({ cwd, workspace } = preparePaths(req));
    } catch (err) {
      const code = err instanceof ExecutionRunnerError ? err.code : "PATH_BLOCKED";
      return this.blocked(code, err instanceof Error ? err.message : String(err), req);
    }

    const layered = resolveAttemptTimeouts(req);
    const timeout_ms = layered.total_ms;
    const max_output_bytes = req.max_output_bytes ?? 256_000;
    const ephemeral_home = createEphemeralHome(workspace);
    const env = scrubEnv(req.env_extra_allowlist, req.env, ephemeral_home, req.inherit_home);
    const started = Date.now();

    const sandboxed = resolveOsSandboxSpawn(req, cwd, workspace, env);
    if (sandboxed.blocked) {
      try {
        rmSync(ephemeral_home, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
      return sandboxed.blocked;
    }

    try {
      const spawnArgv = sandboxed.argv;
      const r = spawnSync(spawnArgv[0]!, spawnArgv.slice(1), {
        cwd: sandboxed.meta.used ? undefined : cwd,
        env: sandboxed.meta.used ? {} : env,
        encoding: "utf-8",
        timeout: timeout_ms,
        maxBuffer: max_output_bytes,
        killSignal: "SIGTERM",
      });

      const timedOut = r.error && (r.error as NodeJS.ErrnoException).code === "ETIMEDOUT";
      const status = timedOut
        ? "timeout"
        : r.error
          ? "failed"
          : r.status === 0
            ? "ok"
            : "failed";

      return {
        kind: "ExecutionRunnerResult",
        status,
        code: timedOut
          ? "TIMEOUT"
          : status === "ok"
            ? "EXIT_ZERO"
            : "EXIT_NONZERO",
        exit_code: r.status ?? null,
        signal: (r.signal as NodeJS.Signals | null) ?? null,
        stdout: filterAndRedact(r.stdout ?? "", req.stdout_deny_patterns, max_output_bytes),
        stderr: filterAndRedact(
          (r.stderr ?? "") + (r.error ? `\n${r.error.message}` : ""),
          req.stdout_deny_patterns,
          max_output_bytes,
        ),
        duration_ms: Date.now() - started,
        argv: req.argv,
        cwd,
        ephemeral_home,
        os_sandbox: sandboxed.meta,
        limitations: [
          ...LIMITATIONS,
          "runSync_uses_spawnSync_same_scrub_path_gate",
          "env_scrubbed_strict_allowlist",
          ...(sandboxed.meta.used ? ["os_sandbox_bubblewrap"] : []),
          ...(sandboxed.meta.gaps?.length ? [`os_sandbox_gaps:${sandboxed.meta.gaps.join("|")}`] : []),
        ],
      };
    } finally {
      try {
        rmSync(ephemeral_home, { recursive: true, force: true });
      } catch {
        /* best-effort */
      }
    }
  }

  cancel(pid: number, signal: NodeJS.Signals = "SIGTERM"): { signalled: boolean; reason: string } {
    const id = this.active.get(pid);
    if (!id) return { signalled: false, reason: "unknown_pid" };
    return cancelProcessTree(id, signal);
  }

  private blocked(
    code: string,
    message: string,
    req: ExecutionRunnerRequest,
    runId?: string,
  ): ExecutionRunnerResult {
    const redacted = redactArgv(req.argv ?? [], req.secret_canaries);
    return {
      kind: "ExecutionRunnerResult",
      status: "blocked",
      code,
      exit_code: null,
      signal: null,
      stdout: "",
      stderr: message,
      duration_ms: 0,
      argv: redacted,
      cwd: req.cwd,
      diagnostic: classifyExecutionDiagnostic({ status: "blocked", code, stderr: message }),
      invocation: {
        run_id: runId ?? req.run_id ?? `run-${randomUUID().slice(0, 12)}`,
        executable: null,
        executable_version: null,
        argv_redacted: redacted,
        cwd: req.cwd,
        env_effective_keys: [],
        env_allowlist: [...STRICT_ENV_ALLOWLIST, ...(req.env_extra_allowlist ?? []), "HOME"],
        sandbox: {
          used: false,
          backend: "none",
          unshare_net: req.unshare_net === true,
          restrictions: [],
          gaps: [],
        },
        pid: null,
        pgid: null,
        timestamps: {
          spawned_at: null,
          first_output_at: null,
          exited_at: null,
          collected_at: new Date().toISOString(),
        },
        output_capture: {
          incremental: false,
          stdout_bytes: 0,
          stderr_bytes: 0,
          storage_ref: null,
          capture_error: null,
        },
        exit_code: null,
        signal: null,
        termination_reason: "blocked",
        known_descendants: [],
        descendant_scan_supported: false,
        timeout_policy: resolveAttemptTimeouts(req),
        cancel_policy: { method: "none", grace_ms: req.kill_grace_ms ?? 2_000, supported: false },
        missing_fields: {
          executable: `blocked:${code}`,
          executable_version: `blocked:${code}`,
          pid: "not_spawned",
          pgid: "not_spawned",
          spawned_at: "not_spawned",
          first_output_at: "not_spawned",
          exited_at: "not_spawned",
        },
      },
      limitations: [...LIMITATIONS],
    };
  }
}

/** Singleton for V0 — adapters must not spawn outside this runner. */
export const defaultExecutionRunner: ExecutionRunnerPort = new ExecutionRunner();
