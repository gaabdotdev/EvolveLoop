/**
 * EvolveLoop V6.1 — Cursor OrchestratorBackend (cli_harness).
 *
 * Inspects real installed Cursor CLI flags via `--help` rather than inventing
 * arguments, discovers models via `<cli> models`, enforces EVOLVELOOP_HARNESS_CONSENT=true,
 * and routes every process spawn through ExecutionRunner.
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

export interface CursorCliResolution {
  available: boolean;
  /** Executable path (e.g. /home/user/.local/bin/cursor-agent or /home/user/.local/bin/cursor). */
  bin?: string;
  /** Subcommand prefix when invoked via `cursor agent` instead of `cursor-agent`. */
  prefix_args: string[];
  version_hint?: string;
  error?: string;
}

export interface CursorCliFeatureFlags {
  supports_model: boolean;
  supports_single_prompt: boolean;
  supports_cwd: boolean;
  supports_workspace: boolean;
  supports_trust: boolean;
  supports_force: boolean;
  supports_always_approve: boolean;
  supports_permission_mode: boolean;
  supports_mode: boolean;
  output_format_value: "plain" | "text" | null;
  supports_models_subcommand: boolean;
}

export interface CursorBackendOptions {
  runner?: ExecutionRunner;
  env?: NodeJS.ProcessEnv;
  /** Injectable CLI resolution for offline unit tests. */
  probeCli?: () => CursorCliResolution;
  /** Injectable `--help` output reader for offline unit tests. */
  inspectHelp?: (cli: CursorCliResolution) => string;
  /** Injectable `models` subcommand runner for offline unit tests. */
  runModelsCmd?: (cli: CursorCliResolution) => {
    ok: boolean;
    stdout: string;
    stderr: string;
  };
  /** Injectable consent predicate (defaults to harnessConsentGranted). */
  hasConsent?: () => boolean;
}

export function defaultProbeCursorCli(): CursorCliResolution {
  for (const candidate of ["cursor-agent", "agent"]) {
    const which = spawnSync("which", [candidate], { encoding: "utf-8", timeout: 3000 });
    if (which.status === 0 && which.stdout.trim()) {
      const bin = which.stdout.trim();
      const ver = spawnSync(bin, ["--version"], { encoding: "utf-8", timeout: 5000 });
      return {
        available: true,
        bin,
        prefix_args: [],
        version_hint: (ver.stdout || ver.stderr || "").trim().split("\n")[0]?.slice(0, 120),
      };
    }
  }
  // Fallback to `cursor agent` subcommand (still Cursor itself, never another provider)
  const whichCursor = spawnSync("which", ["cursor"], { encoding: "utf-8", timeout: 3000 });
  if (whichCursor.status === 0 && whichCursor.stdout.trim()) {
    const bin = whichCursor.stdout.trim();
    const agentHelp = spawnSync(bin, ["agent", "--help"], {
      encoding: "utf-8",
      timeout: 5000,
    });
    if (agentHelp.status === 0) {
      const ver = spawnSync(bin, ["--version"], { encoding: "utf-8", timeout: 5000 });
      return {
        available: true,
        bin,
        prefix_args: ["agent"],
        version_hint: (ver.stdout || ver.stderr || "").trim().split("\n")[0]?.slice(0, 120),
      };
    }
  }
  return {
    available: false,
    prefix_args: [],
    error: "cursor-agent/agent/cursor CLI not found on PATH",
  };
}

export function parseCursorHelpFlags(helpText: string): CursorCliFeatureFlags {
  const has = (re: RegExp) => re.test(helpText);
  let output_format_value: "plain" | "text" | null = null;
  if (has(/--output-format\b/)) {
    if (has(/\bplain\b/)) output_format_value = "plain";
    else if (has(/\btext\b/)) output_format_value = "text";
    else output_format_value = "text";
  }
  return {
    supports_model: has(/(?:^|\s)(?:-m,\s*)?--model\b/m),
    supports_single_prompt: has(/(?:^|\s)-p\b|--single\b|--print\b/m),
    supports_cwd: has(/--cwd\b/),
    supports_workspace: has(/--workspace\b/),
    supports_trust: has(/--trust\b/),
    supports_force: has(/--force\b/),
    supports_always_approve: has(/--always-approve\b/),
    supports_permission_mode: has(/--permission-mode\b/),
    supports_mode: has(/(?:^|\s)--mode\b/m),
    output_format_value,
    supports_models_subcommand: has(/^\s*models\s+/m),
  };
}

export function parseCursorModelsOutput(raw: string): {
  models: BackendModelInfo[];
  authenticated: boolean;
} {
  const authenticated = !/not authenticated|login required|unauthorized/i.test(raw);
  const models: BackendModelInfo[] = [];
  const seen = new Set<string>();

  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Pattern: "* model-id (display)" or "- model-id" or "  model-id - description"
    const bullet = trimmed.match(/^(?:[*-]\s+)?([a-zA-Z0-9._:/-]+)(?:\s+\(([^)]+)\)|\s+-\s+(.+))?$/);
    if (!bullet) continue;
    const id = bullet[1]!;
    if (
      /^(default|available|models|you|usage|options|commands|error|warning)$/i.test(id) &&
      !trimmed.startsWith("*") &&
      !trimmed.startsWith("-")
    ) {
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    const label = (bullet[2] || bullet[3])?.trim();
    models.push({
      id,
      display_name: label && label !== id ? label : undefined,
      is_default: trimmed.startsWith("*") || /default/i.test(label ?? ""),
    });
  }

  return { models, authenticated };
}

export function buildCursorInvokeArgv(opts: {
  cli: CursorCliResolution;
  flags: CursorCliFeatureFlags;
  workspacePath: string;
  promptFilePath: string;
  model?: string;
  mode?: BackendExecutionRequest["mode"];
  forceTools?: boolean;
}): string[] {
  if (!opts.cli.bin) {
    throw new Error("Cursor CLI binary path missing");
  }
  const args: string[] = [opts.cli.bin, ...opts.cli.prefix_args];

  if (opts.flags.supports_single_prompt) {
    args.push("-p");
  }
  if (opts.flags.output_format_value) {
    args.push("--output-format", opts.flags.output_format_value);
  }
  if (opts.model && opts.flags.supports_model) {
    args.push("--model", opts.model);
  }
  if (opts.flags.supports_cwd) {
    args.push("--cwd", opts.workspacePath);
  } else if (opts.flags.supports_workspace) {
    args.push("--workspace", opts.workspacePath);
  }
  if (opts.flags.supports_trust) {
    args.push("--trust");
  }
  if (opts.mode === "plan") {
    if (opts.flags.supports_permission_mode) {
      args.push("--permission-mode", "plan");
    } else if (opts.flags.supports_mode) {
      args.push("--mode", "plan");
    }
  } else if (opts.mode === "ask" && opts.flags.supports_mode) {
    args.push("--mode", "ask");
  } else if (opts.forceTools !== false) {
    if (opts.flags.supports_always_approve) {
      args.push("--always-approve");
    } else if (opts.flags.supports_force) {
      args.push("--force");
    }
  }

  args.push(
    `Read the prompt file at ${opts.promptFilePath} and complete the assigned task. Stay strictly inside the workspace.`,
  );
  return args;
}

export class CursorOrchestratorBackend implements OrchestratorBackend {
  readonly id = "cursor" as const;
  readonly display_name = "Cursor";
  readonly execution_kind = "cli_harness" as const;

  private readonly runner: ExecutionRunner;
  private readonly env: NodeJS.ProcessEnv;
  private readonly probeCliFn: () => CursorCliResolution;
  private readonly inspectHelpFn: (cli: CursorCliResolution) => string;
  private readonly runModelsCmdFn: (cli: CursorCliResolution) => {
    ok: boolean;
    stdout: string;
    stderr: string;
  };
  private readonly hasConsentFn: () => boolean;
  private cachedFlags: CursorCliFeatureFlags | null = null;

  constructor(opts: CursorBackendOptions = {}) {
    this.runner = opts.runner ?? defaultExecutionRunner;
    this.env = opts.env ?? process.env;
    this.probeCliFn = opts.probeCli ?? defaultProbeCursorCli;
    this.inspectHelpFn =
      opts.inspectHelp ??
      ((cli) => {
        if (!cli.bin) return "";
        const r = spawnSync(cli.bin, [...cli.prefix_args, "--help"], {
          encoding: "utf-8",
          timeout: 5000,
        });
        return `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
      });
    this.runModelsCmdFn =
      opts.runModelsCmd ??
      ((cli) => {
        if (!cli.bin) return { ok: false, stdout: "", stderr: "cli missing" };
        const r = spawnSync(cli.bin, [...cli.prefix_args, "models"], {
          encoding: "utf-8",
          timeout: 10_000,
        });
        return {
          ok: r.status === 0,
          stdout: r.stdout ?? "",
          stderr: r.stderr ?? "",
        };
      });
    this.hasConsentFn = opts.hasConsent ?? (() => harnessConsentGranted(this.env));
  }

  inspectCliFlags(): { cli: CursorCliResolution; flags: CursorCliFeatureFlags } {
    const cli = this.probeCliFn();
    if (!cli.available || !cli.bin) {
      const empty: CursorCliFeatureFlags = {
        supports_model: false,
        supports_single_prompt: false,
        supports_cwd: false,
        supports_workspace: false,
        supports_trust: false,
        supports_force: false,
        supports_always_approve: false,
        supports_permission_mode: false,
        supports_mode: false,
        output_format_value: null,
        supports_models_subcommand: false,
      };
      return { cli, flags: empty };
    }
    if (!this.cachedFlags) {
      this.cachedFlags = parseCursorHelpFlags(this.inspectHelpFn(cli));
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
            ? "Supported via --model flag verified from Cursor CLI --help"
            : "Installed Cursor CLI does not advertise --model flag or is unavailable",
      },
      model_discovery: {
        support:
          cli.available && flags.supports_models_subcommand ? "partial" : "unsupported",
        notes:
          "Discovered via `<cursor-cli> models`; full catalog depends on active Cursor CLI authentication",
      },
      health_check: {
        support: "supported",
        notes: "Probes Cursor CLI binary availability, --help flags, and consent state",
      },
      streaming: {
        support: "unsupported",
        notes: "Core collects buffered stdout/stderr via ExecutionRunner (no live token stream)",
      },
      tool_calling: {
        support: "partial",
        notes: "Tools are executed internally by Cursor harness; not Core-mediated per tool call",
      },
      workspace_access: {
        support: "supported",
        notes: "Workspace path scoped via --cwd/--workspace and ExecutionRunner cwd confinement",
      },
      execution: {
        support: "supported",
        notes: "Single-turn headless execution routed through ExecutionRunner",
      },
      cancellation: {
        support: "partial",
        notes: "SIGTERM/SIGKILL only for Core-owned spawned PIDs via ExecutionRunner",
      },
      usage_tracking: {
        support: "unsupported",
        notes: "Cursor CLI plain output does not report structured cost metrics",
      },
      token_accounting: {
        support: "unsupported",
        notes: "tokens_in/tokens_out reported as null (cost_provenance: UNAVAILABLE)",
      },
      authentication: {
        support: "partial",
        notes: "Managed by Cursor CLI session (`login`/`whoami`) or CURSOR_API_KEY env",
      },
      session_management: {
        support: "partial",
        notes: "Core tracks owned ProcessSession PID/session_id; internal harness transcripts remain host-owned",
      },
    };
  }

  async healthCheck(): Promise<BackendHealthResult> {
    const checked_at = new Date().toISOString();
    const { cli, flags } = this.inspectCliFlags();
    const limitations = [
      "External CLI harness — internal reasoning and tool calls are harness-owned",
      "Real execution requires EVOLVELOOP_HARNESS_CONSENT=true (ADR-V3-0008)",
      "Token accounting unavailable from plain CLI output (cost_provenance=UNAVAILABLE)",
    ];

    if (!cli.available || !cli.bin) {
      return {
        kind: "BackendHealthResult",
        backend_id: this.id,
        execution_kind: this.execution_kind,
        ok: false,
        code: "CLI_NOT_AVAILABLE",
        category: "unavailable",
        message: cli.error ?? "Cursor CLI not found on PATH",
        remediation:
          "Install Cursor CLI (`cursor-agent` or `cursor`) and ensure it is on PATH, or switch backend with `evolve provider select`.",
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
        ? `Cursor CLI available at ${cli.bin}${flags.supports_model ? " (--model supported)" : " (--model unsupported)"}`
        : `Cursor CLI available at ${cli.bin}; set EVOLVELOOP_HARNESS_CONSENT=true before real execution`,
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
        source: "cursor_cli",
        message: "Cursor CLI not available on PATH",
        remediation: "Install Cursor CLI or choose another backend via `evolve provider select`.",
      };
    }
    if (!flags.supports_models_subcommand) {
      return {
        ok: false,
        models: [],
        source: "cursor_cli",
        message: "Installed Cursor CLI version does not expose a `models` subcommand",
        remediation: "Omit model selection to use Cursor CLI default model.",
      };
    }
    const res = this.runModelsCmdFn(cli);
    const combined = redactSecrets(`${res.stdout}\n${res.stderr}`.trim());
    const parsed = parseCursorModelsOutput(combined);
    return {
      ok: res.ok || parsed.models.length > 0,
      models: parsed.models,
      source: `${cli.bin}${cli.prefix_args.length ? " " + cli.prefix_args.join(" ") : ""} models`,
      authenticated: parsed.authenticated,
      message: parsed.authenticated
        ? `Discovered ${parsed.models.length} model(s)`
        : "Cursor CLI reported not authenticated; only default model listed",
      remediation: parsed.authenticated
        ? undefined
        : "Run `cursor-agent login` (or set CURSOR_API_KEY) to access all Cursor models.",
    };
  }

  async validateModel(modelId: string): Promise<BackendModelValidationResult> {
    const trimmed = modelId.trim();
    if (!trimmed) {
      return { valid: false, reason: "Model ID must not be empty" };
    }
    const { cli, flags } = this.inspectCliFlags();
    if (!cli.available) {
      return { valid: false, reason: "Cursor CLI is not available on PATH" };
    }
    if (!flags.supports_model) {
      return {
        valid: false,
        reason: "Installed Cursor CLI does not support the --model flag",
      };
    }
    const disc = await this.discoverModels();
    if (disc.models.length > 0) {
      const match = disc.models.some((m) => m.id === trimmed);
      if (!match) {
        return {
          valid: false,
          reason: `Model '${trimmed}' is not listed by Cursor CLI (${disc.models.map((m) => m.id).join(", ")})`,
          supported_models: disc.models.map((m) => m.id),
        };
      }
      return {
        valid: true,
        reason: `Model '${trimmed}' confirmed in Cursor CLI catalog`,
        supported_models: disc.models.map((m) => m.id),
      };
    }
    return {
      valid: true,
      reason: `Cursor CLI supports --model flag; model catalog empty/unauthenticated so '${trimmed}' cannot be pre-verified`,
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
        message: "EVOLVELOOP_HARNESS_CONSENT=true required for real Cursor CLI execution",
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
        message: `Cursor CLI at ${cli.bin} does not support --model (requested '${req.model}')`,
        remediation:
          "Clear the configured model or update Cursor CLI to a version supporting --model.",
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

    const session_id = `cursor-${randomUUID()}`;
    const promptDir = join(req.workspace_path, ".evolveloop", "harness-prompts");
    mkdirSync(promptDir, { recursive: true });
    const promptPath = join(promptDir, `${session_id}.md`);
    writeFileSync(
      promptPath,
      [
        `# EvolveLoop V6.1 Orchestration Prompt (Cursor)`,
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
        `Stay strictly inside the workspace. Do not alter tests or build scripts unless explicitly authorized.`,
        ``,
      ].join("\n"),
      "utf-8",
    );

    const argv = buildCursorInvokeArgv({
      cli,
      flags,
      workspacePath: req.workspace_path,
      promptFilePath: promptPath,
      model: req.model,
      mode: req.mode,
      forceTools: req.force_tools,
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
        "CURSOR_API_KEY",
        "CURSOR_API_ENDPOINT",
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
          adapter_id: "cursor",
          pid: identity.pid,
          command: argv,
          prompt_path: promptPath,
          limitations: ["v61_cursor_backend_registered"],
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
      /not authenticated|unauthorized|401|login/i.test(`${safeStderr}\n${safeStdout}`);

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
        ? { remediation: "Authenticate Cursor CLI (`cursor-agent login`) or set CURSOR_API_KEY." }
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
