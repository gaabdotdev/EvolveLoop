/**
 * EvolveLoop V6.1 — Interactive & non-interactive Universal Backend Setup Wizard.
 *
 * Presents the canonical selection menu when no backend is configured:
 *   [1] Cursor
 *   [2] Antigravity
 *   [3] OpenRouter
 *
 * Strictly persists secrets only to ~/.config/evolveloop/secrets.env (0600)
 * and stores only non-secret config + credential_ref in ~/.evolveloop/config.json (0600).
 */

import * as readline from "node:readline";
import {
  createDefaultBackendRegistry,
  type BackendHealthResult,
  type BackendModelInfo,
  type OrchestratorBackendRegistry,
} from "../v3/backends/index.js";
import {
  defaultCredentialEnvVarForBackend,
  saveUserConfig,
  writeSecretVarSecure,
  type LoadUserConfigOptions,
  type OrchestratorBackendId,
  type UserOrchestratorConfig,
} from "../v3/evolve-shell/user-config.js";
import { evolveloopSecretsPath } from "../v3/evolve-shell/provider-readiness.js";

export interface BackendWizardPromptIO {
  write: (line: string) => void;
  ask: (prompt: string) => Promise<string>;
  /** Ask for a secret (masked when TTY; never echoed into logs). */
  askSecret?: (prompt: string) => Promise<string>;
}

export interface BackendWizardOptions {
  registry?: OrchestratorBackendRegistry;
  configOptions?: LoadUserConfigOptions;
  io?: BackendWizardPromptIO;
  /** Pre-selected backend id (skips initial [1]/[2]/[3] prompt). */
  preselectedBackend?: OrchestratorBackendId;
}

export interface BackendWizardResult {
  ok: boolean;
  configured: boolean;
  backend_id?: OrchestratorBackendId;
  config?: UserOrchestratorConfig;
  config_path?: string;
  health?: BackendHealthResult;
  message: string;
  remediation?: string;
}

export interface NonInteractiveConfigureInput {
  backend_id: OrchestratorBackendId;
  model?: string;
  api_key?: string;
  mode?: string;
  sandbox?: boolean;
  /** Skip live probe check (only when explicitly requested by operator). */
  skip_verify?: boolean;
  registry?: OrchestratorBackendRegistry;
  configOptions?: LoadUserConfigOptions;
}

export const INITIAL_BACKEND_CHOICES: ReadonlyArray<{
  index: number;
  id: OrchestratorBackendId;
  label: string;
}> = [
  { index: 1, id: "cursor", label: "Cursor" },
  { index: 2, id: "antigravity", label: "Antigravity" },
  { index: 3, id: "openrouter", label: "OpenRouter" },
];

export function formatBackendSelectionBanner(): string[] {
  return [
    "EVOLVELOOP",
    "Universal Orchestration Engine",
    "",
    "Select your orchestration backend:",
    "",
    "[1] Cursor",
    "[2] Antigravity",
    "[3] OpenRouter",
    "",
  ];
}

export function parseBackendSelectionInput(
  raw: string,
): OrchestratorBackendId | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (s === "1" || s === "cursor") return "cursor";
  if (s === "2" || s === "antigravity" || s === "agy") return "antigravity";
  if (s === "3" || s === "openrouter") return "openrouter";
  return null;
}

function createStdioPromptIO(): { io: BackendWizardPromptIO; close: () => void } {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  const ask = (prompt: string) =>
    new Promise<string>((res) => rl.question(prompt, (ans) => res(ans)));
  return {
    io: {
      write: (line) => console.log(line),
      ask,
      askSecret: (prompt) => ask(prompt),
    },
    close: () => rl.close(),
  };
}

function pickModelFromList(
  raw: string,
  models: BackendModelInfo[],
): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return models[0]?.id;
  const num = Number(trimmed);
  if (Number.isInteger(num) && num >= 1 && num <= models.length) {
    return models[num - 1]!.id;
  }
  return trimmed;
}

/**
 * Configure and persist a backend non-interactively (used by `evolve provider select <id>`
 * and automated integration tests).
 */
export async function configureBackendNonInteractive(
  input: NonInteractiveConfigureInput,
): Promise<BackendWizardResult> {
  const backendId = input.backend_id.trim().toLowerCase();
  const env = input.configOptions?.env ?? process.env;
  const secretsPath =
    input.configOptions?.secretsPath ??
    evolveloopSecretsPath(input.configOptions?.home);

  let credential_ref: UserOrchestratorConfig["credential_ref"];

  // Persist API key securely before running health/discovery for api_runtime backends
  if (input.api_key?.trim()) {
    const envVar =
      defaultCredentialEnvVarForBackend(backendId) ??
      `${backendId.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_API_KEY`;
    const saved = writeSecretVarSecure(envVar, input.api_key.trim(), secretsPath);
    credential_ref = {
      kind: "secrets_env",
      env_var: saved.env_var,
      secrets_path: saved.path,
    };
  } else {
    const envVar = defaultCredentialEnvVarForBackend(backendId);
    if (envVar) {
      credential_ref = {
        kind: env[envVar] ? "env" : "secrets_env",
        env_var: envVar,
        ...(env[envVar] ? {} : { secrets_path: secretsPath }),
      };
    }
  }

  const registry =
    input.registry ??
    createDefaultBackendRegistry({
      env,
      secretsPath,
      home: input.configOptions?.home,
    });

  const backend = registry.get(backendId);
  if (!backend) {
    return {
      ok: false,
      configured: false,
      backend_id: backendId,
      message: `Backend '${backendId}' is not registered. Available: ${registry.listIds().join(", ")}`,
      remediation: `Choose one of: ${registry.listIds().join(", ")}.`,
    };
  }

  const health = await backend.healthCheck();
  if (!input.skip_verify && !health.ok) {
    return {
      ok: false,
      configured: false,
      backend_id: backendId,
      health,
      message: `Backend '${backend.display_name}' unavailable (${health.code}): ${health.message}`,
      remediation:
        health.remediation ??
        `Fix '${backend.display_name}' availability before selecting it.`,
    };
  }

  let selectedModel = input.model?.trim() || undefined;
  const caps = backend.getCapabilities();

  if (selectedModel) {
    if (caps.model_selection.support === "unsupported") {
      return {
        ok: false,
        configured: false,
        backend_id: backendId,
        health,
        message: `Backend '${backend.display_name}' does not support model selection (${caps.model_selection.notes})`,
        remediation: "Omit --model to use the backend default model.",
      };
    }
    if (!input.skip_verify) {
      const check = await backend.validateModel(selectedModel);
      if (!check.valid) {
        return {
          ok: false,
          configured: false,
          backend_id: backendId,
          health,
          message: `Invalid model '${selectedModel}' for ${backend.display_name}: ${check.reason}`,
          remediation: check.supported_models?.length
            ? `Try one of: ${check.supported_models.slice(0, 6).join(", ")}`
            : "Run `evolve model list` after authenticating to see available models.",
        };
      }
    }
  } else if (backend.execution_kind === "api_runtime" && !input.skip_verify) {
    const disc = await backend.discoverModels();
    if (disc.ok && disc.models.length > 0) {
      selectedModel = disc.models[0]!.id;
    } else {
      return {
        ok: false,
        configured: false,
        backend_id: backendId,
        health,
        message: `OpenRouter requires a model and model discovery returned none (${disc.message ?? "empty"})`,
        remediation: "Pass `--model <model-id>` explicitly.",
      };
    }
  }

  const backend_params: Record<string, string | number | boolean> = {};
  if (input.mode?.trim()) backend_params.mode = input.mode.trim();
  if (typeof input.sandbox === "boolean") backend_params.sandbox = input.sandbox;

  const saved = saveUserConfig(
    {
      active_backend: backend.id,
      execution_kind: backend.execution_kind,
      ...(selectedModel ? { model: selectedModel } : {}),
      ...(Object.keys(backend_params).length > 0 ? { backend_params } : {}),
      ...(credential_ref ? { credential_ref } : {}),
    },
    input.configOptions,
  );

  return {
    ok: true,
    configured: true,
    backend_id: backend.id,
    config: saved.config,
    config_path: saved.path,
    health,
    message: `Backend '${backend.display_name}' configured${selectedModel ? ` (model: ${selectedModel})` : ""} and saved to ${saved.path}`,
  };
}

/**
 * Interactive backend selection and configuration wizard.
 */
export async function runBackendSelectionWizard(
  opts: BackendWizardOptions = {},
): Promise<BackendWizardResult> {
  const ownedIo = opts.io ? null : createStdioPromptIO();
  const io = opts.io ?? ownedIo!.io;

  const env = opts.configOptions?.env ?? process.env;
  const secretsPath =
    opts.configOptions?.secretsPath ??
    evolveloopSecretsPath(opts.configOptions?.home);

  try {
    let backendId: OrchestratorBackendId | null = opts.preselectedBackend ?? null;

    if (!backendId) {
      for (const line of formatBackendSelectionBanner()) {
        io.write(line);
      }
      const rawChoice = await io.ask("Choose backend: ");
      backendId = parseBackendSelectionInput(rawChoice);
      if (!backendId) {
        return {
          ok: false,
          configured: false,
          message: `Invalid backend selection '${rawChoice.trim()}'. Expected 1 (Cursor), 2 (Antigravity), or 3 (OpenRouter).`,
          remediation: "Run `evolve provider select` and pick 1, 2, or 3.",
        };
      }
    }

    let apiKey: string | undefined;
    if (backendId === "openrouter") {
      io.write("");
      io.write("OpenRouter configuration:");
      const keyInput = await (io.askSecret ?? io.ask)(
        "Enter OpenRouter API key (stored with chmod 0600 in secrets.env; leave empty to use existing env/secret): ",
      );
      if (keyInput.trim()) {
        apiKey = keyInput.trim();
        writeSecretVarSecure("OPENROUTER_API_KEY", apiKey, secretsPath);
        io.write(`API key stored securely in ${secretsPath} (chmod 0600).`);
      }
    }

    const registry =
      opts.registry ??
      createDefaultBackendRegistry({
        env,
        secretsPath,
        home: opts.configOptions?.home,
      });

    const backend = registry.get(backendId);
    if (!backend) {
      return {
        ok: false,
        configured: false,
        backend_id: backendId,
        message: `Backend '${backendId}' is not registered.`,
      };
    }

    io.write(`Checking ${backend.display_name} availability...`);
    const health = await backend.healthCheck();
    if (!health.ok) {
      io.write(`Unavailable (${health.code}): ${health.message}`);
      if (health.remediation) io.write(`Next step: ${health.remediation}`);
      return {
        ok: false,
        configured: false,
        backend_id: backend.id,
        health,
        message: `Backend '${backend.display_name}' unavailable (${health.code}): ${health.message}`,
        remediation: health.remediation,
      };
    }
    io.write(`OK: ${health.message}`);

    const caps = backend.getCapabilities();
    let selectedModel: string | undefined;

    if (caps.model_selection.support !== "unsupported") {
      const discovery = await backend.discoverModels();
      if (discovery.models.length > 0) {
        const shown = discovery.models.slice(0, 12);
        io.write("");
        io.write(`Available models for ${backend.display_name} (${discovery.models.length} total):`);
        shown.forEach((m, i) => {
          io.write(
            `  [${i + 1}] ${m.id}${m.display_name ? ` — ${m.display_name}` : ""}${m.is_default ? " (default)" : ""}`,
          );
        });
        const pick = await io.ask(
          `Select model [1-${shown.length}] or enter model ID (Enter for ${shown[0]!.id}): `,
        );
        selectedModel = pickModelFromList(pick, shown);
      } else {
        if (discovery.message) io.write(`Model discovery note: ${discovery.message}`);
        const promptMsg =
          backend.execution_kind === "api_runtime"
            ? "Enter OpenRouter model ID (e.g. openai/gpt-4o-mini): "
            : "Enter model ID (or press Enter to use CLI default): ";
        const rawModel = await io.ask(promptMsg);
        selectedModel = rawModel.trim() || undefined;
      }
    } else {
      io.write(`Note: ${caps.model_selection.notes}`);
    }

    let mode: string | undefined;
    if (backendId === "antigravity") {
      const rawMode = await io.ask(
        "Execution mode [auto | accept-edits | plan] (Enter for auto): ",
      );
      const normalized = rawMode.trim().toLowerCase();
      if (normalized === "auto" || normalized === "accept-edits" || normalized === "plan") {
        mode = normalized;
      } else {
        mode = "auto";
      }
    }

    return await configureBackendNonInteractive({
      backend_id: backend.id,
      model: selectedModel,
      api_key: apiKey,
      mode,
      registry,
      configOptions: opts.configOptions,
    });
  } finally {
    ownedIo?.close();
  }
}
