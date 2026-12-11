import { describe, expect, it } from "vitest";
import {
  buildHardenedDockerArgs,
  resolveDockerWorkspace,
  rewriteWorkspaceArgv,
} from "../../src/v3/sandbox/backends/docker.js";
import { SandboxManager } from "../../src/v3/sandbox/manager.js";
import type { SandboxExecRequest } from "../../src/v3/sandbox/types.js";

function request(partial: { argv: string[]; cwd?: string }): SandboxExecRequest {
  return {
    argv: partial.argv,
    cwd: partial.cwd,
    profile: {
      kind: "SandboxProfile",
      profile_id: "agent-workspace",
      display_name: "test",
      require_os_sandbox: true,
      filesystem: {
        workspace_rw: "/tmp/el-ws",
        read_only_paths: [],
        denied_paths: [],
        allow_special_files: false,
      },
      network: { mode: "deny", allowlist: [] },
      process: { timeout_ms: 30_000, max_output_bytes: 1_000_000 },
      secrets: {
        inherit_full_env: false,
        env_allowlist: [],
        injectable_secret_keys: [],
        redact_patterns: [],
      },
      capabilities: [],
      notes: [],
    },
  };
}

describe("Docker workspace mount", () => {
  it("prefers cwd over the profile workspace", () => {
    const resolved = resolveDockerWorkspace(
      request({ argv: ["echo"], cwd: "/work/cwd" }),
    );
    expect(resolved).toBe("/work/cwd");
  });

  it("uses the profile workspace when cwd is absent", () => {
    expect(resolveDockerWorkspace(request({ argv: ["echo"] }))).toBe("/tmp/el-ws");
  });

  it("mounts that workspace at /workspace and rewrites host paths in argv", () => {
    const args = buildHardenedDockerArgs(
      request({
        argv: ["/bin/cat", "/tmp/el-ws/marker.txt", "/tmp/outside/secret.txt"],
      }),
    );
    expect(args).toContain("/tmp/el-ws:/workspace:rw");
    expect(args).toContain("-w");
    expect(args).toContain("/workspace");
    expect(args).toContain("/workspace/marker.txt");
    expect(args).toContain("/tmp/outside/secret.txt");
    expect(args).not.toContain("/tmp/el-ws/marker.txt");
    expect(args).toContain("65534:65534");
    expect(args).toContain("--network");
    expect(args).toContain("none");
  });

  it("keeps the cwd mount contract used by the hardened-args benchmark", () => {
    const args = buildHardenedDockerArgs(
      request({
        argv: ["echo", "hello"],
        cwd: "/tmp/evolveloop-isolated-ws",
      }),
      { readOnlyWorkspace: true },
    );
    expect(args).toContain("/tmp/evolveloop-isolated-ws:/workspace:ro");
  });
});

describe("sandbox backend preference", () => {
  it("selects bubblewrap when bubblewrap and docker are both available", () => {
    const status = new SandboxManager().status();
    const bwrap = status.backends.find((b) => b.backend_id === "bubblewrap");
    const docker = status.backends.find((b) => b.backend_id === "docker");
    if (!bwrap?.available || !docker?.available) return;
    expect(status.preferred?.backend_id).toBe("bubblewrap");
  });
});

describe("rewriteWorkspaceArgv", () => {
  const cases: Array<[string, string | undefined, string[], string[]]> = [
    ["no workspace", undefined, ["/bin/cat", "/tmp/el-ws/a"], ["/bin/cat", "/tmp/el-ws/a"]],
    ["exact root", "/tmp/el-ws", ["/tmp/el-ws"], ["/workspace"]],
    ["file inside", "/tmp/el-ws", ["/tmp/el-ws/marker.txt"], ["/workspace/marker.txt"]],
    ["nested file", "/tmp/el-ws", ["/tmp/el-ws/src/a.ts"], ["/workspace/src/a.ts"]],
    ["trailing slash", "/tmp/el-ws/", ["/tmp/el-ws/a"], ["/workspace/a"]],
    ["sibling prefix stays", "/tmp/el-ws", ["/tmp/el-ws-other/a"], ["/tmp/el-ws-other/a"]],
    ["outside path stays", "/tmp/el-ws", ["/etc/passwd"], ["/etc/passwd"]],
    ["unrelated token stays", "/tmp/el-ws", ["echo", "ok"], ["echo", "ok"]],
  ];

  it.each(cases)("%s", (_name, workspace, argv, expected) => {
    expect(rewriteWorkspaceArgv(argv, workspace)).toEqual(expected);
  });
});
