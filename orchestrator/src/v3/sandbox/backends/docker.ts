/**
 * EvolveLoop V6.2 — M04: Docker Sandbox Backend.
 * V6.4 Recovery Reliability: controlled lifecycle without premature --rm.
 *
 * Flow: create → start/attach → collect exit+logs → persist evidence → rm.
 * Hardening is unchanged: non-root, cap-drop=ALL, read-only root, network none,
 * no docker.sock, workspace-only mount.
 */

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  DockerExecEvidence,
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

/**
 * Hardened args for `docker create` (no --rm). Callers must remove the
 * container after evidence collection.
 */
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
    "create",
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

  const workspace = resolveDockerWorkspace(request);
  if (workspace) {
    const mode = opts.readOnlyWorkspace ? "ro" : "rw";
    args.push("-v", `${workspace}:/workspace:${mode}`, "-w", "/workspace");
  }

  if (request.env) {
    for (const [k, v] of Object.entries(request.env)) {
      if (/(SECRET|TOKEN|API_KEY|PASSWORD|CREDENTIAL)/i.test(k)) {
        continue;
      }
      args.push("-e", `${k}=${v}`);
    }
  }

  args.push(image, ...rewriteWorkspaceArgv(request.argv, workspace));

  for (const a of args) {
    if (FORBIDDEN_DOCKER_ARGS.has(a) || a.includes("docker.sock")) {
      throw new Error(`Forbidden insecure Docker argument detected: ${a}`);
    }
  }

  return args;
}

function dockerSync(args: string[], timeoutMs = 15_000): { status: number | null; stdout: string; stderr: string } {
  const run = spawnSync("docker", args, { encoding: "utf8", timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 });
  return {
    status: run.status,
    stdout: run.stdout ?? "",
    stderr: run.stderr ?? "",
  };
}

function resolveImageDigest(image: string): string | null {
  const inspected = dockerSync(
    ["image", "inspect", "--format", "{{index .RepoDigests 0}}|{{.Id}}", image],
    8_000,
  );
  if (inspected.status !== 0) return null;
  const raw = inspected.stdout.trim();
  const [digest, id] = raw.split("|");
  if (digest && digest.startsWith("sha256:")) return digest;
  if (id && id.startsWith("sha256:")) return id;
  return digest || id || null;
}

function persistStream(
  workspace: string | undefined,
  containerId: string,
  kind: "stdout" | "stderr",
  body: string,
): string | null {
  if (!workspace) return null;
  try {
    const dir = join(workspace, ".evolveloop", "docker-evidence", containerId.slice(0, 12));
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${kind}.log`);
    writeFileSync(file, body, "utf-8");
    return `artifact://docker/${containerId.slice(0, 12)}/${kind}`;
  } catch {
    return null;
  }
}

function workspaceHashHint(workspace: string | undefined): string | null {
  if (!workspace) return null;
  return createHash("sha256").update(workspace).digest("hex");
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
        "Lifecycle: create → collect evidence → controlled rm (no premature --rm)",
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

    const hostUid = typeof process.getuid === "function" ? process.getuid() : undefined;
    const hostGid = typeof process.getgid === "function" ? process.getgid() : undefined;
    const runtimeUser =
      this.opts.user ??
      (hostUid && hostGid && hostUid !== 0 ? `${hostUid}:${hostGid}` : undefined);
    const createArgs = buildHardenedDockerArgs(request, {
      ...this.opts,
      ...(runtimeUser ? { user: runtimeUser } : {}),
    });
    const image = this.opts.image ?? process.env.EVOLVELOOP_DOCKER_IMAGE ?? "alpine:3.20";
    const workspace = resolveDockerWorkspace(request);
    const timeoutMs = this.opts.timeoutMs ?? 30_000;
    const startedAt = new Date().toISOString();
    const startedMs = Date.now();
    const command = request.argv.join(" ");

    const created = dockerSync(createArgs, 20_000);
    const containerId = created.stdout.trim();
    if (created.status !== 0 || !/^[a-f0-9]{12,64}$/i.test(containerId)) {
      return {
        kind: "SandboxExecResult",
        backend_id: "docker",
        exit_code: null,
        signal: null,
        stdout: created.stdout,
        stderr: created.stderr || "docker_create_failed",
        timed_out: false,
        duration_ms: Date.now() - startedMs,
        blocked: true,
        block_reason: "docker_create_failed",
        limitations: [created.stderr.slice(0, 400)],
      };
    }

    const imageDigest = resolveImageDigest(image);

    return new Promise<SandboxExecResult>((resolve) => {
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      let settled = false;

      const child = spawn("docker", ["start", "-a", containerId], {
        stdio: ["ignore", "pipe", "pipe"],
      });

      const timer = setTimeout(() => {
        timedOut = true;
        dockerSync(["kill", containerId], 5_000);
        child.kill("SIGKILL");
      }, timeoutMs);

      child.stdout?.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });

      const finish = (signal: NodeJS.Signals | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const finishedAt = new Date().toISOString();
        const durationMs = Date.now() - startedMs;

        const inspect = dockerSync(
          [
            "inspect",
            "--format",
            "{{.State.ExitCode}}|{{.State.Status}}|{{.State.Error}}",
            containerId,
          ],
          8_000,
        );
        let exitCode: number | null = null;
        let status = timedOut ? "timeout" : "unknown";
        if (inspect.status === 0) {
          const [codeRaw, stateStatus] = inspect.stdout.trim().split("|");
          const parsed = Number.parseInt(codeRaw ?? "", 10);
          if (Number.isFinite(parsed)) exitCode = parsed;
          status = timedOut ? "timeout" : (stateStatus || "exited");
        }

        const stdoutRef = persistStream(workspace, containerId, "stdout", stdout);
        const stderrRef = persistStream(workspace, containerId, "stderr", stderr);

        let cleanupStatus: DockerExecEvidence["cleanup_status"] = "completed";
        const rm = dockerSync(["rm", "-f", containerId], 8_000);
        if (rm.status !== 0) cleanupStatus = "failed";

        const evidence: DockerExecEvidence = {
          container_id: containerId,
          image_digest: imageDigest,
          command,
          exit_code: exitCode,
          status,
          stdout_ref: stdoutRef,
          stderr_ref: stderrRef,
          workspace_id: workspace ?? null,
          workspace_hash: workspaceHashHint(workspace),
          started_at: startedAt,
          finished_at: finishedAt,
          duration_ms: durationMs,
          cleanup_status: cleanupStatus,
        };

        if (workspace) {
          try {
            const dir = join(workspace, ".evolveloop", "docker-evidence", containerId.slice(0, 12));
            mkdirSync(dir, { recursive: true });
            const path = join(dir, "evidence.json");
            writeFileSync(path, `${JSON.stringify(evidence, null, 2)}\n`, "utf-8");
            evidence.evidence_path = path;
          } catch {
            if (cleanupStatus === "completed") evidence.cleanup_status = "partial";
          }
        }

        resolve({
          kind: "SandboxExecResult",
          backend_id: "docker",
          exit_code: exitCode,
          signal,
          stdout,
          stderr,
          timed_out: timedOut,
          duration_ms: durationMs,
          pid: child.pid,
          limitations: timedOut ? ["container_timed_out"] : [],
          docker_evidence: evidence,
        });
      };

      child.on("close", (_code, signal) => {
        finish(signal);
      });

      child.on("error", (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const finishedAt = new Date().toISOString();
        const durationMs = Date.now() - startedMs;
        const stdoutRef = persistStream(workspace, containerId, "stdout", stdout);
        const stderrRef = persistStream(workspace, containerId, "stderr", `${stderr}\n${err.message}`);
        dockerSync(["rm", "-f", containerId], 8_000);
        const evidence: DockerExecEvidence = {
          container_id: containerId,
          image_digest: imageDigest,
          command,
          exit_code: null,
          status: "failed",
          stdout_ref: stdoutRef,
          stderr_ref: stderrRef,
          workspace_id: workspace ?? null,
          workspace_hash: workspaceHashHint(workspace),
          started_at: startedAt,
          finished_at: finishedAt,
          duration_ms: durationMs,
          cleanup_status: "completed",
        };
        resolve({
          kind: "SandboxExecResult",
          backend_id: "docker",
          exit_code: null,
          signal: null,
          stdout,
          stderr: err.message,
          timed_out: timedOut,
          duration_ms: durationMs,
          blocked: true,
          block_reason: `docker_spawn_error:${err.message}`,
          limitations: [],
          docker_evidence: evidence,
        });
      });
    });
  }
}
