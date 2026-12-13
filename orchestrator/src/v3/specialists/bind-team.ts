/**
 * Turns a TeamPlan into scheduler tasks. Profiles do not grant tools.
 * The parallel scheduler is the existing one. This does not start a second planner.
 */

import { resolveV3DataPaths } from "../paths.js";
import { scheduleReadyTasks, type ParallelScheduleResult } from "../parallel/scheduler.js";
import { TaskGraphStore } from "../task-graph/store.js";
import type { TeamPlan } from "./compose.js";

export function scheduleSpecialistTeam(opts: {
  dataDir: string;
  workId: string;
  goalContractId: string;
  goalContractVersion: number;
  plan: TeamPlan;
}): ParallelScheduleResult {
  const paths = resolveV3DataPaths(opts.dataDir);
  const store = new TaskGraphStore(paths.taskGraphsDir);
  try {
    store.create(opts.workId, opts.goalContractId, opts.goalContractVersion);
  } catch (err) {
    const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
    if (code !== "ALREADY_EXISTS") throw err;
  }
  const planId = `${opts.workId}-plan`;
  const existing = store.load(opts.workId);
  if (!existing.tasks.some((task) => task.task_id === planId)) {
    store.addTask(opts.workId, {
      task_id: planId,
      goal_contract_id: opts.goalContractId,
      goal_contract_version: opts.goalContractVersion,
      title: "specialist plan",
      task_kind: "plan",
      depends_on: [],
    });
    store.approvePlan(opts.workId, planId, 1);
  }
  for (const member of opts.plan.members) {
    const taskId = `${opts.workId}-${member.profile_id}`.replace(/[^A-Za-z0-9._-]+/g, "-");
    const snap = store.load(opts.workId);
    if (snap.tasks.some((task) => task.task_id === taskId)) continue;
    store.addTask(opts.workId, {
      task_id: taskId,
      goal_contract_id: opts.goalContractId,
      goal_contract_version: opts.goalContractVersion,
      title: member.profile_name,
      task_kind: member.role === "review" ? "verify" : member.role === "research" ? "research" : "implement",
      owner_agent_id: member.profile_id,
      depends_on: [],
    });
  }
  return scheduleReadyTasks(paths, opts.workId, { max_in_progress: Math.max(1, opts.plan.members.length) });
}

/** One specialist, one prompt. The profile text does not grant tools. */
export function specialistWorkerPrompt(input: {
  profileName: string;
  profileId: string;
  body: string;
  objective: string;
  criteria: string[];
  constraints: string[];
}): string {
  const body = input.body.length > 1200 ? `${input.body.slice(0, 1200)}\n…` : input.body;
  return [
    `You are ${input.profileName} (${input.profileId}).`,
    "A specialist profile does not grant tools or permissions. Use only the tools the Core offers.",
    "Stay inside this workspace. Do not edit test files to make a failure pass.",
    `Objective: ${input.objective}`,
    "Criteria:",
    ...input.criteria.slice(0, 8).map((item) => `- ${item}`),
    "Constraints:",
    ...input.constraints.slice(0, 8).map((item) => `- ${item}`),
    "Profile excerpt:",
    body || "(no L2 body)",
  ].join("\n");
}
