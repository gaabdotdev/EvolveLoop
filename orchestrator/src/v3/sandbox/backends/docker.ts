/**
 * EvolveLoop V6.2 — M04: Docker Sandbox Backend.
 *
 * Implements `SandboxBackend` with hardened local container isolation:
 * - Non-root execution (`--user 65534:65534` by default)
 * - `--cap-drop=ALL`
 * - `--security-opt=no-new-privileges`
 * - `--read-only` root filesystem + bounded `--tmpfs /tmp:rw,noexec,nosuid,size=64m`
 * - Resource limits (`--cpus`, `--memory`, `--pids-limit`)
 * - `--network none` by default (network disabled unless explicitly allowed by policy)
 * - Explicit mount of isolated workspace ONLY (never HOME, never docker.sock, never host secrets)
 * - Workspace is mounted at /workspace. Host paths inside argv that point into that
 *   workspace are rewritten, because a same-path bind does not land in Alpine.
 * - Fail-closed when Docker daemon is unavailable (NO silent host fallback)
 */

import { spawn, spawnSync } from "node:child_process";
import type {
  SandboxAvailability,
  SandboxBackend,
  SandboxExecRequest,
  SandboxExecResult,
} from "../types.js";

export interface DockerSandboxOptions {
  /** Base image to run commands inside (default: alpine:3.20). */
  image?: string;
  /** Container user uid:gid (default: 65534:65534 non-root). */
  user?: string;
  /** CPU limit (default: "1.0"). */
  cpus?: string;
  /** Memory limit (default: "512m"). */
  memory?: string;
  /** PIDs limit (default: 128). */
  pidsLimit?: number;
  /** Default timeout ms (default: 30000). */
  timeoutMs?: number;
  /** Network mode (default: "none"). "host" is strictly forbidden. */
  networkMode?: "none" | "bridge";
  /** Mount workspace read-only (e.g. for verifiers). */
  readOnlyWorkspace?: boolean;
}

const FORBIDDEN_DOCKER_ARGS = new Set([
  "--privileged",
  "--network=host",
  "--net=host",
]);

/** Host directory the container is allowed to see, from cwd or the profile workspace. */
export function resolveDockerWorkspace(request: SandboxExecRequest): string | undefined {
  const cwd = request.cwd?.trim();
  if (cwd) return cwd;
  const fromProfile = request.profile?.filesystem?.workspace_rw?.trim();
  return fromProfile || undefined;
}

/**
 * Alpine does not contain the host absolute path. Rewrite arguments that are
 * exactly the workspace, or a file inside it, to the /workspace mount.
 * Paths outside the workspace are left unchanged so they stay unreachable.
 */
export function rewriteWorkspaceArgv(argv: string[], workspace: string | undefined): string[] {
  if (!workspace) return argv;
  const root = workspace.endsWith("/") ? workspace.slice(0, -1) : workspace;
  return argv.map((arg) => {
    if (arg === root) return "/workspace";
    const prefix = `${root}/`;
    if (arg.startsWith(prefix)) return `/workspace/${arg.slice(prefix.length)}`;
    return arg;
  });
}

export function buildHardenedDockerArgs(
  request: SandboxExecRequest,
  opts: DockerSandboxOptions = {},
): string[] {
  const image = opts.image ?? process.env.EVOLVELOOP_DOCKER_IMAGE ?? "alpine:3.20";
  const user = opts.user ?? "65534:65534";
  const cpus = opts.cpus ?? "1.0";
  const memory = opts.memory ?? "512m";
  const pidsLimit = opts.pidsLimit ?? 128;
  const network = opts.networkMode ?? "none";

  const args: string[] = [
    "run",
    "--rm",
    "--init",
    "--user",
    user,
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--read-only",
    "--tmpfs",
    "/tmp:rw,noexec,nosuid,size=64m",
    "--cpus",
    cpus,
    "--memory",
    memory,
    "--pids-limit",
    String(pidsLimit),
    "--network",
    network,
  ];

  // Mount isolated workspace ONLY (never /var/run/docker.sock, never HOME).
  // Destination is /workspace, not the host path: a same-path bind does not
  // appear inside Alpine, and --tmpfs /tmp would hide a workspace under /tmp.
  const workspace = resolveDockerWorkspace(request);
  if (workspace) {
    const mode = opts.readOnlyWorkspace ? "ro" : "rw";
    args.push("-v", `${workspace}:/workspace:${mode}`, "-w", "/workspace");
  }

  // Forward only safe explicit env vars (NEVER host secrets or credentials)
  if (request.env) {
    for (const [k, v] of Object.entries(request.env)) {
      if (/(SECRET|TOKEN|API_KEY|PASSWORD|CREDENTIAL)/i.test(k)) {
        continue;
      }
      args.push("-e", `${k}=${v}`);
    }
  }

  args.push(image, ...rewriteWorkspaceArgv(request.argv, workspace));

  // Defense-in-depth invariant check
  for (const a of args) {
    if (
      FORBIDDEN_DOCKER_ARGS.has(a) ||
      a.includes("docker.sock")
    ) {
      throw new Error(`Forbidden insecure Docker argument detected: ${a}`);
    }
  }

  return args;
}

export class DockerSandboxBackend implements SandboxBackend {
  readonly backend_id = "docker" as const;
  private readonly opts: DockerSandboxOptions;

  constructor(opts: DockerSandboxOptions = {}) {
    this.opts = opts;
  }

  probe(): SandboxAvailability {
    const ver = spawnSync("docker", ["--version"], {
      encoding: "utf8",
      timeout: 3000,
    });
    if (ver.error || ver.status !== 0) {
      return {
        available: false,
        backend_id: "docker",
        reason: "docker_cli_not_found",
        notes: ["Install Docker Engine to enable container sandbox isolation."],
      };
    }

    const info = spawnSync("docker", ["info", "--format", "{{.ServerVersion}}"], {
      encoding: "utf8",
      timeout: 4000,
    });
    if (info.error || info.status !== 0) {
      return {
        available: false,
        backend_id: "docker",
        reason: "docker_daemon_unreachable",
        notes: [
          "Docker CLI is present but daemon is unreachable or user lacks permission.",
          "Fail-closed: no silent fallback to host execution.",
        ],
      };
    }

    const serverVer = (info.stdout ?? "").trim();
    return {
      available: true,
      backend_id: "docker",
      version_hint: `Docker ${serverVer || ver.stdout.trim()}`,
      notes: [
        "Hardened container isolation: non-root, --cap-drop=ALL, --security-opt=no-new-privileges, --read-only, --network none",
      ],
    };
  }

  async exec(request: SandboxExecRequest): Promise<SandboxExecResult> {
    const p = this.probe();
    if (!p.available) {
      return {
        kind: "SandboxExecResult",
        backend_id: "docker",
        exit_code: null,
        signal: null,
        stdout: "",
        stderr: "",
        timed_out: false,
        duration_ms: 0,
        blocked: true,
        block_reason: `docker_sandbox_unavailable:${p.reason}`,
        limitations: p.notes,
      };
    }

    // Default image user is nobody (65534). A mode 0700 workspace owned by the
    // host user is not traversable by nobody, so a non-root host uid is used
    // unless the caller set opts.user. The rest of the host stays unmounted.
    const hostUid = typeof process.getuid === "function" ? process.getuid() : undefined;
    const hostGid = typeof process.getgid === "function" ? process.getgid() : undefined;
    const runtimeUser =
      this.opts.user ??
      (hostUid && hostGid && hostUid !== 0 ? `${hostUid}:${hostGid}` : undefined);
    const dockerArgs = buildHardenedDockerArgs(request, {
      ...this.opts,
      ...(runtimeUser ? { user: runtimeUser } : {}),
    });
    const timeoutMs = this.opts.timeoutMs ?? 30_000;
    const started = Date.now();

    return new Promise<SandboxExecResult>((resolve) => {
      const child = spawn("docker", dockerArgs, {
        stdio: ["pipe", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, timeoutMs);

      child.stdout?.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });

      if (request.stdin) {
        child.stdin?.write(request.stdin);
      }
      child.stdin?.end();

      child.on("close", (code, signal) => {
        clearTimeout(timer);
        resolve({
          kind: "SandboxExecResult",
          backend_id: "docker",
          exit_code: code,
          signal,
          stdout,
          stderr,
          timed_out: timedOut,
          duration_ms: Date.now() - started,
          pid: child.pid,
          limitations: [],
        });
      });

      child.on("error", (err) => {
        clearTimeout(timer);
        resolve({
          kind: "SandboxExecResult",
          backend_id: "docker",
          exit_code: null,
          signal: null,
          stdout,
          stderr: err.message,
          timed_out: timedOut,
          duration_ms: Date.now() - started,
          blocked: true,
          block_reason: `docker_spawn_error:${err.message}`,
          limitations: [],
        });
      });
    });
  }
}
