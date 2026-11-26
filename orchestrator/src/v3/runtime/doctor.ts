/**
 * evolve runtime doctor — capability checks with PASS|WARNING|FAIL|BLOCKED|UNAVAILABLE.
 * V5.1 M02 — also attaches EnvironmentDoctorReport (core vs optional; no agent invoke).
 */

import { existsSync, readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { SandboxManager } from "../sandbox/manager.js";
import { which } from "../sandbox/which.js";
import { harnessDoctor, inspectHarness } from "../harness/runtime.js";
import { ipcSocketPath, ipcCall, ensureIpcToken } from "../coordinator/ipc.js";
import { resolveV3DataPaths } from "../paths.js";
import { agentWorkspaceProfile } from "../security/profiles.js";
import { probeAllHarnessClis } from "../adapters/drivers/cli-probe.js";
import { buildEnvironmentDoctorReport } from "../environment/index.js";

export type DoctorStatus = "PASS" | "WARNING" | "FAIL" | "BLOCKED" | "UNAVAILABLE";

export interface DoctorCheck {
  id: string;
  status: DoctorStatus;
  detail: string;
  required: boolean;
}

async function checkSandboxLive(): Promise<DoctorCheck> {
  const bwrap = which("bwrap");
  if (!bwrap) {
    return {
      id: "sandbox_bubblewrap",
      status: "UNAVAILABLE",
      detail: "bwrap not on PATH — optional for Core; required for secure OS sandbox capability",
      required: false,
    };
  }
  const ws = mkdtempSync(join(tmpdir(), "el-doctor-sb-"));
  writeFileSync(join(ws, "ping.txt"), "pong");
  try {
    const res = await new SandboxManager().exec({
      argv: ["/bin/cat", join(ws, "ping.txt")],
      profile: agentWorkspaceProfile(ws),
      env: { PATH: "/bin:/usr/bin" },
    });
    if (res.blocked) {
      return {
        id: "sandbox_bubblewrap",
        status: "FAIL",
        detail: `blocked:${res.block_reason}`,
        required: false,
      };
    }
    if (res.exit_code !== 0 || !res.stdout.includes("pong")) {
      return {
        id: "sandbox_bubblewrap",
        status: "FAIL",
        detail: `exec_failed exit=${res.exit_code}`,
        required: false,
      };
    }
    return {
      id: "sandbox_bubblewrap",
      status: "PASS",
      detail: "live bwrap exec OK",
      required: false,
    };
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
}

export async function runtimeDoctor(dataDir: string): Promise<{
  kind: "RuntimeDoctorReport";
  checked_at: string;
  checks: DoctorCheck[];
  summary: { pass: number; fail: number; warning: number; blocked: number; unavailable: number };
  /** V5.1 M02 — structured capability matrix (core vs optional). */
  environment: ReturnType<typeof buildEnvironmentDoctorReport>;
  raw: Record<string, unknown>;
}> {
  const paths = resolveV3DataPaths(dataDir);
  const checks: DoctorCheck[] = [];

  checks.push({
    id: "platform_linux",
    status: process.platform === "linux" ? "PASS" : "UNAVAILABLE",
    detail: `${process.platform} — Linux required only for bwrap OS sandbox (Core OK elsewhere)`,
    required: false,
  });

  checks.push(await checkSandboxLive());

  checks.push({
    id: "prlimit",
    status: which("prlimit") ? "PASS" : "WARNING",
    detail: which("prlimit")
      ? "available for RLIMIT caps"
      : "absent — timeout/output only",
    required: false,
  });

  checks.push({
    id: "cgroup_v2",
    status: existsSync("/sys/fs/cgroup/cgroup.controllers") ? "PASS" : "WARNING",
    detail: "present for future controllers; not required for bubblewrap path",
    required: false,
  });

  const sock = ipcSocketPath(dataDir);
  const leader = join(paths.coordinatorDir, "leader.lock");
  if (existsSync(sock)) {
    try {
      ensureIpcToken(dataDir);
      const ping = await ipcCall(dataDir, "ping", {}, 2000);
      checks.push({
        id: "coordinator_ipc",
        status: ping.ok ? "PASS" : "FAIL",
        detail: ping.ok ? "ping ok" : String(ping.error),
        required: false,
      });
    } catch (err) {
      checks.push({
        id: "coordinator_ipc",
        status: "FAIL",
        detail: `socket exists but ipc failed: ${String(err)}`,
        required: false,
      });
    }
  } else {
    checks.push({
      id: "coordinator_ipc",
      status: "UNAVAILABLE",
      detail: "daemon not running (optional until service start)",
      required: false,
    });
  }

  checks.push({
    id: "leader_lock_file",
    status: existsSync(leader) ? "WARNING" : "PASS",
    detail: existsSync(leader)
      ? "leader.lock present — verify live owner"
      : "no leader.lock",
    required: false,
  });

  const probes = probeAllHarnessClis();
  for (const p of probes) {
    checks.push({
      id: `harness_cli_${p.cli_id}`,
      status: p.available ? "PASS" : "UNAVAILABLE",
      detail: p.available ? p.path ?? "on_path" : p.error ?? "missing",
      required: false,
    });
  }

  // M02: do NOT invoke agent CLIs (auth status). Presence/env pointers only.
  const cursorApiKeySet = !!process.env.CURSOR_API_KEY;
  checks.push({
    id: "harness_claude_auth",
    status: "UNAVAILABLE",
    detail: "auth status not probed (M02: discovery must not invoke agents) — run claude auth status manually if needed",
    required: false,
  });
  checks.push({
    id: "harness_cursor_agent_session",
    status: "UNAVAILABLE",
    detail: "session auth not probed (M02: no agent invoke) — run agent status manually if needed",
    required: false,
  });
  checks.push({
    id: "harness_cursor_api_key",
    status: cursorApiKeySet ? "PASS" : "BLOCKED",
    detail: cursorApiKeySet
      ? "CURSOR_API_KEY set (value redacted)"
      : "CURSOR_API_KEY unset — Cursor API path blocked until env set or manual session login",
    required: false,
  });

  checks.push({
    id: "consent_flag",
    status: process.env.EVOLVELOOP_HARNESS_CONSENT === "true" ? "WARNING" : "PASS",
    detail:
      process.env.EVOLVELOOP_HARNESS_CONSENT === "true"
        ? "consent enabled in this process — keep scoped to validation"
        : "consent not set (dry-run default)",
    required: false,
  });

  if (process.env.EVOLVELOOP_ALLOW_HOST_FALLBACK === "true") {
    checks.push({
      id: "insecure_host_fallback",
      status: "FAIL",
      detail: "EVOLVELOOP_ALLOW_HOST_FALLBACK=true is forbidden for secure profiles",
      required: true,
    });
  }

  const gitOk = spawnSync("git", ["--version"], { encoding: "utf-8" });
  checks.push({
    id: "git",
    status: gitOk.status === 0 ? "PASS" : "UNAVAILABLE",
    detail:
      gitOk.status === 0
        ? (gitOk.stdout || gitOk.stderr || "").trim()
        : "git missing — only git-dependent capabilities affected (Core OK)",
    required: false,
  });

  checks.push({
    id: "approvals_dir",
    status: existsSync(paths.approvalsDir) ? "PASS" : "WARNING",
    detail: paths.approvalsDir,
    required: false,
  });

  // Orphan hint: process-sessions with running status
  let orphans = 0;
  if (existsSync(paths.processSessionsDir)) {
    try {
      const { readdirSync } = await import("node:fs");
      for (const f of readdirSync(paths.processSessionsDir)) {
        if (!f.endsWith(".json")) continue;
        const sessions = JSON.parse(
          readFileSync(join(paths.processSessionsDir, f), "utf-8"),
        ) as Array<{ status: string; pid?: number }>;
        for (const s of sessions) {
          if (s.status === "running" && s.pid != null && !existsSync(`/proc/${s.pid}`)) {
            orphans += 1;
          }
        }
      }
    } catch {
      /* */
    }
  }
  checks.push({
    id: "orphan_process_sessions",
    status: orphans === 0 ? "PASS" : "WARNING",
    detail: `stale_running_records=${orphans}`,
    required: false,
  });

  try {
    inspectHarness("claude-code");
    checks.push({
      id: "harness_contract_claude",
      status: "PASS",
      detail: "contract inspect OK",
      required: false,
    });
  } catch (err) {
    checks.push({
      id: "harness_contract_claude",
      status: "FAIL",
      detail: String(err),
      required: false,
    });
  }

  const summary = {
    pass: checks.filter((c) => c.status === "PASS").length,
    fail: checks.filter((c) => c.status === "FAIL").length,
    warning: checks.filter((c) => c.status === "WARNING").length,
    blocked: checks.filter((c) => c.status === "BLOCKED").length,
    unavailable: checks.filter((c) => c.status === "UNAVAILABLE").length,
  };

  const environment = buildEnvironmentDoctorReport({
    workspace: dataDir,
    dataDir: paths.root,
  });

  return {
    kind: "RuntimeDoctorReport",
    checked_at: new Date().toISOString(),
    checks,
    summary,
    environment,
    raw: {
      sandbox_status: new SandboxManager().status(),
      harness: harnessDoctor(),
      node: process.version,
      data_dir: paths.root,
      systemd_user_cli: which("systemctl") != null,
      core_ok: environment.core.ok,
    },
  };
}
