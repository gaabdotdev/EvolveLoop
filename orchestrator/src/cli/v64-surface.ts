import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { ExecutionEventLog } from "../v3/command-center/execution-events.js";
import { applyScopeIntervention } from "../v3/closed-loop/intervention.js";
import { loadRepairHistory } from "../v3/closed-loop/history.js";
import {
  composeTeam,
  defaultVendoredRoot,
  loadCatalog,
  loadRunbooks,
  loadSpecialistL2,
  searchCatalog,
} from "../v3/specialists/index.js";
import { defaultStateDbPath, StateDb } from "../v3/state-db/store.js";

export async function handleV64Surface(
  args: Record<string, string>,
  opts: { printJson: (value: unknown) => void; cwd?: string },
): Promise<{ handled: boolean; exitCode?: number }> {
  if (args.group !== "specialists" && args.group !== "teams" && args.group !== "run") {
    return { handled: false };
  }
  const workspace = resolve(args.workspace ?? args.cwd ?? opts.cwd ?? process.cwd());
  const vendored = args.source ? resolve(args.source) : defaultVendoredRoot();
  const custom = join(workspace, ".evolveloop", "specialists");
  const catalog = existsSync(vendored) || existsSync(custom)
    ? loadCatalog({ vendored_root: vendored, custom_root: existsSync(custom) ? custom : undefined })
    : [];

  if (args.group === "specialists") {
    if (args.command === "list" || args.command === "help") {
      const rows = catalog.filter((row) => !args.division || row.division === args.division);
      opts.printJson({
        count: rows.length,
        profiles: rows.map((row) => ({
          id: row.id,
          name: row.name,
          division: row.division,
          status: row.status,
          origin: row.origin,
        })),
      });
      return { handled: true, exitCode: 0 };
    }
    if (args.command === "search") {
      const query = args.id ?? args.text ?? args.query ?? "";
      const hits = searchCatalog(catalog, query, args.division);
      opts.printJson({
        query,
        count: hits.length,
        profiles: hits.slice(0, 20).map((row) => ({
          id: row.id,
          name: row.name,
          division: row.division,
          description: row.description,
        })),
      });
      return { handled: true, exitCode: 0 };
    }
    if (args.command === "inspect") {
      const row = catalog.find((item) => item.id === args.id);
      if (!row) {
        opts.printJson({ error: "PROFILE_NOT_FOUND", id: args.id ?? null });
        return { handled: true, exitCode: 1 };
      }
      const full = loadSpecialistL2(row);
      opts.printJson({
        id: full.id,
        name: full.name,
        division: full.division,
        description: full.description,
        tags: full.tags,
        competencies: full.competencies,
        responsibilities: full.responsibilities,
        deliverables: full.deliverables,
        warnings: full.warnings,
        content_hash: full.content_hash,
        grants_tools: false,
        body_chars: full.body.length,
      });
      return { handled: true, exitCode: 0 };
    }
  }

  if (args.group === "teams") {
    const presets = existsSync(vendored) ? loadRunbooks(vendored, catalog) : [];
    if (args.command === "list" || args.command === "help") {
      opts.printJson({
        presets: presets.map((preset) => ({
          slug: preset.slug,
          title: preset.title,
          missing_slugs: preset.missing_slugs,
        })),
      });
      return { handled: true, exitCode: 0 };
    }
    if (args.command === "inspect" || args.command === "compose") {
      const preset = presets.find((item) => item.slug === args.id);
      const objective = args.text ?? args.objective ?? preset?.title ?? "";
      const plan = composeTeam({
        objective,
        catalog,
        preset: args.command === "inspect" ? preset : preset,
      });
      opts.printJson({ objective, plan });
      return { handled: true, exitCode: 0 };
    }
  }

  if (args.group === "run") {
    const db = new StateDb(defaultStateDbPath(workspace));
    try {
      const session = db.getLatestMsoSessionForWorkspace(workspace);
      if (args.command === "inspect" || args.command === "help") {
        opts.printJson({ session: session ?? null });
        return { handled: true, exitCode: session ? 0 : 1 };
      }
      if (!session) {
        opts.printJson({ error: "NO_SESSION" });
        return { handled: true, exitCode: 1 };
      }
      if (args.command === "events") {
        const path = join(workspace, ".evolveloop", "execution-events.jsonl");
        const log = existsSync(path) ? new ExecutionEventLog(path) : null;
        const events = (log?.recent() ?? []).filter((event) => event.session_id === session.session_id);
        opts.printJson({ session_id: session.session_id, events });
        return { handled: true, exitCode: 0 };
      }
      if (args.command === "repair-history") {
        opts.printJson({
          session_id: session.session_id,
          history: loadRepairHistory(workspace, session.session_id),
        });
        return { handled: true, exitCode: 0 };
      }
      if (args.command === "artifacts") {
        const dir = join(workspace, ".evolveloop", "harness-prompts");
        const prompts = existsSync(dir) ? readdirSync(dir).filter((name) => name.startsWith(session.session_id)) : [];
        opts.printJson({
          session_id: session.session_id,
          prompts,
          repair_history: loadRepairHistory(workspace, session.session_id).map((row) => row.prompt_path),
        });
        return { handled: true, exitCode: 0 };
      }
      if (args.command === "intervene") {
        const text = args.text ?? args.id;
        const kind = (args.kind ?? "add_constraint") as "add_constraint" | "add_requirement" | "restrict_scope";
        if (!text || !session.goal_contract_id) {
          opts.printJson({ error: "TEXT_AND_CONTRACT_REQUIRED" });
          return { handled: true, exitCode: 1 };
        }
        const next = applyScopeIntervention(db, workspace, {
          contract_id: session.goal_contract_id,
          kind,
          text,
          actor: "cli",
        });
        opts.printJson({
          goal_contract_id: next.goal_contract_id,
          version: next.version,
          supersedes_version: next.supersedes_version ?? null,
          constraints: next.constraints,
        });
        return { handled: true, exitCode: 0 };
      }
    } finally {
      db.close();
    }
  }

  opts.printJson({
    error: "UNKNOWN_COMMAND",
    group: args.group,
    command: args.command,
  });
  return { handled: true, exitCode: 1 };
}
