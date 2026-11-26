import type { AdapterId } from "../types.js";
import { CursorJobsAdapterDriver } from "./cursor-jobs.js";
import { CliProcessAdapterDriver } from "./cli-process.js";
import { probeHarnessCli } from "./cli-probe.js";
import type { AgentAdapterDriver } from "./types.js";

function claudeDriver(): AgentAdapterDriver {
  // Always CliProcess — dry-run must work without CLI on PATH (V5.1 M01-E).
  return new CliProcessAdapterDriver({
    adapter_id: "claude-code",
    cli_id: "claude",
    buildArgs: (promptPath) => [
      "-p",
      "--output-format",
      "text",
      `Read the EvolveLoop handoff prompt at ${promptPath} and continue the assigned task without redoing verified TRUE_PASS work.`,
    ],
    notes: [
      "Claude Code CLI bridge (print mode)",
      "Does not claim IDE session injection or full permission mediation",
      "Cancel only for Core-owned spawned PIDs (process-sessions)",
      "dry-run writes prompt without requiring claude on PATH; real spawn needs CLI + consent",
    ],
  });
}

function codexDriver(): AgentAdapterDriver {
  return new CliProcessAdapterDriver({
    adapter_id: "codex",
    cli_id: "codex",
    buildArgs: (promptPath) => [
      "exec",
      `Continue EvolveLoop task using prompt file ${promptPath}`,
    ],
    notes: [
      "Codex CLI bridge — args are best-effort; validate against installed Codex version",
      "Cancel only for Core-owned spawned PIDs",
      "dry-run writes prompt without requiring codex on PATH; real spawn needs CLI + consent",
    ],
  });
}

function antigravityDriver(): AgentAdapterDriver {
  // Prefer cursor-agent (`agent`) when present — prior argv `--prompt-file` was invalid for it.
  const cursorProbe = probeHarnessCli("cursor-agent");
  const probe = cursorProbe.available ? cursorProbe : probeHarnessCli("antigravity");
  const isCursorAgent =
    probe.available &&
    (probe.cli_id === "cursor-agent" ||
      (probe.path?.endsWith("/agent") ?? false) ||
      (probe.path?.endsWith("/cursor-agent") ?? false));
  // cli_id selects probe target inside CliProcess; default antigravity when neither present.
  const cliId = isCursorAgent ? "cursor-agent" : "antigravity";
  return new CliProcessAdapterDriver({
    adapter_id: "antigravity",
    cli_id: cliId,
    buildArgs: (promptPath, request) => {
      if (isCursorAgent) {
        const workspace = request.workspace_path;
        const args = [
          "-p",
          "--output-format",
          "text",
          // Workspace trust for non-interactive disposable fixtures — NOT authentication.
          // Auth is session-based (`agent login` / `agent status`) or CURSOR_API_KEY.
          "--trust",
        ];
        if (request.cli_mode === "ask" || request.cli_mode === "plan") {
          args.push("--mode", request.cli_mode);
        }
        // Tool permission for consented live engineering (npm/git). Not auth.
        if (request.force_tools !== false && request.cli_mode !== "ask" && request.cli_mode !== "plan") {
          args.push("--force");
        }
        if (workspace) {
          args.push("--workspace", workspace);
        }
        args.push(
          `Read the EvolveLoop handoff prompt at ${promptPath} and complete the assigned task. Stay strictly inside the workspace. Do not modify files outside it.`,
        );
        return args;
      }
      return ["--prompt-file", promptPath];
    },
    notes: [
      isCursorAgent
        ? "cursor-agent bridge via antigravity adapter_id (print mode + workspace trust)"
        : "Antigravity CLI bridge — experimental argv; validate locally",
      "Cancel only for Core-owned spawned PIDs",
      "--trust scopes workspace trust after session auth; it is not an auth substitute",
      "dry-run writes prompt without requiring CLI on PATH; real spawn needs CLI + consent",
    ],
  });
}

let cached: Record<AdapterId, AgentAdapterDriver> | null = null;

function drivers(): Record<AdapterId, AgentAdapterDriver> {
  if (!cached) {
    cached = {
      cursor: new CursorJobsAdapterDriver(),
      "claude-code": claudeDriver(),
      codex: codexDriver(),
      antigravity: antigravityDriver(),
    };
  }
  return cached;
}

export function getAdapterDriver(adapterId: AdapterId): AgentAdapterDriver {
  return drivers()[adapterId];
}

export function listAdapterDrivers(): AgentAdapterDriver[] {
  return Object.values(drivers());
}
