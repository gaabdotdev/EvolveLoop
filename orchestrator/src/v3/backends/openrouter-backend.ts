/**
 * EvolveLoop V6.1 — OpenRouter OrchestratorBackend (api_runtime).
 *
 * Inference via OpenRouter HTTP API where EvolveLoop Core controls model selection,
 * reasoning turns, tool calling, cancellation (AbortController), timeouts, and token accounting.
 * Credentials are read from EVOLVELOOP_OPENROUTER_API_KEY / OPENROUTER_API_KEY > secrets.env (0600)
 * and NEVER logged or leaked in errors or evidence.
 */

import { randomUUID } from "node:crypto";
import { resolveSecretVar } from "../evolve-shell/user-config.js";
import { redactSecrets } from "../evolve-shell/first-run-setup.js";
import type {
  BackendCapabilities,
  BackendExecutionRequest,
  BackendExecutionResult,
  BackendHealthResult,
  BackendModelDiscoveryResult,
  BackendModelInfo,
  BackendModelValidationResult,
  BackendToolCall,
  OrchestratorBackend,
} from "./types.js";

const DEFAULT_OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

export interface OpenRouterBackendOptions {
  baseUrl?: string;
  defaultModel?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  secretsPath?: string;
  home?: string;
  /** Optional explicit key override (in-memory only, e.g. during setup probe). */
  apiKey?: string;
  /** Injectable fetch for offline unit/integration tests. */
  fetchImpl?: typeof fetch;
}

function scrubError(err: unknown, secretKey?: string): string {
  const raw = err instanceof Error ? err.message : String(err);
  let out = redactSecrets(raw);
  if (secretKey && secretKey.length >= 6) {
    out = out.split(secretKey).join("***");
  }
  return out;
}

export class OpenRouterOrchestratorBackend implements OrchestratorBackend {
  readonly id = "openrouter" as const;
  readonly display_name = "OpenRouter";
  readonly execution_kind = "api_runtime" as const;

  private readonly baseUrl: string;
  private readonly defaultModel?: string;
  private readonly defaultTimeoutMs: number;
  private readonly env: NodeJS.ProcessEnv;
  private readonly secretsPath?: string;
  private readonly home?: string;
  private readonly explicitKey?: string;
  private readonly fetchFn: typeof fetch;
  private readonly activeControllers = new Map<string, AbortController>();

  constructor(opts: OpenRouterBackendOptions = {}) {
    this.env = opts.env ?? process.env;
    this.baseUrl = (
      opts.baseUrl ||
      this.env.EVOLVELOOP_OPENROUTER_URL ||
      DEFAULT_OPENROUTER_BASE_URL
    ).replace(/\/$/, "");
    this.defaultModel = opts.defaultModel ?? this.env.EVOLVELOOP_OPENROUTER_MODEL;
    this.defaultTimeoutMs = opts.timeoutMs ?? 60_000;
    this.secretsPath = opts.secretsPath;
    this.home = opts.home;
    this.explicitKey = opts.apiKey;
    this.fetchFn = opts.fetchImpl ?? fetch;
  }

  private resolveKey(): { value?: string; source: "explicit" | "env" | "secrets_env" | "missing" } {
    if (this.explicitKey?.trim()) {
      return { value: this.explicitKey.trim(), source: "explicit" };
    }
    const res = resolveSecretVar(["EVOLVELOOP_OPENROUTER_API_KEY", "OPENROUTER_API_KEY"], {
      env: this.env,
      secretsPath: this.secretsPath,
      home: this.home,
    });
    return { value: res.value, source: res.source };
  }

  getCapabilities(): BackendCapabilities {
    return {
      model_selection: {
        support: "supported",
        notes: "Model explicitly chosen by EvolveLoop Core and sent in POST /chat/completions",
      },
      model_discovery: {
        support: "supported",
        notes: "Live catalog discovered via GET /models",
      },
      health_check: {
        support: "supported",
        notes: "Verifies API key presence and GET /models reachability/auth",
      },
      streaming: {
        support: "partial",
        notes: "HTTP API supports SSE streaming; current Core execution uses non-streaming JSON completions",
      },
      tool_calling: {
        support: "supported",
        notes:
          "The HTTP API accepts tools and may return tool_calls. execute() performs one completion and does not run those calls. The Core tool loop is what executes them.",
        evidence: "openrouter-backend.execute returns tool_calls without a follow-up request",
      },
      workspace_access: {
        support: "unsupported",
        notes: "Remote HTTP inference has no direct filesystem access; Core/ToolBroker mediates workspace operations",
      },
      execution: {
        support: "supported",
        notes: "In-process HTTP execution controlled by EvolveLoop Core",
      },
      cancellation: {
        support: "supported",
        notes: "In-flight requests aborted via AbortController",
      },
      usage_tracking: {
        support: "partial",
        notes: "Usage tokens reported from response; USD cost only recorded if API returns numeric cost",
      },
      token_accounting: {
        support: "supported",
        notes: "prompt_tokens and completion_tokens recorded from API response (`cost_provenance: reported`)",
      },
      authentication: {
        support: "supported",
        notes: "Bearer API key resolved from EVOLVELOOP_OPENROUTER_API_KEY / OPENROUTER_API_KEY > secrets.env (0600)",
      },
      session_management: {
        support: "supported",
        notes: "Stateless API calls — session state and history are 100% Core-owned (ADR-002)",
      },
    };
  }

  async healthCheck(): Promise<BackendHealthResult> {
    const checked_at = new Date().toISOString();
    const limitations = [
      "Remote API runtime — requires valid OpenRouter API key",
      "Workspace access must be mediated by Core ToolBroker",
      "Does not invent USD cost when omitted by OpenRouter usage payload",
    ];
    const key = this.resolveKey();
    if (!key.value) {
      return {
        kind: "BackendHealthResult",
        backend_id: this.id,
        execution_kind: this.execution_kind,
        ok: false,
        code: "MISSING_CREDENTIALS",
        category: "auth_error",
        message: "OpenRouter API key is missing (not found in env or secrets.env)",
        remediation:
          "Run `evolve provider select openrouter` to store your key securely (0600) or export OPENROUTER_API_KEY.",
        base_url: this.baseUrl,
        authenticated: false,
        checked_at,
        limitations,
      };
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.min(this.defaultTimeoutMs, 10_000));
    try {
      const res = await this.fetchFn(`${this.baseUrl}/models`, {
        method: "GET",
        headers: {
          authorization: `Bearer ${key.value}`,
          accept: "application/json",
        },
        signal: ctrl.signal,
      }).finally(() => clearTimeout(timer));

      if (res.status === 401 || res.status === 403) {
        return {
          kind: "BackendHealthResult",
          backend_id: this.id,
          execution_kind: this.execution_kind,
          ok: false,
          code: `HTTP_${res.status}`,
          category: "auth_error",
          message: `OpenRouter rejected API key (HTTP ${res.status})`,
          remediation:
            "Verify your OpenRouter API key and reconfigure with `evolve provider select openrouter`.",
          base_url: this.baseUrl,
          authenticated: false,
          checked_at,
          limitations,
        };
      }
      if (res.status === 429) {
        return {
          kind: "BackendHealthResult",
          backend_id: this.id,
          execution_kind: this.execution_kind,
          ok: false,
          code: "HTTP_429",
          category: "rate_limit",
          message: "OpenRouter rate limit reached (HTTP 429)",
          remediation: "Wait and retry or check your OpenRouter quota/credits.",
          base_url: this.baseUrl,
          authenticated: true,
          checked_at,
          limitations,
        };
      }
      if (!res.ok) {
        return {
          kind: "BackendHealthResult",
          backend_id: this.id,
          execution_kind: this.execution_kind,
          ok: false,
          code: `HTTP_${res.status}`,
          category: "unavailable",
          message: `OpenRouter /models returned HTTP ${res.status}`,
          remediation: "Check OpenRouter service status or EVOLVELOOP_OPENROUTER_URL.",
          base_url: this.baseUrl,
          checked_at,
          limitations,
        };
      }

      return {
        kind: "BackendHealthResult",
        backend_id: this.id,
        execution_kind: this.execution_kind,
        ok: true,
        code: "OK",
        category: "ok",
        message: `OpenRouter reachable and authenticated (${key.source})`,
        base_url: this.baseUrl,
        authenticated: true,
        checked_at,
        limitations,
      };
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === "AbortError";
      return {
        kind: "BackendHealthResult",
        backend_id: this.id,
        execution_kind: this.execution_kind,
        ok: false,
        code: isTimeout ? "TIMEOUT" : "UNREACHABLE",
        category: isTimeout ? "timeout" : "unavailable",
        message: scrubError(err, key.value),
        remediation:
          "Check network connectivity and EVOLVELOOP_OPENROUTER_URL, then retry.",
        base_url: this.baseUrl,
        authenticated: false,
        checked_at,
        limitations,
      };
    }
  }

  async discoverModels(): Promise<BackendModelDiscoveryResult> {
    const key = this.resolveKey();
    if (!key.value) {
      return {
        ok: false,
        models: [],
        source: `${this.baseUrl}/models`,
        authenticated: false,
        message: "OpenRouter API key missing",
        remediation: "Configure OpenRouter API key via `evolve provider select openrouter`.",
      };
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.min(this.defaultTimeoutMs, 10_000));
    try {
      const res = await this.fetchFn(`${this.baseUrl}/models`, {
        method: "GET",
        headers: {
          authorization: `Bearer ${key.value}`,
          accept: "application/json",
        },
        signal: ctrl.signal,
      }).finally(() => clearTimeout(timer));

      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          models: [],
          source: `${this.baseUrl}/models`,
          authenticated: false,
          message: `OpenRouter authentication failed (HTTP ${res.status})`,
          remediation: "Update your OpenRouter API key via `evolve provider select openrouter`.",
        };
      }
      if (!res.ok) {
        return {
          ok: false,
          models: [],
          source: `${this.baseUrl}/models`,
          message: `OpenRouter /models returned HTTP ${res.status}`,
        };
      }

      const body = (await res.json()) as {
        data?: Array<{ id?: string; name?: string; context_length?: number }>;
      };
      if (!body || !Array.isArray(body.data)) {
        return {
          ok: false,
          models: [],
          source: `${this.baseUrl}/models`,
          message: "Invalid OpenRouter /models response payload (missing data array)",
        };
      }

      const models: BackendModelInfo[] = [];
      for (const item of body.data) {
        if (typeof item?.id === "string" && item.id.trim()) {
          models.push({
            id: item.id.trim(),
            ...(typeof item.name === "string" ? { display_name: item.name } : {}),
            ...(typeof item.context_length === "number"
              ? { context_length: item.context_length }
              : {}),
          });
        }
      }

      return {
        ok: true,
        models,
        source: `${this.baseUrl}/models`,
        authenticated: true,
        message: `Discovered ${models.length} OpenRouter model(s)`,
      };
    } catch (err) {
      return {
        ok: false,
        models: [],
        source: `${this.baseUrl}/models`,
        message: scrubError(err, key.value),
      };
    }
  }

  async validateModel(modelId: string): Promise<BackendModelValidationResult> {
    const trimmed = modelId.trim();
    if (!trimmed) {
      return { valid: false, reason: "Model ID must not be empty" };
    }
    const disc = await this.discoverModels();
    if (!disc.ok) {
      return {
        valid: false,
        reason: disc.message ?? "Unable to query OpenRouter models catalog",
      };
    }
    const found = disc.models.some((m) => m.id === trimmed);
    if (!found) {
      return {
        valid: false,
        reason: `Model '${trimmed}' was not found in OpenRouter /models catalog`,
        supported_models: disc.models.slice(0, 20).map((m) => m.id),
      };
    }
    return {
      valid: true,
      reason: `Model '${trimmed}' verified in OpenRouter catalog`,
      supported_models: disc.models.slice(0, 20).map((m) => m.id),
    };
  }

  async execute(req: BackendExecutionRequest): Promise<BackendExecutionResult> {
    const started = Date.now();
    const session_id = `or-${randomUUID()}`;
    const limitations = [
      "Remote API runtime — workspace mutations require Core ToolBroker execution",
      "Does not invent USD cost when usage cost is absent",
    ];

    const key = this.resolveKey();
    if (!key.value) {
      return {
        kind: "BackendExecutionResult",
        backend_id: this.id,
        execution_kind: this.execution_kind,
        status: "blocked",
        code: "MISSING_CREDENTIALS",
        error_category: "auth_error",
        message: "OpenRouter API key is missing",
        remediation:
          "Configure OpenRouter API key via `evolve provider select openrouter` or set OPENROUTER_API_KEY.",
        text: "",
        stdout: "",
        stderr: "missing credentials",
        exit_code: null,
        duration_ms: Date.now() - started,
        model_requested: req.model ?? this.defaultModel,
        session_id,
        tokens_in: null,
        tokens_out: null,
        cost_usd: null,
        cost_provenance: "UNAVAILABLE",
        limitations,
      };
    }

    const model = (req.model || this.defaultModel || "").trim();
    if (!model) {
      return {
        kind: "BackendExecutionResult",
        backend_id: this.id,
        execution_kind: this.execution_kind,
        status: "blocked",
        code: "MODEL_REQUIRED",
        error_category: "config_error",
        message: "No OpenRouter model selected",
        remediation: "Select a model with `evolve model set <model-id>` or `evolve provider select openrouter`.",
        text: "",
        stdout: "",
        stderr: "model required",
        exit_code: null,
        duration_ms: Date.now() - started,
        session_id,
        tokens_in: null,
        tokens_out: null,
        cost_usd: null,
        cost_provenance: "UNAVAILABLE",
        limitations,
      };
    }

    const messages: Array<Record<string, unknown>> = [];
    if (req.system_prompt) {
      messages.push({ role: "system", content: req.system_prompt });
    }
    if (req.messages && req.messages.length > 0) {
      for (const m of req.messages) {
        messages.push({
          role: m.role,
          content: m.content,
          ...(m.tool_call_id ? { tool_call_id: m.tool_call_id } : {}),
          ...(m.name ? { name: m.name } : {}),
        });
      }
    } else {
      messages.push({ role: "user", content: req.prompt });
    }

    const payload: Record<string, unknown> = {
      model,
      messages,
    };
    if (req.tools && req.tools.length > 0) {
      payload.tools = req.tools.map((t) => ({
        type: "function",
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        },
      }));
    }

    const ctrl = new AbortController();
    this.activeControllers.set(session_id, ctrl);
    let timedOut = false;
    const timeoutMs = req.timeout_ms ?? this.defaultTimeoutMs;
    const timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, timeoutMs);

    const onExternalAbort = () => ctrl.abort();
    req.signal?.addEventListener("abort", onExternalAbort, { once: true });

    try {
      const res = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${key.value}`,
          "content-type": "application/json",
          "x-title": "EvolveLoop",
        },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });

      if (res.status === 401 || res.status === 403) {
        const errBody = scrubError(await res.text().catch(() => ""), key.value);
        return {
          kind: "BackendExecutionResult",
          backend_id: this.id,
          execution_kind: this.execution_kind,
          status: "failed",
          code: `HTTP_${res.status}`,
          error_category: "auth_error",
          message: `OpenRouter authentication failed (HTTP ${res.status}): ${errBody.slice(0, 200)}`,
          remediation: "Reconfigure a valid OpenRouter API key via `evolve provider select openrouter`.",
          text: "",
          stdout: "",
          stderr: errBody.slice(0, 400),
          exit_code: null,
          duration_ms: Date.now() - started,
          model_requested: model,
          session_id,
          tokens_in: null,
          tokens_out: null,
          cost_usd: null,
          cost_provenance: "UNAVAILABLE",
          limitations,
        };
      }

      if (res.status === 429) {
        const errBody = scrubError(await res.text().catch(() => ""), key.value);
        return {
          kind: "BackendExecutionResult",
          backend_id: this.id,
          execution_kind: this.execution_kind,
          status: "failed",
          code: "RATE_LIMIT",
          error_category: "rate_limit",
          message: `OpenRouter rate limit (HTTP 429): ${errBody.slice(0, 200)}`,
          remediation: "Retry after backoff or switch model with `evolve model set <model>`.",
          text: "",
          stdout: "",
          stderr: errBody.slice(0, 400),
          exit_code: null,
          duration_ms: Date.now() - started,
          model_requested: model,
          session_id,
          tokens_in: null,
          tokens_out: null,
          cost_usd: null,
          cost_provenance: "UNAVAILABLE",
          limitations,
        };
      }

      if (!res.ok) {
        const errBody = scrubError(await res.text().catch(() => ""), key.value);
        return {
          kind: "BackendExecutionResult",
          backend_id: this.id,
          execution_kind: this.execution_kind,
          status: "failed",
          code: `HTTP_${res.status}`,
          error_category: res.status >= 500 ? "unavailable" : "execution_error",
          message: `OpenRouter chat failed (HTTP ${res.status}): ${errBody.slice(0, 200)}`,
          remediation:
            res.status === 404 || res.status === 400
              ? `Verify model '${model}' is valid via \`evolve model list\`.`
              : "Check OpenRouter availability and retry.",
          text: "",
          stdout: "",
          stderr: errBody.slice(0, 400),
          exit_code: null,
          duration_ms: Date.now() - started,
          model_requested: model,
          session_id,
          tokens_in: null,
          tokens_out: null,
          cost_usd: null,
          cost_provenance: "UNAVAILABLE",
          limitations,
        };
      }

      let body: unknown;
      try {
        body = await res.json();
      } catch (parseErr) {
        return {
          kind: "BackendExecutionResult",
          backend_id: this.id,
          execution_kind: this.execution_kind,
          status: "failed",
          code: "INVALID_RESPONSE",
          error_category: "execution_error",
          message: `OpenRouter returned invalid JSON: ${scrubError(parseErr, key.value)}`,
          text: "",
          stdout: "",
          stderr: "invalid json response",
          exit_code: null,
          duration_ms: Date.now() - started,
          model_requested: model,
          session_id,
          tokens_in: null,
          tokens_out: null,
          cost_usd: null,
          cost_provenance: "UNAVAILABLE",
          limitations,
        };
      }

      const parsed = body as {
        model?: string;
        choices?: Array<{
          message?: {
            content?: string | null;
            tool_calls?: Array<{
              id?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
        }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          cost?: number;
        };
      };

      if (!parsed || !Array.isArray(parsed.choices) || parsed.choices.length === 0) {
        return {
          kind: "BackendExecutionResult",
          backend_id: this.id,
          execution_kind: this.execution_kind,
          status: "failed",
          code: "INVALID_RESPONSE",
          error_category: "execution_error",
          message: "OpenRouter response missing `choices` array",
          text: "",
          stdout: "",
          stderr: "missing choices",
          exit_code: null,
          duration_ms: Date.now() - started,
          model_requested: model,
          session_id,
          tokens_in: null,
          tokens_out: null,
          cost_usd: null,
          cost_provenance: "UNAVAILABLE",
          limitations,
        };
      }

      const msg = parsed.choices[0]?.message;
      const text = scrubError(msg?.content ?? "", key.value);
      const tool_calls: BackendToolCall[] | undefined = Array.isArray(msg?.tool_calls)
        ? msg!.tool_calls
            .filter((tc) => typeof tc?.function?.name === "string")
            .map((tc, i) => ({
              id: tc.id ?? `call-${i}`,
              name: tc.function!.name!,
              arguments_raw: tc.function?.arguments ?? "{}",
            }))
        : undefined;

      const tokens_in =
        typeof parsed.usage?.prompt_tokens === "number"
          ? parsed.usage.prompt_tokens
          : null;
      const tokens_out =
        typeof parsed.usage?.completion_tokens === "number"
          ? parsed.usage.completion_tokens
          : null;
      const cost_usd =
        typeof parsed.usage?.cost === "number" ? parsed.usage.cost : null;

      return {
        kind: "BackendExecutionResult",
        backend_id: this.id,
        execution_kind: this.execution_kind,
        status: "ok",
        code: "OK",
        message: "OpenRouter completion succeeded",
        text,
        stdout: text,
        stderr: "",
        exit_code: 0,
        duration_ms: Date.now() - started,
        model_requested: model,
        model_served: parsed.model ?? model,
        session_id,
        tokens_in,
        tokens_out,
        cost_usd,
        cost_provenance:
          tokens_in !== null || tokens_out !== null ? "reported" : "UNAVAILABLE",
        ...(tool_calls && tool_calls.length > 0 ? { tool_calls } : {}),
        limitations,
        evidence_meta: {
          base_url: this.baseUrl,
          model_requested: model,
          model_served: parsed.model ?? model,
          tool_call_count: tool_calls?.length ?? 0,
        },
      };
    } catch (err) {
      const isAbort = err instanceof Error && err.name === "AbortError";
      if (isAbort && !timedOut) {
        return {
          kind: "BackendExecutionResult",
          backend_id: this.id,
          execution_kind: this.execution_kind,
          status: "cancelled",
          code: "CANCELLED",
          message: "OpenRouter request cancelled by Core",
          text: "",
          stdout: "",
          stderr: "cancelled",
          exit_code: null,
          duration_ms: Date.now() - started,
          model_requested: model,
          session_id,
          tokens_in: null,
          tokens_out: null,
          cost_usd: null,
          cost_provenance: "UNAVAILABLE",
          limitations,
        };
      }
      return {
        kind: "BackendExecutionResult",
        backend_id: this.id,
        execution_kind: this.execution_kind,
        status: timedOut ? "timeout" : "failed",
        code: timedOut ? "TIMEOUT" : "CONNECTION_ERROR",
        error_category: timedOut ? "timeout" : "unavailable",
        message: timedOut
          ? `OpenRouter request timed out after ${timeoutMs}ms`
          : scrubError(err, key.value),
        remediation: timedOut
          ? "Increase timeout or pick a faster model."
          : "Check network connectivity to OpenRouter and retry.",
        text: "",
        stdout: "",
        stderr: scrubError(err, key.value),
        exit_code: null,
        duration_ms: Date.now() - started,
        model_requested: model,
        session_id,
        tokens_in: null,
        tokens_out: null,
        cost_usd: null,
        cost_provenance: "UNAVAILABLE",
        limitations,
      };
    } finally {
      clearTimeout(timer);
      req.signal?.removeEventListener("abort", onExternalAbort);
      this.activeControllers.delete(session_id);
    }
  }

  cancel(handle: { pid?: number; session_id?: string }): {
    signalled: boolean;
    reason: string;
  } {
    if (!handle.session_id) {
      return { signalled: false, reason: "session_id required to cancel OpenRouter request" };
    }
    const ctrl = this.activeControllers.get(handle.session_id);
    if (!ctrl) {
      return { signalled: false, reason: `No active OpenRouter request for ${handle.session_id}` };
    }
    ctrl.abort();
    this.activeControllers.delete(handle.session_id);
    return { signalled: true, reason: `Aborted OpenRouter request ${handle.session_id}` };
  }

  dispose(): void {
    for (const ctrl of this.activeControllers.values()) {
      ctrl.abort();
    }
    this.activeControllers.clear();
  }
}
