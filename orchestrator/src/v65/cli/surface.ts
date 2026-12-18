/**
 * V6.5 CLI surface — chat/build/interaction/status/evidence/autonomy.
 * Experience mode (simple|advanced) remains in mode-surface.ts.
 */

import { resolve } from "node:path";
import {
  assertProfileChangeAllowed,
  resolveAutonomyPolicy,
} from "../autonomy/profiles.js";
import { startBuild } from "../build-runtime/runtime.js";
import { createAuthorizedBuildExecutor } from "../build-runtime/authorized-bridge.js";
import {
  inspectBuild,
  pauseBuild,
  resumeBuild,
  stopBuild,
} from "../build-runtime/control.js";
import { loadBriefHead, updateBrief, getOrCreateBrief } from "../build-brief/store.js";
import { validateBuildBrief } from "../build-brief/validate.js";
import { processChatTurn, processChatTurnLive } from "../chat/runtime.js";
import {
  evidenceForExecution,
  loadEvidenceIndex,
} from "../evidence/center.js";
import {
  getOrCreateSession,
  loadSession,
  requestModeTransition,
  setAutonomyProfile,
} from "../mode-controller.js";
import { loadProjectContext, queryFacts } from "../project-context/engine.js";
import {
  assessSessionRestore,
  loadChatHistory,
  writeCheckpoint,
} from "../session/continuity.js";
import { assessTaskComplexity, loadBudgets } from "../routing/complexity.js";
import { provenanced } from "../build-brief/schema.js";
import type { AutonomyProfile, InteractionMode } from "../types.js";

function print(obj: unknown, asJson: boolean): void {
  if (asJson) console.log(JSON.stringify(obj, null, 2));
  else if (typeof obj === "string") console.log(obj);
  else console.log(JSON.stringify(obj, null, 2));
}

function parseInteraction(raw: string | undefined): InteractionMode | null {
  if (!raw) return null;
  const s = raw.trim().toUpperCase();
  if (s === "CHAT" || s === "BUILD") return s;
  return null;
}

function parseAutonomy(raw: string | undefined): AutonomyProfile | null {
  if (!raw) return null;
  const s = raw.trim().toUpperCase();
  if (s === "SUPERVISED" || s === "AUTONOMOUS" || s === "UNRESTRICTED") return s;
  return null;
}

/**
 * Handle V6.5 groups. Returns handled=false for other groups.
 */
export async function handleV65Surface(
  args: Record<string, string>,
  opts?: { printJson?: (obj: unknown) => void; argv?: string[] },
): Promise<{ handled: boolean; exitCode?: number }> {
  const group = args.group;
  const workspace = resolve(args.workspace ?? args.cwd ?? process.cwd());
  const asJson = args.format === "json";
  const out = opts?.printJson ?? ((o: unknown) => print(o, asJson));

  // evolve chat | evolve build (top-level aliases)
  if (group === "chat") {
    const text = args.text?.trim() || (args.command !== "help" ? args.command : "");
    if (!text || text === "help") {
      console.log(
        [
          "evolve chat — modo conversacional V6.5",
          "  evolve chat --text \"…\"",
          "  evolve interaction chat",
        ].join("\n"),
      );
      return { handled: true, exitCode: 0 };
    }
    getOrCreateSession(workspace);
    requestModeTransition(
      workspace,
      { target: "CHAT", reason: "evolve_chat", requested_by: "user" },
      { operatorConfirmed: true },
    );
    const live = args.live === "1" || args.live === "true";
    const turn = live
      ? await processChatTurnLive({
          workspace,
          userMessage: text,
          assistantMessage: args.reply,
        })
      : processChatTurn({
          workspace,
          userMessage: text,
          assistantMessage: args.reply,
        });
    out(turn);
    return { handled: true, exitCode: 0 };
  }

  if (group === "build") {
    const cmd = (args.command ?? "start").toLowerCase();
    if (cmd === "help") {
      console.log(
        [
          "evolve build — handoff / controlo V6.5",
          "  evolve build start [--force]",
          "  evolve build pause|resume|stop|inspect",
          "  evolve interaction build",
        ].join("\n"),
      );
      return { handled: true, exitCode: 0 };
    }
    if (cmd === "pause") {
      out(pauseBuild(workspace));
      return { handled: true, exitCode: 0 };
    }
    if (cmd === "resume") {
      out(resumeBuild(workspace));
      return { handled: true, exitCode: 0 };
    }
    if (cmd === "stop") {
      out(stopBuild(workspace));
      return { handled: true, exitCode: 0 };
    }
    if (cmd === "inspect") {
      out(inspectBuild(workspace));
      return { handled: true, exitCode: 0 };
    }
    // start / default — bridge into V6.4 authorized path
    // --live=1 runs the real backend; default dry_run prepares MSO without spawn.
    const live = args.live === "1" || args.live === "true";
    const r = await startBuild({
      workspace,
      ensure_mode: true,
      force: args.force === "1" || args.force === "true",
      requested_by: "user",
      reason: "evolve_build",
      execute: createAuthorizedBuildExecutor({
        dry_run: !live,
        write: (line) => {
          if (!asJson) console.error(line);
        },
      }),
    });
    out(r);
    return { handled: true, exitCode: r.ok ? 0 : 1 };
  }

  if (group === "interaction") {
    const cmd = (args.command ?? "show").toLowerCase();
    if (cmd === "help") {
      console.log(
        [
          "evolve interaction — Mode Controller CHAT|BUILD",
          "  evolve interaction show",
          "  evolve interaction chat|build [--force]",
          "Nota: evolve mode simple|advanced continua a ser Experience (V5-M07).",
        ].join("\n"),
      );
      return { handled: true, exitCode: 0 };
    }
    if (cmd === "show" || cmd === "status") {
      const session = getOrCreateSession(workspace);
      out({
        interaction_mode: session.interaction_mode,
        execution_state: session.execution_state,
        autonomy_profile: session.autonomy_profile,
        brief_version: session.active_brief_version,
        execution_id: session.active_execution_id,
      });
      return { handled: true, exitCode: 0 };
    }
    const target = parseInteraction(cmd);
    if (!target) {
      console.error("Uso: evolve interaction chat|build|show");
      return { handled: true, exitCode: 1 };
    }
    const result = requestModeTransition(
      workspace,
      {
        target,
        reason: "evolve_interaction",
        force: args.force === "1" || args.force === "true",
        requested_by: "user",
      },
      { operatorConfirmed: true },
    );
    out(result);
    return { handled: true, exitCode: result.ok ? 0 : 1 };
  }

  // Disambiguate: evolve mode chat|build → interaction; simple|advanced → not handled here
  if (group === "mode") {
    const cmd = (args.command ?? "").toLowerCase();
    if (cmd === "chat" || cmd === "build") {
      args.group = "interaction";
      return await handleV65Surface(args, opts);
    }
    return { handled: false };
  }

  if (group === "brief") {
    const cmd = (args.command ?? "show").toLowerCase();
    if (cmd === "show") {
      out(loadBriefHead(workspace) ?? { empty: true });
      return { handled: true, exitCode: 0 };
    }
    if (cmd === "validate") {
      const brief = loadBriefHead(workspace);
      out(brief ? validateBuildBrief(brief) : { ok: false, message: "sem brief" });
      return { handled: true, exitCode: 0 };
    }
    if (cmd === "init") {
      const brief = getOrCreateBrief(workspace, {
        name: args.name ?? "project",
        objective: args.objective ?? args.text ?? "",
      });
      if (args.objective || args.text) {
        updateBrief(workspace, {
          project: {
            name: args.name ?? brief.project.name,
            objective: args.objective ?? args.text ?? brief.project.objective,
          },
          functional_requirements: args.req
            ? [provenanced(args.req, "user_declared")]
            : undefined,
        });
      }
      out(loadBriefHead(workspace));
      return { handled: true, exitCode: 0 };
    }
    console.log("evolve brief show|validate|init [--name --objective]");
    return { handled: true, exitCode: 0 };
  }

  if (group === "context") {
    const cmd = (args.command ?? "show").toLowerCase();
    if (cmd === "show") {
      out(loadProjectContext(workspace));
      return { handled: true, exitCode: 0 };
    }
    if (cmd === "facts") {
      out(queryFacts(workspace, { excludeClaims: args.claims !== "1" }));
      return { handled: true, exitCode: 0 };
    }
    return { handled: true, exitCode: 0 };
  }

  if (group === "autonomy") {
    const cmd = (args.command ?? "show").toLowerCase();
    const session = getOrCreateSession(workspace);
    if (cmd === "show") {
      out({
        profile: session.autonomy_profile,
        policy: resolveAutonomyPolicy(session.autonomy_profile),
      });
      return { handled: true, exitCode: 0 };
    }
    const profile = parseAutonomy(cmd) ?? parseAutonomy(args.profile);
    if (!profile) {
      console.error("Uso: evolve autonomy show|SUPERVISED|AUTONOMOUS|UNRESTRICTED");
      return { handled: true, exitCode: 1 };
    }
    try {
      assertProfileChangeAllowed("user");
      out(setAutonomyProfile(workspace, profile, "user"));
      return { handled: true, exitCode: 0 };
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      return { handled: true, exitCode: 1 };
    }
  }

  if (group === "evidence") {
    const cmd = (args.command ?? "show").toLowerCase();
    if (cmd === "show" || cmd === "list") {
      out(loadEvidenceIndex(workspace));
      return { handled: true, exitCode: 0 };
    }
    if (cmd === "execution" && args.id) {
      out(evidenceForExecution(workspace, args.id));
      return { handled: true, exitCode: 0 };
    }
    console.log("evolve evidence show|execution --id <execution_id>");
    return { handled: true, exitCode: 0 };
  }

  if (group === "v65" || (group === "status" && args.command === "v65")) {
    const session = loadSession(workspace);
    const restore = assessSessionRestore(workspace);
    out({
      session,
      restore,
      chat_messages: loadChatHistory(workspace, 5).length,
      budgets: loadBudgets(workspace),
      complexity_sample: assessTaskComplexity({
        objective: loadBriefHead(workspace)?.project.objective ?? "",
      }),
    });
    return { handled: true, exitCode: 0 };
  }

  if (group === "resume" && args.command === "v65") {
    const assessment = assessSessionRestore(workspace);
    if (!assessment.ok || !assessment.safe_to_resume) {
      out(assessment);
      return { handled: true, exitCode: 1 };
    }
    out(resumeBuild(workspace));
    return { handled: true, exitCode: 0 };
  }

  if (group === "inspect" && args.command === "v65") {
    out(inspectBuild(workspace));
    return { handled: true, exitCode: 0 };
  }

  if (group === "checkpoint") {
    out(writeCheckpoint(workspace));
    return { handled: true, exitCode: 0 };
  }

  return { handled: false };
}

export const V65_USAGE_GROUPS = [
  "chat",
  "build",
  "interaction",
  "brief",
  "context",
  "autonomy",
  "evidence",
  "checkpoint",
] as const;
