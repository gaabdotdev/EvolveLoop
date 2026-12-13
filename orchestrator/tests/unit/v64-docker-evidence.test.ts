import { describe, expect, it } from "vitest";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DockerSandboxBackend,
  buildHardenedDockerArgs,
} from "../../src/v3/sandbox/backends/docker.js";
import type { SandboxExecRequest } from "../../src/v3/sandbox/types.js";

function request(partial: { argv: string[]; cwd: string }): SandboxExecRequest {
  return {
    argv: partial.argv,
    cwd: partial.cwd,
    profile: {
      kind: "SandboxProfile",
      profile_id: "agent-workspace",
      display_name: "test",
      require_os_sandbox: true,
      filesystem: {
        workspace_rw: partial.cwd,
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

describe("V6.4 Docker evidence lifecycle", () => {
  it("builds create args without premature --rm", () => {
    const args = buildHardenedDockerArgs(
      request({ argv: ["echo", "ok"], cwd: "/tmp/el-docker-ev" }),
    );
    expect(args[0]).toBe("create");
    expect(args).not.toContain("--rm");
    expect(args).toContain("--cap-drop=ALL");
    expect(args).toContain("--network");
    expect(args).toContain("none");
    expect(args.join(" ")).not.toContain("docker.sock");
  });

  it("preserves exit code and logs for success and failure before cleanup", async () => {
    const backend = new DockerSandboxBackend({ timeoutMs: 20_000 });
    const probe = backend.probe();
    if (!probe.available) {
      expect(probe.available).toBe(false);
      return;
    }

    const wsOk = mkdtempSync(join(tmpdir(), "v64-docker-ok-"));
    const ok = await backend.exec(request({ argv: ["echo", "v64-ok"], cwd: wsOk }));
    expect(ok.blocked).not.toBe(true);
    expect(ok.exit_code).toBe(0);
    expect(ok.stdout).toContain("v64-ok");
    expect(ok.docker_evidence?.container_id).toMatch(/^[a-f0-9]{12,64}$/i);
    expect(ok.docker_evidence?.exit_code).toBe(0);
    expect(ok.docker_evidence?.cleanup_status).toBe("completed");
    expect(ok.docker_evidence?.stdout_ref).toBeTruthy();
    expect(ok.docker_evidence?.evidence_path).toBeTruthy();
    expect(existsSync(ok.docker_evidence!.evidence_path!)).toBe(true);
    const okJson = JSON.parse(readFileSync(ok.docker_evidence!.evidence_path!, "utf-8"));
    expect(okJson.container_id).toBe(ok.docker_evidence!.container_id);
    expect(okJson.exit_code).toBe(0);

    const wsFail = mkdtempSync(join(tmpdir(), "v64-docker-fail-"));
    const fail = await backend.exec(
      request({ argv: ["sh", "-c", "echo boom >&2; exit 7"], cwd: wsFail }),
    );
    expect(fail.exit_code).toBe(7);
    expect(fail.stderr).toContain("boom");
    expect(fail.docker_evidence?.exit_code).toBe(7);
    expect(fail.docker_evidence?.cleanup_status).toBe("completed");
    expect(fail.docker_evidence?.container_id).toBeTruthy();
    expect(existsSync(fail.docker_evidence!.evidence_path!)).toBe(true);
  }, 60_000);
});
