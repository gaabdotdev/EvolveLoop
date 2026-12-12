/**
 * Read-only snapshot for the Command Center.
 * Missing sources stay absent. This loader does not create state directories.
 */

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { collectAgents, defaultWorkspaceV3DataDir } from "../agent-handles/list-view.js";
import { resolveAgentHandlesPreference } from "../agent-handles/preference.js";
import { detectWorkspaceSession } from "../evolve-shell/workspace-session.js";
import { probeProviderReadiness } from "../evolve-shell/provider-readiness.js";
import { resolveV3DataPaths } from "../paths.js";
import { defaultRuntimeSockPath } from "../daemon/uds.js";
import { loadHonestTokenTelemetry } from "../token-economy/honest-telemetry.js";
import type { HonestMetric } from "../evolve-shell/footer.js";
import { classifyAttention } from "./attention.js";
import { estimateEta, ETA_UNAVAILABLE } from "./eta.js";
import { ExecutionEventLog, type ExecutionEvent } from "./execution-events.js";

export interface CommandCenterAgent {
  id: string;
  role: string;
  state: string;
  task_id: string | null;
  parent_agent_id: string | null;
}

export interface CommandCenterSnapshot {
  workspace: string;
  branch: string | null;
  git_status: string[];
  git_error: string | null;
  runtime_socket: boolean;
  session_state: string | null;
  session_message: string;
  agents: CommandCenterAgent[];
  handles_enabled: boolean;
  events: ExecutionEvent[];
  tokens_mso: string;
  tokens_workers: string;
  providers: string;
  pending_approvals: number | null;
  eta_label: string;
  attention: Array<{ kind: string; summary: string }>;
}

export function executionEventLogPath(workspace: string): string {
  return join(workspace, ".evolveloop", "execution-events.jsonl");
}

function formatMetric(metric: HonestMetric): string {
  if (metric.provenance === "UNAVAILABLE" || metric.value == null) return "indisponível";
  return `${metric.value} (${metric.provenance})`;
}

function readGit(workspace: string): { branch: string | null; lines: string[]; error: string | null } {
  try {
    const gitOpts = { cwd: workspace, encoding: "utf8" as const, timeout: 1500, stdio: "pipe" as const };
    const branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], gitOpts).trim();
    const status = execFileSync("git", ["status", "--short"], gitOpts);
    const lines = status.split("\n").map((line) => line.trimEnd()).filter(Boolean).slice(0, 20);
    return { branch: branch || null, lines, error: null };
  } catch {
    return { branch: null, lines: [], error: "git indisponível" };
  }
}

function readEvents(workspace: string): ExecutionEvent[] {
  const path = executionEventLogPath(workspace);
  if (!existsSync(path)) return [];
  const log = new ExecutionEventLog(path);
  const after = Math.max(0, log.lastSequence() - 40);
  return log.replay(after);
}

export function loadCommandCenterSnapshot(workspace: string): CommandCenterSnapshot {
  const session = detectWorkspaceSession(workspace);
  const tokens = loadHonestTokenTelemetry(workspace);
  const git = readGit(workspace);
  const events = readEvents(workspace);
  let agents: CommandCenterAgent[] = [];
  try {
    const paths = resolveV3DataPaths(defaultWorkspaceV3DataDir(workspace));
    const collected = collectAgents(paths);
    agents = collected.agents.map((agent) => ({
      id: agent.agent_id,
      role: agent.role,
      state: agent.state,
      task_id: agent.task_id ?? null,
      parent_agent_id: agent.parent_agent_id ?? null,
    }));
  } catch {
    agents = [];
  }
  const created = events.filter((event) => event.type === "task.created").length;
  const completed = events.filter((event) => event.type === "task.completed").length;
  const first = events.find((event) => event.type === "task.created");
  const last = [...events].reverse().find((event) => event.type === "task.completed");
  const elapsed =
    first && last ? last.monotonic_time_ms - first.monotonic_time_ms : null;
  const eta = estimateEta({ completed, total: created, elapsed_ms: elapsed });
  const attention = events
    .map((event) => ({ kind: classifyAttention(event), summary: event.summary, type: event.type }))
    .filter((item) => item.kind !== "informative")
    .slice(-5);
  const providers = probeProviderReadiness();
  return {
    workspace,
    branch: git.branch,
    git_status: git.lines,
    git_error: git.error,
    runtime_socket: existsSync(defaultRuntimeSockPath(workspace)),
    session_state: session.latest_mso_session?.state ?? null,
    session_message: session.message_pt,
    agents,
    handles_enabled: resolveAgentHandlesPreference({ workspace }).enabled,
    events,
    tokens_mso: formatMetric(tokens.tok_mso),
    tokens_workers: formatMetric(tokens.tok_workers),
    providers: providers.summary,
    pending_approvals: null,
    eta_label: created > 0 ? eta.label : ETA_UNAVAILABLE,
    attention,
  };
}
