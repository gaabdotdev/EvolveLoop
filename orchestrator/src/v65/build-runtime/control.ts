/**
 * Build Control — facade over journey-pause + lifecycle (V6.4). No second control plane.
 */

import {
  cancelJourneyTask,
  getJourneyPause,
  pauseJourneyTask,
  resumeJourneyTask,
  type JourneyPauseState,
} from "../../cli/tui/journey-pause.js";
import { appendV65Event } from "../events.js";
import { getOrCreateSession, setExecutionState } from "../mode-controller.js";
import { resolveAutonomyPolicy } from "../autonomy/profiles.js";
import { writeCheckpoint } from "../session/continuity.js";

export type BuildControlAction = "pause" | "resume" | "stop" | "inspect";

export interface BuildControlResult {
  action: BuildControlAction;
  ok: boolean;
  message: string;
  journey?: JourneyPauseState;
  execution_state: string;
  limitations: string[];
}

export function inspectBuild(workspace: string): BuildControlResult {
  const session = getOrCreateSession(workspace);
  const pause = getJourneyPause(workspace);
  return {
    action: "inspect",
    ok: true,
    message: `mode=${session.interaction_mode} exec=${session.execution_state} brief=v${session.active_brief_version ?? "—"}`,
    journey: pause,
    execution_state: session.execution_state,
    limitations: [],
  };
}

export function pauseBuild(workspace: string): BuildControlResult {
  const session = getOrCreateSession(workspace);
  setExecutionState(workspace, "PAUSING", { execution_id: session.active_execution_id });
  writeCheckpoint(workspace);

  const journey = pauseJourneyTask(workspace, "cli");
  setExecutionState(workspace, "PAUSED", { execution_id: session.active_execution_id });
  appendV65Event(
    workspace,
    "BUILD_PAUSED",
    {
      os_pause_applied: journey.os_pause_applied,
      run_control_ok: journey.run_control?.ok,
    },
    { session_id: session.session_id, execution_id: session.active_execution_id },
  );

  return {
    action: "pause",
    ok: Boolean(journey.paused),
    message: journey.run_control?.message_pt ?? "Journey pause gravada",
    journey,
    execution_state: "PAUSED",
    limitations: journey.run_control?.limitations ?? [],
  };
}

export function resumeBuild(workspace: string): BuildControlResult {
  const session = getOrCreateSession(workspace);
  setExecutionState(workspace, "RESUMING", { execution_id: session.active_execution_id });

  const journey = resumeJourneyTask(workspace, "cli");
  const next =
    journey.run_control?.ok || journey.run_control?.no_live_targets !== false
      ? "RUNNING"
      : "BLOCKED";
  setExecutionState(workspace, next as "RUNNING" | "BLOCKED", {
    execution_id: session.active_execution_id,
  });
  appendV65Event(
    workspace,
    "BUILD_RESUMED",
    { next, run_control_ok: journey.run_control?.ok },
    { session_id: session.session_id, execution_id: session.active_execution_id },
  );

  return {
    action: "resume",
    ok: !journey.paused,
    message: journey.run_control?.message_pt ?? "Journey retomada",
    journey,
    execution_state: next,
    limitations: journey.run_control?.limitations ?? [],
  };
}

export function stopBuild(workspace: string): BuildControlResult {
  const session = getOrCreateSession(workspace);
  const policy = resolveAutonomyPolicy(session.autonomy_profile);
  setExecutionState(workspace, "STOPPING", { execution_id: session.active_execution_id });
  writeCheckpoint(workspace);

  const runControl = cancelJourneyTask(workspace, "cli");
  setExecutionState(workspace, "STOPPED", { execution_id: session.active_execution_id });
  appendV65Event(
    workspace,
    "BUILD_STOPPED",
    {
      autonomy: policy.profile,
      reason: "operator_stop",
      run_control_ok: runControl.ok,
    },
    { session_id: session.session_id, execution_id: session.active_execution_id },
  );

  return {
    action: "stop",
    ok: runControl.ok || runControl.no_live_targets,
    message: runControl.message_pt,
    execution_state: "STOPPED",
    limitations: runControl.limitations,
  };
}
