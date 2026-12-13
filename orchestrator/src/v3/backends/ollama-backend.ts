/**
 * Local Ollama OrchestratorBackend (api_runtime).
 *
 * One completion per execute(). Tool calls are returned to the Core tool loop.
 * This backend does not run tools and does not call a paid provider.
 */

import { randomUUID } from "node:crypto";
import type {
  BackendCapabilities,
  BackendExecutionRequest,
  BackendExecutionResult,
  BackendHealthResult,
  BackendModelDiscoveryResult,
  BackendModelValidationResult,
  BackendToolCall,
  OrchestratorBackend,
} from "./types.js";

export interface OllamaBackendOptions {
  baseUrl?: string;
  defaultModel?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}

function rootUrl(opts: OllamaBackendOptions): string {
  const env = opts.env ?? process.env;
  return (opts.baseUrl || env.OLLAMA_HOST || env.EVOLVELOOP_OLLAMA_URL || "http://127.0.0.1:11434").replace(
    /\/$/,
    "",
  );
}

function configuredModel(opts: OllamaBackendOptions): string {
  const env = opts.env ?? process.env;
  return (opts.defaultModel || env.EVOLVELOOP_OLLAMA_MODEL || env.OLLAMA_MODEL || "qwen3:8b").trim();
}

function argumentsRaw(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") return JSON.stringify(value);
  return "{}";
}

export class OllamaOrchestratorBackend implements OrchestratorBackend {
  readonly id = "ollama" as const;
  readonly display_name = "Ollama";
  readonly execution_kind = "api_runtime" as const;

  private readonly baseUrl: string;
  private readonly defaultModel: string;
  private readonly defaultTimeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly activeControllers = new Map<string, AbortController>();

  constructor(opts: OllamaBackendOptions = {}) {
    this.baseUrl = rootUrl(opts);
    this.defaultModel = configuredModel(opts);
    this.defaultTimeoutMs = opts.timeoutMs ?? 120_000;
    this.fetchFn = opts.fetchImpl ?? fetch;
  }

  getCapabilities(): BackendCapabilities {
    return {
      model_selection: {
        support: "supported",
        notes: "The configured model id is sent on POST /api/chat. Another installed model is not substituted.",
      },
      model_discovery: {
        support: "supported",
        notes: "GET /api/tags lists local models.",
      },
      health_check: {
        support: "supported",
        notes: "GET /api/tags must include the configured model.",
      },
      streaming: {
        support: "unsupported",
        notes: "This backend requests a single JSON response.",
      },
      tool_calling: {
        support: "supported",
        notes: "execute() returns tool_calls and does not run them. The Core tool loop does.",
      },
      workspace_access: {
        support: "unsupported",
        notes: "Ollama does not receive the workspace. The Core tool broker does.",
      },
      execution: {
        support: "supported",
        notes: "In-process HTTP call to the local daemon.",
      },
      cancellation: {
        support: "supported",
        notes: "AbortController cancels the in-flight request.",
      },
      usage_tracking: {
        support: "partial",
        notes: "prompt_eval_count and eval_count are recorded. USD cost stays null because Ollama does not report a price.",
      },
      token_accounting: {
        support: "supported",
        notes: "Token counts use cost_provenance reported when Ollama sends them.",
      },
      authentication: {
        support: "unsupported",
        notes: "The local daemon is not called with an API key.",
      },
      session_management: {
        support: "supported",
        notes: "Each execute() is one stateless call. The Core owns the transcript.",
      },
    };
  }

  private async tags(): Promise<{ ok: true; names: string[] } | { ok: false; code: string; message: string }> {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4000);
      const res = await this.fetchFn(`${this.baseUrl}/api/tags`, { signal: ctrl.signal }).finally(() =>
        clearTimeout(timer),
      );
      if (!res.ok) return { ok: false, code: `HTTP_${res.status}`, message: `Ollama /api/tags failed with ${res.status}` };
      const body = (await res.json()) as { models?: Array<{ name?: string }> };
      const names = (body.models ?? []).map((row) => row.name).filter((name): name is string => Boolean(name));
      return { ok: true, names };
    } catch (err) {
      return { ok: false, code: "UNREACHABLE", message: err instanceof Error ? err.message : String(err) };
    }
  }

  async healthCheck(): Promise<BackendHealthResult> {
    const checked_at = new Date().toISOString();
    const limitations = [
      "Local Ollama only. This backend does not call OpenRouter.",
      "A missing configured model is a failure. No other pulled model is selected.",
    ];
    const listed = await this.tags();
    if (!listed.ok) {
      return {
        kind: "BackendHealthResult",
        backend_id: this.id,
        execution_kind: this.execution_kind,
        ok: false,
        code: listed.code,
        category: "unavailable",
        message: listed.message,
        remediation: "Start Ollama and pull the configured model.",
        base_url: this.baseUrl,
        checked_at,
        limitations,
      };
    }
    const want = this.defaultModel;
    const has = listed.names.includes(want);
    return {
      kind: "BackendHealthResult",
      backend_id: this.id,
      execution_kind: this.execution_kind,
      ok: has,
      code: has ? "OK" : "MODEL_MISSING",
      category: has ? "ok" : "config_error",
      message: has
        ? `Ollama ok; model=${want}`
        : `Configured model ${want} is not in Ollama tags`,
      remediation: has ? undefined : `Pull ${want} or set the model to one of: ${listed.names.slice(0, 8).join(", ")}`,
      base_url: this.baseUrl,
      checked_at,
      limitations,
    };
  }

  async discoverModels(): Promise<BackendModelDiscoveryResult> {
    const listed = await this.tags();
    if (!listed.ok) return { ok: false, models: [], source: "ollama:/api/tags", message: listed.message };
    return {
      ok: true,
      source: "ollama:/api/tags",
      models: listed.names.map((id) => ({ id, is_default: id === this.defaultModel })),
    };
  }

  async validateModel(modelId: string): Promise<BackendModelValidationResult> {
    const listed = await this.tags();
    if (!listed.ok) return { valid: false, reason: listed.message };
    return listed.names.includes(modelId)
      ? { valid: true, reason: "present in /api/tags" }
      : { valid: false, reason: `${modelId} is not pulled`, supported_models: listed.names };
  }

  async execute(req: BackendExecutionRequest): Promise<BackendExecutionResult> {
    const started = Date.now();
    const session_id = `ollama-${randomUUID()}`;
    const limitations = [
      "One completion. Tool calls are not executed here.",
      "cost_usd is null. Ollama does not report a price.",
    ];
    const model = (req.model || this.defaultModel).trim();
    const listed = await this.tags();
    if (!listed.ok || !listed.names.includes(model)) {
      return {
        kind: "BackendExecutionResult",
        backend_id: this.id,
        execution_kind: this.execution_kind,
        status: "blocked",
        code: !listed.ok ? listed.code : "MODEL_MISSING",
        error_category: !listed.ok ? "unavailable" : "config_error",
        message: !listed.ok ? listed.message : `Ollama has no model ${model}`,
        text: "",
        stdout: "",
        stderr: model,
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

    const messages: Array<Record<string, unknown>> = [];
    if (req.system_prompt) messages.push({ role: "system", content: req.system_prompt });
    if (req.messages && req.messages.length > 0) {
      for (const message of req.messages) {
        messages.push({
          role: message.role,
          content: message.content,
          ...(message.tool_call_id ? { tool_call_id: message.tool_call_id } : {}),
          ...(message.name ? { name: message.name } : {}),
        });
      }
    } else {
      messages.push({ role: "user", content: req.prompt });
    }
    const payload: Record<string, unknown> = {
      model,
      messages,
      stream: false,
      think: false,
    };
    if (req.tools && req.tools.length > 0) {
      payload.tools = req.tools.map((tool) => ({
        type: "function",
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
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
      const res = await this.fetchFn(`${this.baseUrl}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const errBody = (await res.text().catch(() => "")).slice(0, 200);
        return {
          kind: "BackendExecutionResult",
          backend_id: this.id,
          execution_kind: this.execution_kind,
          status: "failed",
          code: `HTTP_${res.status}`,
          error_category: res.status >= 500 ? "unavailable" : "execution_error",
          message: `Ollama chat failed (HTTP ${res.status}): ${errBody}`,
          text: "",
          stdout: "",
          stderr: errBody,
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
      const body = (await res.json()) as {
        model?: string;
        message?: {
          content?: string | null;
          tool_calls?: Array<{
            id?: string;
            function?: { name?: string; arguments?: unknown };
          }>;
        };
        prompt_eval_count?: number;
        eval_count?: number;
      };
      const text = body.message?.content ?? "";
      const tool_calls: BackendToolCall[] | undefined = Array.isArray(body.message?.tool_calls)
        ? body.message.tool_calls
            .filter((call) => typeof call?.function?.name === "string")
            .map((call, index) => ({
              id: call.id ?? `call-${index}`,
              name: call.function!.name!,
              arguments_raw: argumentsRaw(call.function?.arguments),
            }))
        : undefined;
      const tokens_in = typeof body.prompt_eval_count === "number" ? body.prompt_eval_count : null;
      const tokens_out = typeof body.eval_count === "number" ? body.eval_count : null;
      return {
        kind: "BackendExecutionResult",
        backend_id: this.id,
        execution_kind: this.execution_kind,
        status: "ok",
        code: "OK",
        message: "Ollama completion succeeded",
        text,
        stdout: text,
        stderr: "",
        exit_code: 0,
        duration_ms: Date.now() - started,
        model_requested: model,
        model_served: body.model ?? model,
        session_id,
        tokens_in,
        tokens_out,
        cost_usd: null,
        cost_provenance: tokens_in !== null || tokens_out !== null ? "reported" : "UNAVAILABLE",
        ...(tool_calls && tool_calls.length > 0 ? { tool_calls } : {}),
        limitations,
        evidence_meta: {
          base_url: this.baseUrl,
          model_requested: model,
          model_served: body.model ?? model,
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
          message: "Ollama request cancelled",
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
        message: timedOut ? `Ollama request timed out after ${timeoutMs}ms` : err instanceof Error ? err.message : String(err),
        text: "",
        stdout: "",
        stderr: timedOut ? "timeout" : "connection",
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

  cancel(handle: { pid?: number; session_id?: string }): { signalled: boolean; reason: string } {
    const ctrl = handle.session_id ? this.activeControllers.get(handle.session_id) : undefined;
    if (!ctrl) return { signalled: false, reason: "no in-flight request for that session" };
    ctrl.abort();
    return { signalled: true, reason: "aborted" };
  }
}
