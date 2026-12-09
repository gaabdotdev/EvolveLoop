/**
 * EvolveLoop V6.1 — CLI command surfaces for universal backend & model configuration:
 *   evolve provider list
 *   evolve provider select [cursor|antigravity|openrouter] [--model ...] [--api-key ...] [--mode ...]
 *   evolve provider health [id]
 *   evolve model [show|list|set <model-id>]
 */

import {
  createDefaultBackendRegistry,
  resolveActiveOrchestratorBackend,
  type OrchestratorBackendRegistry,
} from "../v3/backends/index.js";
import {
  loadUserConfig,
  sanitizeConfigForDisplay,
  updateUserConfigModel,
  type LoadUserConfigOptions,
} from "../v3/evolve-shell/user-config.js";
import {
  configureBackendNonInteractive,
  runBackendSelectionWizard,
  type BackendWizardPromptIO,
} from "./backend-wizard.js";

export interface BackendSurfaceOptions {
  printJson?: (obj: unknown) => void;
  writeLine?: (line: string) => void;
  writeErr?: (line: string) => void;
  argv?: string[];
  registry?: OrchestratorBackendRegistry;
  configOptions?: LoadUserConfigOptions;
  io?: BackendWizardPromptIO;
}

function positionalsAfter(argv: string[], group: string): string[] {
  const idx = argv.findIndex((a) => a === group);
  if (idx < 0) return [];
  const out: string[] = [];
  for (let i = idx + 1; i < argv.length; i++) {
    const t = argv[i]!;
    if (t.startsWith("--")) {
      if (argv[i + 1] && !argv[i + 1]!.startsWith("--")) i++;
      continue;
    }
    out.push(t);
  }
  return out;
}

export async function handleProviderSurface(
  args: Record<string, string>,
  opts: BackendSurfaceOptions = {},
): Promise<{ handled: boolean; exitCode?: number }> {
  if (args.group !== "provider" && args.group !== "providers") {
    return { handled: false };
  }

  const printJson =
    opts.printJson ?? ((obj: unknown) => console.log(JSON.stringify(obj, null, 2)));
  const writeLine = opts.writeLine ?? ((line: string) => console.log(line));
  const writeErr = opts.writeErr ?? ((line: string) => console.error(line));
  const positionals = positionalsAfter(opts.argv ?? process.argv, args.group);
  const cmd = (positionals[0] ?? args.command ?? "list").toLowerCase();
  const isJson = args.format === "json";

  const registry =
    opts.registry ??
    createDefaultBackendRegistry({
      env: opts.configOptions?.env,
      secretsPath: opts.configOptions?.secretsPath,
      home: opts.configOptions?.home,
    });

  if (cmd === "help") {
    writeLine(
      [
        "evolve provider — Universal Orchestration Backend management (V6.1)",
        "",
        "  evolve provider list",
        "  evolve provider select [cursor|antigravity|openrouter] [--model <id>] [--api-key <key>] [--mode <mode>]",
        "  evolve provider health [id]",
        "",
        "Flags: --format json · --skip-verify",
      ].join("\n"),
    );
    return { handled: true, exitCode: 0 };
  }

  if (cmd === "list") {
    const loaded = loadUserConfig(opts.configOptions);
    const activeId = loaded.effective?.active_backend ?? null;
    const entries = await registry.healthCheckAll();

    if (isJson) {
      printJson({
        kind: "OrchestratorBackendList",
        active_backend: activeId,
        config_source: loaded.source,
        config_path: loaded.path,
        env_overrides: loaded.env_overrides,
        backends: entries.map((e) => ({
          id: e.id,
          display_name: e.display_name,
          execution_kind: e.execution_kind,
          active: e.id === activeId,
          available: e.health?.ok ?? false,
          health_code: e.health?.code ?? "UNKNOWN",
          health_message: e.health?.message ?? "",
          remediation: e.health?.remediation,
          capabilities: e.capabilities,
        })),
      });
      return { handled: true, exitCode: 0 };
    }

    writeLine("Orchestration Backends:");
    for (const e of entries) {
      const activeMark = e.id === activeId ? "* " : "  ";
      const status = e.health?.ok ? "READY" : `UNAVAILABLE (${e.health?.code ?? "ERR"})`;
      writeLine(
        `${activeMark}${e.id} (${e.display_name}) [${e.execution_kind}] — ${status}`,
      );
      if (e.health?.message) {
        writeLine(`    ${e.health.message}`);
      }
      if (!e.health?.ok && e.health?.remediation) {
        writeLine(`    Fix: ${e.health.remediation}`);
      }
    }
    writeLine("");
    writeLine(`Config: ${loaded.path} (source: ${loaded.source})`);
    return { handled: true, exitCode: 0 };
  }

  if (cmd === "health") {
    const targetId = positionals[1] ?? args.id;
    if (targetId) {
      const h = await registry.healthCheck(targetId);
      if (isJson) printJson(h);
      else {
        writeLine(`${h.backend_id} [${h.execution_kind}]: ${h.ok ? "OK" : "FAIL"} (${h.code})`);
        writeLine(`  ${h.message}`);
        if (h.remediation) writeLine(`  Fix: ${h.remediation}`);
      }
      return { handled: true, exitCode: h.ok ? 0 : 1 };
    }

    const active = await resolveActiveOrchestratorBackend({
      registry,
      configOptions: opts.configOptions,
    });
    if (isJson) {
      printJson(
        active.ok
          ? {
              ok: true,
              active_backend: active.backend.id,
              config: sanitizeConfigForDisplay(active.config, opts.configOptions),
              health: active.health,
            }
          : active,
      );
      return { handled: true, exitCode: active.ok ? 0 : 1 };
    }

    if (active.ok) {
      writeLine(
        `Active backend: ${active.backend.display_name} (${active.backend.id}) — OK (${active.health.code})`,
      );
      writeLine(`  ${active.health.message}`);
      return { handled: true, exitCode: 0 };
    }
    writeErr(`Active backend health FAILED (${active.code}): ${active.message}`);
    writeErr(`Fix: ${active.remediation}`);
    return { handled: true, exitCode: 1 };
  }

  if (cmd === "select") {
    const targetId = positionals[1] ?? args.backend ?? args.id;
    let result;
    if (targetId) {
      result = await configureBackendNonInteractive({
        backend_id: targetId,
        model: args.model,
        api_key: args["api-key"] ?? args.key,
        mode: args.mode,
        sandbox: args.sandbox === "true" ? true : args.sandbox === "false" ? false : undefined,
        skip_verify: args["skip-verify"] === "true",
        registry,
        configOptions: opts.configOptions,
      });
    } else {
      result = await runBackendSelectionWizard({
        registry,
        configOptions: opts.configOptions,
        io: opts.io,
      });
    }

    if (isJson) {
      printJson({
        ok: result.ok,
        configured: result.configured,
        backend_id: result.backend_id,
        config_path: result.config_path,
        config: result.config
          ? sanitizeConfigForDisplay(result.config, opts.configOptions)
          : null,
        health: result.health,
        message: result.message,
        remediation: result.remediation,
      });
    } else if (result.ok) {
      writeLine(result.message);
    } else {
      writeErr(result.message);
      if (result.remediation) writeErr(`Fix: ${result.remediation}`);
    }
    return { handled: true, exitCode: result.ok ? 0 : 1 };
  }

  writeErr(`Unknown provider command: '${cmd}'. Try: evolve provider help`);
  return { handled: true, exitCode: 1 };
}

export async function handleModelSurface(
  args: Record<string, string>,
  opts: BackendSurfaceOptions = {},
): Promise<{ handled: boolean; exitCode?: number }> {
  if (args.group !== "model") return { handled: false };

  const printJson =
    opts.printJson ?? ((obj: unknown) => console.log(JSON.stringify(obj, null, 2)));
  const writeLine = opts.writeLine ?? ((line: string) => console.log(line));
  const writeErr = opts.writeErr ?? ((line: string) => console.error(line));
  const positionals = positionalsAfter(opts.argv ?? process.argv, "model");
  const cmd = (positionals[0] ?? (args.command !== "help" ? args.command : "") ?? "show").toLowerCase();
  const isJson = args.format === "json";

  const registry =
    opts.registry ??
    createDefaultBackendRegistry({
      env: opts.configOptions?.env,
      secretsPath: opts.configOptions?.secretsPath,
      home: opts.configOptions?.home,
    });

  if (cmd === "help") {
    writeLine(
      [
        "evolve model — Inspect or change the active backend model (V6.1)",
        "",
        "  evolve model                 # show active backend + model",
        "  evolve model show            # show active backend + model",
        "  evolve model list            # discover models supported by active backend",
        "  evolve model set <model-id>  # update selected model in ~/.evolveloop/config.json",
        "",
        "Flags: --format json · --skip-verify",
      ].join("\n"),
    );
    return { handled: true, exitCode: 0 };
  }

  const loaded = loadUserConfig(opts.configOptions);

  if (cmd === "show" || cmd === "") {
    const view = sanitizeConfigForDisplay(loaded.effective, opts.configOptions);
    if (isJson) {
      printJson({
        kind: "ActiveModelView",
        source: loaded.source,
        env_overrides: loaded.env_overrides,
        ...view,
      });
    } else if (!loaded.effective) {
      writeLine("No orchestration backend configured yet.");
      writeLine("Run `evolve provider select` to configure Cursor, Antigravity, or OpenRouter.");
    } else {
      writeLine(`Backend: ${loaded.effective.active_backend} (${loaded.effective.execution_kind})`);
      writeLine(`Model:   ${loaded.effective.model ?? "(backend default)"}`);
      writeLine(`Source:  ${loaded.source} (${loaded.path})`);
    }
    return { handled: true, exitCode: 0 };
  }

  const active = await resolveActiveOrchestratorBackend({
    registry,
    configOptions: opts.configOptions,
    requireAvailable: false,
  });
  if (!active.ok) {
    if (isJson) printJson(active);
    else {
      writeErr(`${active.code}: ${active.message}`);
      writeErr(`Fix: ${active.remediation}`);
    }
    return { handled: true, exitCode: 1 };
  }

  if (cmd === "list") {
    const disc = await active.backend.discoverModels();
    if (isJson) {
      printJson({
        kind: "BackendModelsDiscovery",
        backend_id: active.backend.id,
        active_model: active.config.model ?? null,
        ...disc,
      });
    } else {
      writeLine(`Models for ${active.backend.display_name} (${active.backend.id}):`);
      if (disc.models.length === 0) {
        writeLine(`  (none discovered) ${disc.message ?? ""}`);
        if (disc.remediation) writeLine(`  Fix: ${disc.remediation}`);
      } else {
        for (const m of disc.models) {
          const mark = m.id === active.config.model ? "* " : "  ";
          writeLine(`${mark}${m.id}${m.display_name ? ` — ${m.display_name}` : ""}`);
        }
      }
    }
    return { handled: true, exitCode: disc.ok ? 0 : 1 };
  }

  if (cmd === "set") {
    const modelId = positionals[1] ?? args.id ?? args.model;
    if (!modelId) {
      writeErr("Usage: evolve model set <model-id>");
      return { handled: true, exitCode: 1 };
    }
    const caps = active.backend.getCapabilities();
    if (caps.model_selection.support === "unsupported") {
      const msg = `Backend '${active.backend.display_name}' does not support model selection (${caps.model_selection.notes})`;
      if (isJson) printJson({ ok: false, code: "MODEL_SELECTION_UNSUPPORTED", message: msg });
      else writeErr(msg);
      return { handled: true, exitCode: 1 };
    }
    if (args["skip-verify"] !== "true") {
      const check = await active.backend.validateModel(modelId);
      if (!check.valid) {
        if (isJson) {
          printJson({
            ok: false,
            code: "INVALID_MODEL",
            message: check.reason,
            supported_models: check.supported_models,
          });
        } else {
          writeErr(`Invalid model '${modelId}': ${check.reason}`);
        }
        return { handled: true, exitCode: 1 };
      }
    }
    const updated = updateUserConfigModel(modelId, opts.configOptions);
    if (isJson) {
      printJson({
        ok: true,
        config_path: updated.path,
        config: sanitizeConfigForDisplay(updated.config, opts.configOptions),
      });
    } else {
      writeLine(
        `Model updated to '${updated.config.model}' for backend '${updated.config.active_backend}' (${updated.path})`,
      );
    }
    return { handled: true, exitCode: 0 };
  }

  writeErr(`Unknown model command: '${cmd}'. Try: evolve model help`);
  return { handled: true, exitCode: 1 };
}
