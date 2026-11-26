/**
 * V5.1 M02 — Safe environment discovery.
 * Never installs packages, never mutates PATH, never invokes agent CLIs
 * beyond `which` / `--version` style probes.
 */

import { existsSync, accessSync, constants, statSync } from "node:fs";
import { release as osRelease, freemem, totalmem } from "node:os";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";
import { which } from "../sandbox/which.js";
import { probeAllHarnessClis } from "../adapters/drivers/cli-probe.js";
import type {
  CapabilityEntry,
  CapabilityState,
  EnvironmentSnapshot,
} from "./types.js";

const NODE_MIN = "22.5.0";

export interface DiscoverOptions {
  workspace?: string;
  dataDir?: string;
  cwd?: string;
  /** Injectable for tests — skip real which/spawn. */
  probes?: Partial<DiscoverProbes>;
}

export interface DiscoverProbes {
  which: (cmd: string) => string | undefined;
  version: (cmd: string, args: string[]) => { ok: boolean; line: string };
  exists: (path: string) => boolean;
  writable: (path: string) => boolean;
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  arch: string;
  release: string;
  nodeVersion: string;
}

function defaultProbes(): DiscoverProbes {
  return {
    which,
    version: (cmd, args) => {
      const bin = which(cmd);
      if (!bin) return { ok: false, line: "" };
      const r = spawnSync(bin, args, { encoding: "utf-8", timeout: 4000 });
      if (r.error || r.status !== 0) {
        return { ok: false, line: (r.stderr || r.stdout || "").trim().split("\n")[0] ?? "" };
      }
      return {
        ok: true,
        line: (r.stdout || r.stderr || "").trim().split("\n")[0] ?? "",
      };
    },
    exists: existsSync,
    writable: (path) => {
      try {
        accessSync(path, constants.W_OK);
        return true;
      } catch {
        return false;
      }
    },
    env: process.env,
    platform: process.platform,
    arch: process.arch,
    release: osRelease(),
    nodeVersion: process.version,
  };
}

function parseSemver(v: string): [number, number, number] | null {
  const m = v.replace(/^v/, "").match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function gte(a: string, b: string): boolean {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return false;
  for (let i = 0; i < 3; i++) {
    if (pa[i]! > pb[i]!) return true;
    if (pa[i]! < pb[i]!) return false;
  }
  return true;
}

function entry(
  partial: Omit<CapabilityEntry, "state"> & { state: CapabilityState },
): CapabilityEntry {
  return partial;
}

function toolEntry(opts: {
  name: string;
  category: CapabilityEntry["category"];
  requirement: CapabilityEntry["requirement"];
  cmd: string;
  versionArgs: string[];
  depends: string;
  impact: string;
  remediation: string;
  min?: string;
  probes: DiscoverProbes;
}): CapabilityEntry {
  const path = opts.probes.which(opts.cmd);
  if (!path) {
    return entry({
      name: opts.name,
      category: opts.category,
      state: "missing",
      requirement: opts.requirement,
      depends_on_resource: opts.depends,
      impact_if_absent: opts.impact,
      remediation: opts.remediation,
      min_requirement: opts.min,
      reason: "not_on_PATH",
    });
  }
  const ver = opts.probes.version(opts.cmd, opts.versionArgs);
  let state: CapabilityState = ver.ok ? "available" : "degraded";
  let reason = ver.ok ? "on_PATH" : "binary_present_version_probe_failed";
  if (opts.min && ver.ok) {
    const extracted = ver.line.match(/v?\d+\.\d+\.\d+/)?.[0] ?? ver.line;
    if (parseSemver(extracted) && !gte(extracted, opts.min)) {
      state = "incompatible";
      reason = `version ${extracted} < min ${opts.min}`;
    }
  }
  return entry({
    name: opts.name,
    category: opts.category,
    state,
    requirement: opts.requirement,
    version: ver.line || undefined,
    path,
    min_requirement: opts.min,
    depends_on_resource: opts.depends,
    impact_if_absent: opts.impact,
    remediation: opts.remediation,
    reason,
  });
}

/** Discover host capabilities without installing or invoking agents. */
export function discoverEnvironment(opts: DiscoverOptions = {}): EnvironmentSnapshot {
  const probes = { ...defaultProbes(), ...opts.probes };
  const cwd = resolve(opts.cwd ?? process.cwd());
  const workspace = opts.workspace ? resolve(opts.workspace) : cwd;
  const capabilities: CapabilityEntry[] = [];
  const notes: string[] = [
    "Discovery uses which/--version only; no package install; no agent invoke.",
  ];

  // --- Core: Node ---
  const nodeVer = probes.nodeVersion;
  const nodeOk = gte(nodeVer, NODE_MIN);
  capabilities.push(
    entry({
      name: "node",
      category: "runtime",
      state: nodeOk ? "available" : "incompatible",
      requirement: "core",
      version: nodeVer,
      path: probes.which("node"),
      min_requirement: `>=${NODE_MIN}`,
      depends_on_resource: "EvolveLoop Core / StateDb (node:sqlite)",
      impact_if_absent: "Core cannot start",
      remediation: `Install Node.js ${NODE_MIN}+ (ADR-V51-011)`,
      reason: nodeOk ? "meets_min" : `need >=${NODE_MIN}`,
    }),
  );

  // Package managers (optional, project-relevant)
  for (const pm of [
    { cmd: "npm", name: "npm" },
    { cmd: "pnpm", name: "pnpm" },
    { cmd: "yarn", name: "yarn" },
  ] as const) {
    capabilities.push(
      toolEntry({
        name: pm.name,
        category: "package_manager",
        requirement: "optional",
        cmd: pm.cmd,
        versionArgs: ["--version"],
        depends: "orchestrator install / project tooling",
        impact: "Cannot install orchestrator deps with this manager",
        remediation: `Install ${pm.name} or use another package manager`,
        probes,
      }),
    );
  }

  // Git — optional for Core; required only for git-backed capabilities
  capabilities.push(
    toolEntry({
      name: "git",
      category: "vcs",
      requirement: "optional",
      cmd: "git",
      versionArgs: ["--version"],
      depends: "worktree, dirty-baseline, git.mutate capabilities",
      impact: "Git-dependent capabilities blocked; Core still boots",
      remediation: "Install git and ensure it is on PATH",
      probes,
    }),
  );

  // Git worktree feature probe (safe)
  const gitPath = probes.which("git");
  if (gitPath) {
    const wt = probes.version("git", ["worktree", "list"]);
    capabilities.push(
      entry({
        name: "git_worktree",
        category: "vcs",
        state: wt.ok ? "available" : "degraded",
        requirement: "optional",
        path: gitPath,
        depends_on_resource: "isolated worktrees / integration workspace",
        impact_if_absent: "Worktree isolation unavailable",
        remediation: "Upgrade git (≥2.5) with worktree support",
        reason: wt.ok ? "worktree_list_ok" : "worktree_list_failed",
      }),
    );
  } else {
    capabilities.push(
      entry({
        name: "git_worktree",
        category: "vcs",
        state: "missing",
        requirement: "optional",
        depends_on_resource: "isolated worktrees / integration workspace",
        impact_if_absent: "Worktree isolation unavailable",
        remediation: "Install git first",
        reason: "git_missing",
      }),
    );
  }

  // Python — optional; absence must not block Core
  capabilities.push(
    toolEntry({
      name: "python3",
      category: "language",
      requirement: "optional",
      cmd: "python3",
      versionArgs: ["--version"],
      depends: "Wiki CLI / some hooks",
      impact: "Wiki grounding CLI may be unavailable; Core boots",
      remediation: "Install Python 3 if wiki CLI/hooks are needed",
      probes,
    }),
  );
  for (const t of [
    { cmd: "pip3", name: "pip3" },
    { cmd: "uv", name: "uv" },
  ] as const) {
    capabilities.push(
      toolEntry({
        name: t.name,
        category: "package_manager",
        requirement: "optional",
        cmd: t.cmd,
        versionArgs: ["--version"],
        depends: "Python tooling",
        impact: `Cannot manage Python packages via ${t.name}`,
        remediation: `Install ${t.name} if needed`,
        probes,
      }),
    );
  }

  // Other language toolchains (optional)
  for (const t of [
    { cmd: "go", name: "go", args: ["version"], cat: "language" as const },
    { cmd: "cargo", name: "rust_cargo", args: ["--version"], cat: "language" as const },
    { cmd: "java", name: "java", args: ["-version"], cat: "language" as const },
    { cmd: "mvn", name: "maven", args: ["-version"], cat: "package_manager" as const },
    { cmd: "gradle", name: "gradle", args: ["--version"], cat: "package_manager" as const },
    { cmd: "dotnet", name: "dotnet", args: ["--version"], cat: "language" as const },
  ]) {
    capabilities.push(
      toolEntry({
        name: t.name,
        category: t.cat,
        requirement: "optional",
        cmd: t.cmd,
        versionArgs: t.args,
        depends: `${t.name} project capabilities`,
        impact: `Projects needing ${t.name} cannot use that toolchain`,
        remediation: `Install ${t.cmd} if required by a Skill/project`,
        probes,
      }),
    );
  }

  // Containers
  for (const c of ["docker", "podman"] as const) {
    capabilities.push(
      toolEntry({
        name: c,
        category: "container",
        requirement: "optional",
        cmd: c,
        versionArgs: ["--version"],
        depends: "containerized sandbox / optional isolation",
        impact: "Container-based isolation unavailable",
        remediation: `Install ${c}`,
        probes,
      }),
    );
  }

  // Sandbox: bwrap / cgroup — optional for Core boot; required for secure OS sandbox capability
  const bwrap = probes.which("bwrap");
  capabilities.push(
    entry({
      name: "bubblewrap",
      category: "sandbox",
      state: bwrap ? "available" : "missing",
      requirement: "optional",
      path: bwrap,
      depends_on_resource: "Linux OS sandbox (secure agent workspace)",
      impact_if_absent: "Secure bwrap sandbox capability blocked; Core still boots",
      remediation: "Install bubblewrap (bwrap) on Linux",
      reason: bwrap ? "on_PATH" : "not_on_PATH",
    }),
  );
  const cgroup = probes.exists("/sys/fs/cgroup/cgroup.controllers");
  capabilities.push(
    entry({
      name: "cgroup_v2",
      category: "sandbox",
      state: cgroup ? "available" : "missing",
      requirement: "optional",
      path: cgroup ? "/sys/fs/cgroup/cgroup.controllers" : undefined,
      depends_on_resource: "resource controllers for sandbox",
      impact_if_absent: "cgroup limits unavailable; bwrap path may still work",
      remediation: "Use a cgroup-v2 capable host when resource caps are required",
      reason: cgroup ? "controllers_present" : "controllers_absent",
    }),
  );
  capabilities.push(
    toolEntry({
      name: "prlimit",
      category: "sandbox",
      requirement: "optional",
      cmd: "prlimit",
      versionArgs: ["--version"],
      depends: "RLIMIT caps",
      impact: "Timeout/output-only without RLIMIT",
      remediation: "Install util-linux prlimit",
      probes,
    }),
  );

  // Indexing tools
  capabilities.push(
    toolEntry({
      name: "ripgrep",
      category: "indexing",
      requirement: "optional",
      cmd: "rg",
      versionArgs: ["--version"],
      depends: "fast codebase search",
      impact: "Falls back to slower search",
      remediation: "Install ripgrep (rg)",
      probes,
    }),
  );

  // Agent CLIs — presence only (which + --version via probeAllHarnessClis when not injected)
  if (opts.probes?.which) {
    for (const id of ["claude", "codex", "agent", "cursor-agent"] as const) {
      const p = probes.which(id);
      capabilities.push(
        entry({
          name: `agent_cli_${id}`,
          category: "agent_cli",
          state: p ? "available" : "missing",
          requirement: "optional",
          path: p,
          depends_on_resource: `harness adapter ${id}`,
          impact_if_absent: "That harness adapter cannot run real invokes",
          remediation: `Install ${id} CLI if you need that harness (not required for Core)`,
          reason: p ? "on_PATH" : "not_on_PATH",
        }),
      );
    }
  } else {
    for (const p of probeAllHarnessClis()) {
      capabilities.push(
        entry({
          name: `agent_cli_${p.cli_id}`,
          category: "agent_cli",
          state: p.available ? "available" : "missing",
          requirement: "optional",
          version: p.version_hint,
          path: p.path,
          depends_on_resource: `harness adapter ${p.cli_id}`,
          impact_if_absent: "That harness adapter cannot run real invokes",
          remediation: `Install ${p.cli_id} CLI if needed (not required for Core)`,
          reason: p.error ?? "probed",
        }),
      );
    }
  }

  // Model endpoints — env presence only (no network call)
  const ollama = probes.env.OLLAMA_HOST ?? probes.env.OLLAMA_BASE_URL;
  capabilities.push(
    entry({
      name: "ollama_endpoint",
      category: "model_endpoint",
      state: ollama ? "unverified" : "missing",
      requirement: "optional",
      depends_on_resource: "local model provider",
      impact_if_absent: "Ollama provider unavailable until configured",
      remediation: "Set OLLAMA_HOST / run ollama serve (optional)",
      reason: ollama ? "env_pointer_set_not_probed" : "env_unset",
    }),
  );
  const freellm = probes.env.FREELLMAPI_API_KEY;
  capabilities.push(
    entry({
      name: "freellmapi_key",
      category: "secrets",
      state: freellm ? "available" : "missing",
      requirement: "optional",
      depends_on_resource: "FreeLLMAPI provider",
      impact_if_absent: "FreeLLMAPI provider blocked",
      remediation: "Set FREELLMAPI_API_KEY in env (never commit)",
      reason: freellm ? "env_present_value_redacted" : "env_unset",
    }),
  );
  const cursorKey = probes.env.CURSOR_API_KEY;
  capabilities.push(
    entry({
      name: "cursor_api_key",
      category: "secrets",
      state: cursorKey ? "available" : "missing",
      requirement: "optional",
      depends_on_resource: "Cursor agent API path",
      impact_if_absent: "API-key Cursor path blocked (session login may still work)",
      remediation: "Set CURSOR_API_KEY or use agent login (never commit)",
      reason: cursorKey ? "env_present_value_redacted" : "env_unset",
    }),
  );

  // Wiki / knowledge
  const wikiRoot = probes.env.WIKI_ROOT ?? probes.env.RAG_REPO_ROOT;
  let wikiState: CapabilityState = "missing";
  let wikiReason = "WIKI_ROOT/RAG_REPO_ROOT unset";
  if (wikiRoot) {
    if (probes.exists(wikiRoot)) {
      wikiState = "available";
      wikiReason = "path_exists";
    } else {
      wikiState = "blocked";
      wikiReason = "path_missing_on_disk";
    }
  }
  capabilities.push(
    entry({
      name: "wiki_root",
      category: "knowledge",
      state: wikiState,
      requirement: "optional",
      path: wikiRoot,
      depends_on_resource: "KnowledgeBackend wiki grounding",
      impact_if_absent: "Grounding-based tasks degrade; Core boots",
      remediation: "Set WIKI_ROOT to an existing readable vault directory",
      reason: wikiReason,
    }),
  );

  // MCP config presence (no server start)
  const mcpJson = join(workspace, "mcp", "mcp.json");
  const mcpAlt = probes.env.MCP_CONFIG_PATH;
  const mcpPresent = probes.exists(mcpJson) || (mcpAlt ? probes.exists(mcpAlt) : false);
  capabilities.push(
    entry({
      name: "mcp_config",
      category: "mcp",
      state: mcpPresent ? "unverified" : "missing",
      requirement: "optional",
      path: mcpAlt && probes.exists(mcpAlt) ? mcpAlt : mcpPresent ? mcpJson : undefined,
      depends_on_resource: "MCP servers (M06)",
      impact_if_absent: "MCP tools unavailable until configured",
      remediation: "Provide mcp/mcp.json or MCP_CONFIG_PATH (credentials via env)",
      reason: mcpPresent ? "config_present_servers_not_started" : "no_mcp_config",
    }),
  );

  // Workspace permissions + disk
  const evolveloopDir = join(workspace, ".evolveloop");
  const wsExists = probes.exists(workspace);
  let wsWritable = false;
  if (wsExists) {
    wsWritable = probes.writable(workspace);
  }
  capabilities.push(
    entry({
      name: "workspace_writable",
      category: "workspace",
      state: !wsExists ? "missing" : wsWritable ? "available" : "blocked",
      requirement: "core",
      path: workspace,
      depends_on_resource: "Core state (.evolveloop)",
      impact_if_absent: "Cannot persist Core state",
      remediation: "Ensure workspace exists and is writable",
      reason: !wsExists ? "missing" : wsWritable ? "writable" : "not_writable",
    }),
  );
  if (probes.exists(evolveloopDir)) {
    capabilities.push(
      entry({
        name: "evolveloop_dir",
        category: "workspace",
        state: probes.writable(evolveloopDir) ? "available" : "blocked",
        requirement: "core",
        path: evolveloopDir,
        depends_on_resource: "durable Core data",
        impact_if_absent: "State writes fail",
        remediation: "Fix permissions on .evolveloop",
        reason: "present",
      }),
    );
  } else {
    capabilities.push(
      entry({
        name: "evolveloop_dir",
        category: "workspace",
        state: wsWritable ? "degraded" : "blocked",
        requirement: "core",
        path: evolveloopDir,
        depends_on_resource: "durable Core data",
        impact_if_absent: "Will be created on first write if parent writable",
        remediation: "Run evolve setup or ensure parent is writable",
        reason: "not_yet_created",
      }),
    );
  }

  // Disk space hint (best-effort; never fail Core solely on this)
  try {
    const free = freemem();
    const total = totalmem();
    const low = free < 100 * 1024 * 1024;
    capabilities.push(
      entry({
        name: "host_memory",
        category: "runtime",
        state: low ? "degraded" : "available",
        requirement: "optional",
        depends_on_resource: "process headroom",
        impact_if_absent: "May OOM under heavy parallel work",
        remediation: "Free memory or reduce concurrency limits",
        reason: `free_mb=${Math.round(free / 1024 / 1024)} total_mb=${Math.round(total / 1024 / 1024)}`,
      }),
    );
  } catch {
    /* ignore */
  }

  // Platform note
  if (probes.platform !== "linux") {
    notes.push(
      `platform=${probes.platform}: Linux sandbox (bwrap) unavailable; Core still operable with degraded sandbox.`,
    );
    capabilities.push(
      entry({
        name: "platform_linux_sandbox",
        category: "sandbox",
        state: "blocked",
        requirement: "optional",
        depends_on_resource: "bwrap OS sandbox",
        impact_if_absent: "Linux-only sandbox features unavailable",
        remediation: "Run on Linux for full sandbox, or accept degraded mode",
        reason: `platform=${probes.platform}`,
      }),
    );
  }

  const coreCaps = capabilities.filter((c) => c.requirement === "core");
  const coreBlockers = coreCaps
    .filter((c) => c.state === "missing" || c.state === "incompatible" || c.state === "blocked")
    .map((c) => `${c.name}:${c.state}${c.reason ? `(${c.reason})` : ""}`);

  return {
    kind: "EnvironmentSnapshot",
    schema_version: 1,
    checked_at: new Date().toISOString(),
    os: {
      platform: probes.platform,
      arch: probes.arch,
      release: probes.release,
    },
    cwd,
    workspace,
    data_dir: opts.dataDir,
    capabilities,
    core_ok: coreBlockers.length === 0,
    core_blockers: coreBlockers,
    notes,
  };
}

/** Convenience: whether a named capability is available. */
export function capabilityState(
  snapshot: EnvironmentSnapshot,
  name: string,
): CapabilityState | undefined {
  return snapshot.capabilities.find((c) => c.name === name)?.state;
}

/** Disk usage for a path (bytes) — safe, no mutation. */
export function pathSizeHint(path: string): number | null {
  try {
    if (!existsSync(path)) return null;
    return statSync(path).size;
  } catch {
    return null;
  }
}
