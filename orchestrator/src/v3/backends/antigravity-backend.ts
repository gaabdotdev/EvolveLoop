/**
 * EvolveLoop V6.1 — Antigravity (agy) OrchestratorBackend (cli_harness).
 *
 * Strictly detects `agy` / `antigravity` on PATH — NEVER silently falls back to Cursor.
 * Discovers real models via `agy models`, inspects `--help` flags, enforces
 * EVOLVELOOP_HARNESS_CONSENT=true, and routes process execution through ExecutionRunner.
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  defaultExecutionRunner,
  type ExecutionRunner,
} from "../execution-runner/index.js";
import { harnessConsentGranted } from "../security/harness-consent.js";
import { registerOwnedProcessSession } from "../lifecycle/run-controls.js";
import { redactSecrets } from "../evolve-shell/first-run-setup.js";
import type {
  BackendCapabilities,
  BackendExecutionRequest,
  BackendExecutionResult,
  BackendHealthResult,
  BackendModelDiscoveryResult,
  BackendModelInfo,
  BackendModelValidationResult,
  OrchestratorBackend,
} from "./types.js";

export interface AntigravityCliResolution {
  available: boolean;
  bin?: string;
  version_hint?: string;
  error?: string;
}

export interface AntigravityCliFeatureFlags {
  supports_print: boolean;
  supports_output_format: boolean;
  supports_model: boolean;
  supports_mode: boolean;
  supports_add_dir: boolean;
  supports_sandbox: boolean;
  supports_print_timeout: boolean;
  supports_models_subcommand: boolean;
}

export interface AntigravityBackendOptions {
  runner?: ExecutionRunner;
  env?: NodeJS.ProcessEnv;
  /** Injectable CLI probe for offline tests. */
  probeCli?: () => AntigravityCliResolution;
  /** Injectable `--help` inspector for offline tests. */
  inspectHelp?: (cli: AntigravityCliResolution) => string;
  /** Injectable `agy models` runner for offline tests. */
  runModelsCmd?: (cli: AntigravityCliResolution) => {
    ok: boolean;
    stdout: string;
    stderr: string;
  };
  /** Injectable consent check. */
  hasConsent?: () => boolean;
}

export function defaultProbeAntigravityCli(): AntigravityCliResolution {
  // Strictly detect agy / antigravity — NEVER cursor-agent or agent.
  for (const candidate of ["agy", "antigravity"]) {
    const which = spawnSync("which", [candidate], { encoding: "utf-8", timeout: 3000 });
    if (which.status === 0 && which.stdout.trim()) {
      const bin = which.stdout.trim();
      const ver = spawnSync(bin, ["--version"], { encoding: "utf-8", timeout: 5000 });
      return {
        available: true,
        bin,
        version_hint: (ver.stdout || ver.stderr || "").trim().split("\n")[0]?.slice(0, 120),
      };
    }
  }
  return {
    available: false,
    error: "agy/antigravity executable not found on PATH",
  };
}

export function parseAntigravityHelpFlags(helpText: string): AntigravityCliFeatureFlags {
  const has = (re: RegExp) => re.test(helpText);
  return {
    supports_print: has(/(?:^|\s)-p\b|--print\b/m),
    supports_output_format: has(/--output-format\b/),
    supports_model: has(/--model\b/),
    supports_mode: has(/(?:^|\s)--mode\b/m),
    supports_add_dir: has(/--add-dir\b/),
    supports_sandbox: has(/--sandbox\b/),
    supports_print_timeout: has(/--print-timeout\b/),
    supports_models_subcommand: has(/^\s*models\s+/m),
  };
}

export function parseAntigravityModelsOutput(raw: string): BackendModelInfo[] {
  const models: BackendModelInfo[] = [];
  const seen = new Set<string>();
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^fetching\b|^available\b|^usage:/i.test(trimmed)) continue;
    // Real agy models format: "<model-id>\t<Display Name>" (or two+ spaces)
    const parts = trimmed.split(/\t+|\s{2,}/);
    const id = parts[0]?.trim();
    if (!id || !/^[a-zA-Z0-9._:/-]+$/.test(id)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    const display_name = parts[1]?.trim();
    models.push({
      id,
      ...(display_name ? { display_name } : {}),
    });
  }
  return models;
}

export function buildAntigravityInvokeArgv(opts: {
  cli: AntigravityCliResolution;
  flags: AntigravityCliFeatureFlags;
  workspacePath: string;
  promptFilePath: string;
  model?: string;
  mode?: BackendExecutionRequest["mode"];
  timeoutMs?: number;
  sandbox?: boolean;
}): string[] {
  if (!opts.cli.bin) {
    throw new Error("Antigravity CLI binary path missing");
  }
  const args: string[] = [opts.cli.bin];
  if (opts.flags.supports_print) {
    args.push("-p");
  }
  if (opts.flags.supports_output_format) {
    args.push("--output-format", "text");
  }
  if (opts.model && opts.flags.supports_model) {
    args.push("--model", opts.model);
  }
  if (opts.flags.supports_mode) {
    if (opts.mode === "plan") {
      args.push("--mode", "plan");
    } else if (opts.mode === "accept-edits") {
      args.push("--mode", "accept-edits");
    } else if (opts.mode === "auto" || opts.mode === "agent") {
      args.push("--mode", "auto");
    }
  }
  if (opts.flags.supports_add_dir) {
    args.push("--add-dir", opts.workspacePath);
  }
  if (opts.sandbox && opts.flags.supports_sandbox) {
    args.push("--sandbox");
  }
  if (opts.timeoutMs && opts.timeoutMs > 0 && opts.flags.supports_print_timeout) {
    const secs = Math.max(1, Math.ceil(opts.timeoutMs / 1000));
    args.push("--print-timeout", `${secs}s`);
  }
  args.push(
    `Read the prompt file at ${opts.promptFilePath} and complete the assigned task. Stay strictly inside ${opts.workspacePath}.`,
  );
  return args;
}

export class AntigravityOrchestratorBackend implements OrchestratorBackend {
  readonly id = "antigravity" as const;
  readonly display_name = "Antigravity (agy)";
  readonly execution_kind = "cli_harness" as const;

  private readonly runner: ExecutionRunner;
  private readonly env: NodeJS.ProcessEnv;
  private readonly probeCliFn: () => AntigravityCliResolution;
  private readonly inspectHelpFn: (cli: AntigravityCliResolution) => string;
  private readonly runModelsCmdFn: (cli: AntigravityCliResolution) => {
    ok: boolean;
    stdout: string;
    stderr: string;
  };
  private readonly hasConsentFn: () => boolean;
  private cachedFlags: AntigravityCliFeatureFlags | null = null;

  constructor(opts: AntigravityBackendOptions = {}) {
    this.runner = opts.runner ?? defaultExecutionRunner;
    this.env = opts.env ?? process.env;
    this.probeCliFn = opts.probeCli ?? defaultProbeAntigravityCli;
    this.inspectHelpFn =
      opts.inspectHelp ??
      ((cli) => {
        if (!cli.bin) return "";
        const r = spawnSync(cli.bin, ["--help"], { encoding: "utf-8", timeout: 5000 });
        return `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
      });
    this.runModelsCmdFn =
      opts.runModelsCmd ??
      ((cli) => {
        if (!cli.bin) return { ok: false, stdout: "", stderr: "cli missing" };
        const r = spawnSync(cli.bin, ["models"], { encoding: "utf-8", timeout: 10_000 });
        return {
          ok: r.status === 0,
          stdout: r.stdout ?? "",
          stderr: r.stderr ?? "",
        };
      });
    this.hasConsentFn = opts.hasConsent ?? (() => harnessConsentGranted(this.env));
  }

  inspectCliFlags(): { cli: AntigravityCliResolution; flags: AntigravityCliFeatureFlags } {
    const cli = this.probeCliFn();
    if (!cli.available || !cli.bin) {
      return {
        cli,
        flags: {
          supports_print: false,
          supports_output_format: false,
          supports_model: false,
          supports_mode: false,
          supports_add_dir: false,
          supports_sandbox: false,
          supports_print_timeout: false,
          supports_models_subcommand: false,
        },
      };
    }
    if (!this.cachedFlags) {
      this.cachedFlags = parseAntigravityHelpFlags(this.inspectHelpFn(cli));
    }
    return { cli, flags: this.cachedFlags };
  }

  getCapabilities(): BackendCapabilities {
    const { cli, flags } = this.inspectCliFlags();
    return {
      model_selection: {
        support: cli.available && flags.supports_model ? "supported" : "unsupported",
        notes:
          cli.available && flags.supports_model
            ? "Supported via `agy --model <id>` verified from CLI --help"
            : "agy CLI missing or does not advertise --model flag",
      },
      model_discovery: {
        support:
          cli.available && flags.supports_models_subcommand ? "supported" : "unsupported",
        notes: "Discovered live via `agy models`",
      },
      health_check: {
        support: "supported",
        notes: "Probes `agy`/`antigravity` executable strictly (never falls back to Cursor)",
      },
      streaming: {
        support: "unsupported",
        notes: "Core collects buffered stdout/stderr via ExecutionRunner (text output mode)",
      },
      tool_calling: {
        support: "partial",
        notes: "Tools execute inside Antigravity CLI harness; not Core-mediated per tool call",
      },
      workspace_access: {
        support: "supported",
        notes: "Workspace passed via cwd and `--add-dir` when advertised by CLI",
      },
      execution: {
        support: "supported",
        notes: "Headless print execution (`agy -p`) routed through ExecutionRunner",
      },
      cancellation: {
        support: "partial",
        notes: "SIGTERM/SIGKILL only for Core-owned spawned PIDs via ExecutionRunner",
      },
      usage_tracking: {
        support: "unsupported",
        notes: "Text print mode does not expose structured USD cost to Core",
      },
      token_accounting: {
        support: "unsupported",
        notes: "tokens_in/tokens_out reported as null (cost_provenance: UNAVAILABLE)",
      },
      authentication: {
        support: "partial",
        notes: "Managed by local Antigravity (`agy`) account session",
      },
      session_management: {
        support: "partial",
        notes: "Core tracks owned ProcessSession PID/session_id; internal conversations stay harness-owned",
      },
    };
  }

  async healthCheck(): Promise<BackendHealthResult> {
    const checked_at = new Date().toISOString();
    const { cli, flags } = this.inspectCliFlags();
    const limitations = [
      "External CLI harness (`agy`) — NEVER falls back to Cursor when unavailable",
      "Internal reasoning and tool calls are harness-owned",
      "Real execution requires EVOLVELOOP_HARNESS_CONSENT=true (ADR-V3-0008)",
      "Token accounting unavailable from text mode (cost_provenance=UNAVAILABLE)",
    ];

    if (!cli.available || !cli.bin) {
      return {
        kind: "BackendHealthResult",
        backend_id: this.id,
        execution_kind: this.execution_kind,
        ok: false,
        code: "CLI_NOT_AVAILABLE",
        category: "unavailable",
        message: cli.error ?? "agy/antigravity not found on PATH (no fallback to Cursor)",
        remediation:
          "Install Antigravity CLI (`agy`) and ensure it is on PATH, or switch backend via `evolve provider select`.",
        checked_at,
        limitations,
      };
    }

    const consent = this.hasConsentFn();
    return {
      kind: "BackendHealthResult",
      backend_id: this.id,
      execution_kind: this.execution_kind,
      ok: true,
      code: consent ? "OK" : "OK_NEEDS_CONSENT",
      category: consent ? "ok" : "consent_required",
      message: consent
        ? `Antigravity (agy) available at ${cli.bin}${flags.supports_model ? " (--model supported)" : ""}`
        : `Antigravity (agy) available at ${cli.bin}; set EVOLVELOOP_HARNESS_CONSENT=true before real execution`,
      remediation: consent
        ? undefined
        : "Set EVOLVELOOP_HARNESS_CONSENT=true or grant consent when prompted by EvolveLoop.",
      cli_path: cli.bin,
      version_hint: cli.version_hint,
      checked_at,
      limitations,
    };
  }

  async discoverModels(): Promise<BackendModelDiscoveryResult> {
    const { cli, flags } = this.inspectCliFlags();
    if (!cli.available || !cli.bin) {
      return {
        ok: false,
        models: [],
        source: "agy_cli",
        message: "agy/antigravity CLI not available on PATH",
        remediation: "Install `agy` or select another backend via `evolve provider select`.",
      };
    }
    if (!flags.supports_models_subcommand) {
      return {
        ok: false,
        models: [],
        source: "agy_cli",
        message: "Installed agy CLI does not advertise a `models` subcommand",
      };
    }
    const res = this.runModelsCmdFn(cli);
    const combined = redactSecrets(`${res.stdout}\n${res.stderr}`);
    const models = parseAntigravityModelsOutput(res.stdout);
    const authFail = /unauthenticated|unauthorized|login required|not logged in/i.test(combined);
    return {
      ok: res.ok && models.length > 0 && !authFail,
      models,
      source: `${cli.bin} models`,
      authenticated: !authFail,
      message: authFail
        ? "Antigravity CLI is not authenticated"
        : models.length > 0
          ? `Discovered ${models.length} Antigravity model(s)`
          : "No models returned by `agy models`",
      remediation: authFail
        ? "Authenticate your Antigravity (`agy`) session and retry."
        : undefined,
    };
  }

  async validateModel(modelId: string): Promise<BackendModelValidationResult> {
    const trimmed = modelId.trim();
    if (!trimmed) {
      return { valid: false, reason: "Model ID must not be empty" };
    }
    const { cli, flags } = this.inspectCliFlags();
    if (!cli.available) {
      return { valid: false, reason: "agy/antigravity CLI is not available on PATH" };
    }
    if (!flags.supports_model) {
      return {
        valid: false,
        reason: "Installed agy CLI does not support the --model flag",
      };
    }
    const disc = await this.discoverModels();
    if (disc.ok && disc.models.length > 0) {
      const exists = disc.models.some((m) => m.id === trimmed);
      if (!exists) {
        return {
          valid: false,
          reason: `Model '${trimmed}' is not in Antigravity supported models (${disc.models.slice(0, 8).map((m) => m.id).join(", ")})`,
          supported_models: disc.models.map((m) => m.id),
        };
      }
      return {
        valid: true,
        reason: `Model '${trimmed}' verified in \`agy models\``,
        supported_models: disc.models.map((m) => m.id),
      };
    }
    return {
      valid: false,
      reason: disc.message ?? "Unable to verify model against `agy models`",
    };
  }

  async execute(req: BackendExecutionRequest): Promise<BackendExecutionResult> {
    const health = await this.healthCheck();
    if (!health.ok || !health.cli_path) {
      return {
        kind: "BackendExecutionResult",
        backend_id: this.id,
        execution_kind: this.execution_kind,
        status: "blocked",
        code: health.code,
        error_category: "unavailable",
        message: health.message,
        remediation: health.remediation,
        text: "",
        stdout: "",
        stderr: health.message,
        exit_code: null,
        duration_ms: 0,
        model_requested: req.model,
        tokens_in: null,
        tokens_out: null,
        cost_usd: null,
        cost_provenance: "UNAVAILABLE",
        limitations: health.limitations,
      };
    }

    if (!this.hasConsentFn()) {
      return {
        kind: "BackendExecutionResult",
        backend_id: this.id,
        execution_kind: this.execution_kind,
        status: "blocked",
        code: "CONSENT_REQUIRED",
        error_category: "consent_required",
        message: "EVOLVELOOP_HARNESS_CONSENT=true required for real Antigravity CLI execution",
        remediation:
          "Set EVOLVELOOP_HARNESS_CONSENT=true or grant harness consent in ~/.config/evolveloop/config.yaml",
        text: "",
        stdout: "",
        stderr: "consent missing",
        exit_code: null,
        duration_ms: 0,
        model_requested: req.model,
        tokens_in: null,
        tokens_out: null,
        cost_usd: null,
        cost_provenance: "UNAVAILABLE",
        limitations: health.limitations,
      };
    }

    if (!existsSync(req.workspace_path)) {
      return {
        kind: "BackendExecutionResult",
        backend_id: this.id,
        execution_kind: this.execution_kind,
        status: "blocked",
        code: "WORKSPACE_MISSING",
        error_category: "config_error",
        message: `Workspace does not exist: ${req.workspace_path}`,
        remediation: "Provide an existing workspace directory path.",
        text: "",
        stdout: "",
        stderr: "workspace missing",
        exit_code: null,
        duration_ms: 0,
        model_requested: req.model,
        tokens_in: null,
        tokens_out: null,
        cost_usd: null,
        cost_provenance: "UNAVAILABLE",
        limitations: health.limitations,
      };
    }

    const { cli, flags } = this.inspectCliFlags();
    if (req.model && !flags.supports_model) {
      return {
        kind: "BackendExecutionResult",
        backend_id: this.id,
        execution_kind: this.execution_kind,
        status: "blocked",
        code: "MODEL_SELECTION_UNSUPPORTED",
        error_category: "config_error",
        message: `Antigravity CLI at ${cli.bin} does not support --model (requested '${req.model}')`,
        remediation: "Clear configured model or upgrade `agy`.",
        text: "",
        stdout: "",
        stderr: "model selection unsupported",
        exit_code: null,
        duration_ms: 0,
        model_requested: req.model,
        tokens_in: null,
        tokens_out: null,
        cost_usd: null,
        cost_provenance: "UNAVAILABLE",
        limitations: health.limitations,
      };
    }

    const session_id = `agy-${randomUUID()}`;
    const promptDir = join(req.workspace_path, ".evolveloop", "harness-prompts");
    mkdirSync(promptDir, { recursive: true });
    const promptPath = join(promptDir, `${session_id}.md`);
    writeFileSync(
      promptPath,
      [
        `# EvolveLoop V6.1 Orchestration Prompt (Antigravity)`,
        ``,
        `- work_id: ${req.work_id}`,
        `- task_id: ${req.task_id}`,
        `- session_id: ${session_id}`,
        ...(req.policy_context?.goal_contract_id
          ? [`- goal_contract_id: ${req.policy_context.goal_contract_id}`]
          : []),
        ``,
        req.prompt,
        ``,
        `Stay strictly inside the workspace.`,
        ``,
      ].join("\n"),
      "utf-8",
    );

    const paramMode =
      typeof req.backend_params?.mode === "string"
        ? (req.backend_params.mode as BackendExecutionRequest["mode"])
        : undefined;
    const paramSandbox = req.backend_params?.sandbox === true;

    const argv = buildAntigravityInvokeArgv({
      cli,
      flags,
      workspacePath: req.workspace_path,
      promptFilePath: promptPath,
      model: req.model,
      mode: req.mode ?? paramMode,
      timeoutMs: req.timeout_ms,
      sandbox: paramSandbox,
    });

    const runnerResult = await this.runner.run({
      argv,
      cwd: req.workspace_path,
      workspace_root: req.workspace_path,
      timeout_ms: req.timeout_ms ?? 300_000,
      inherit_home: true,
      env_extra_allowlist: [
        "HOME",
        "XDG_CONFIG_HOME",
        "XDG_DATA_HOME",
        "XDG_CACHE_HOME",
        "TERM",
        "SSL_CERT_FILE",
        "SSL_CERT_DIR",
        "NODE_EXTRA_CA_CERTS",
        "HTTPS_PROXY",
        "HTTP_PROXY",
        "NO_PROXY",
      ],
      stdout_deny_patterns: [/api[_-]?key/i, /authorization:\s*bearer/i],
      onSpawned: (identity) => {
        registerOwnedProcessSession({
          workspace: req.workspace_path,
          work_id: req.work_id,
          task_id: req.task_id,
          session_id,
          adapter_id: "antigravity",
          pid: identity.pid,
          command: argv,
          prompt_path: promptPath,
          limitations: ["v61_antigravity_backend_registered"],
        });
      },
    });

    const safeStdout = redactSecrets(runnerResult.stdout);
    const safeStderr = redactSecrets(runnerResult.stderr);
    const status: BackendExecutionResult["status"] =
      runnerResult.status === "ok"
        ? "ok"
        : runnerResult.status === "timeout"
          ? "timeout"
          : runnerResult.status === "cancelled"
            ? "cancelled"
            : runnerResult.status === "blocked"
              ? "blocked"
              : "failed";

    const isAuthErr =
      status !== "ok" &&
      /unauthenticated|unauthorized|401|login/i.test(`${safeStderr}\n${safeStdout}`);

    return {
      kind: "BackendExecutionResult",
      backend_id: this.id,
      execution_kind: this.execution_kind,
      status,
      code: isAuthErr ? "AUTH_ERROR" : runnerResult.code,
      ...(status !== "ok"
        ? {
            error_category:
              status === "timeout"
                ? "timeout"
                : isAuthErr
                  ? "auth_error"
                  : "execution_error",
          }
        : {}),
      message: safeStderr || safeStdout || runnerResult.code,
      ...(isAuthErr
        ? { remediation: "Authenticate your Antigravity (`agy`) account and retry." }
        : {}),
      text: safeStdout,
      stdout: safeStdout,
      stderr: safeStderr,
      exit_code: runnerResult.exit_code,
      duration_ms: runnerResult.duration_ms,
      model_requested: req.model,
      model_served: undefined,
      session_id,
      pid: runnerResult.pid,
      pgid: runnerResult.pgid,
      tokens_in: null,
      tokens_out: null,
      cost_usd: null,
      cost_provenance: "UNAVAILABLE",
      limitations: [
        ...health.limitations,
        ...runnerResult.limitations,
      ],
      evidence_meta: {
        argv_bin: argv[0],
        prompt_path: promptPath,
        flags_detected: flags,
      },
    };
  }

  cancel(handle: { pid?: number; session_id?: string }): {
    signalled: boolean;
    reason: string;
  } {
    if (typeof handle.pid !== "number") {
      return { signalled: false, reason: "No Core-owned PID available to cancel" };
    }
    return this.runner.cancel(handle.pid, "SIGTERM");
  }
}
