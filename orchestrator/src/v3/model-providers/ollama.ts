/**
 * Local Ollama ModelProvider — healthCheck hits /api/tags; invoke uses /api/generate.
 */

import type {
  ModelHealth,
  ModelInvokeRequest,
  ModelInvokeResult,
  ModelProvider,
} from "./types.js";

function baseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.OLLAMA_HOST || env.EVOLVELOOP_OLLAMA_URL || "http://127.0.0.1:11434").replace(
    /\/$/,
    "",
  );
}

function defaultModel(env: NodeJS.ProcessEnv = process.env): string {
  return env.EVOLVELOOP_OLLAMA_MODEL || env.OLLAMA_MODEL || "bonsai-64k:latest";
}

export class OllamaModelProvider implements ModelProvider {
  readonly provider_id = "ollama";
  readonly locality = "local" as const;

  constructor(
    private readonly opts?: { baseUrl?: string; model?: string; timeoutMs?: number },
  ) {}

  private url(): string {
    return this.opts?.baseUrl ?? baseUrl();
  }

  async healthCheck(): Promise<ModelHealth> {
    const checked_at = new Date().toISOString();
    const base_url = this.url();
    const limitations = [
      "Local Ollama only — no FreeLLMAPI gateway",
      "Availability is probed via GET /api/tags",
    ];
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), this.opts?.timeoutMs ?? 4000);
      const res = await fetch(`${base_url}/api/tags`, { signal: ctrl.signal }).finally(() =>
        clearTimeout(t),
      );
      if (!res.ok) {
        return {
          kind: "ModelHealth",
          provider_id: this.provider_id,
          ok: false,
          code: `HTTP_${res.status}`,
          message: `Ollama /api/tags failed with ${res.status}`,
          base_url,
          checked_at,
          limitations,
        };
      }
      const body = (await res.json()) as { models?: Array<{ name?: string }> };
      const names = (body.models ?? []).map((m) => m.name).filter(Boolean) as string[];
      const want = this.opts?.model ?? defaultModel();
      const has = names.includes(want) || names.some((n) => n.startsWith(want.split(":")[0]!));
      return {
        kind: "ModelHealth",
        provider_id: this.provider_id,
        ok: names.length > 0,
        code: names.length > 0 ? (has ? "OK" : "OK_MODEL_FALLBACK") : "NO_MODELS",
        message:
          names.length === 0
            ? "Ollama reachable but no models pulled"
            : has
              ? `Ollama ok; model=${want}`
              : `Ollama ok; preferred model ${want} missing; available=${names.slice(0, 5).join(",")}`,
        model: has ? want : names[0],
        base_url,
        checked_at,
        limitations,
      };
    } catch (err) {
      return {
        kind: "ModelHealth",
        provider_id: this.provider_id,
        ok: false,
        code: "UNREACHABLE",
        message: err instanceof Error ? err.message : String(err),
        base_url,
        checked_at,
        limitations,
      };
    }
  }

  async invoke(req: ModelInvokeRequest): Promise<ModelInvokeResult> {
    const health = await this.healthCheck();
    if (!health.ok) {
      return {
        kind: "ModelInvokeResult",
        provider_id: this.provider_id,
        status: "blocked",
        code: health.code,
        message: health.message,
        cost_provenance: "UNAVAILABLE",
        limitations: health.limitations,
      };
    }
    const model = req.model || health.model || defaultModel();
    const envTimeout = Number(process.env.EVOLVELOOP_LLM_TIMEOUT_MS);
    const timeoutMs =
      req.timeout_ms ??
      (Number.isFinite(envTimeout) && envTimeout >= 1_000 ? envTimeout : 180_000);
    const started = Date.now();
    const endpoint = `${this.url()}/api/generate`;
    const isQwen3 = /^qwen3/i.test(model);
    const envNumCtx = Number(process.env.EVOLVELOOP_OLLAMA_NUM_CTX);
    const numCtx = Number.isFinite(envNumCtx) && envNumCtx >= 2048 ? envNumCtx : 16384;
    const payload: Record<string, unknown> = {
      model,
      prompt: req.prompt,
      stream: true,
      options: { num_ctx: numCtx, num_predict: 2048 },
    };
    if (isQwen3 && process.env.EVOLVELOOP_OLLAMA_THINK !== "true") {
      payload.think = false;
    }

    const ctrl = new AbortController();
    let inactivityTimer: ReturnType<typeof setTimeout> | undefined;
    const armInactivity = () => {
      if (inactivityTimer) clearTimeout(inactivityTimer);
      inactivityTimer = setTimeout(() => ctrl.abort(), timeoutMs);
    };
    try {
      armInactivity();
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        if (inactivityTimer) clearTimeout(inactivityTimer);
        return {
          kind: "ModelInvokeResult",
          provider_id: this.provider_id,
          status: "failed",
          code: `HTTP_${res.status}`,
          message: await res.text(),
          model,
          latency_ms: Date.now() - started,
          cost_provenance: "UNAVAILABLE",
          limitations: health.limitations,
        };
      }

      let fullText = "";
      let promptEvalCount: number | null = null;
      let evalCount: number | null = null;

      if (res.body && typeof res.body.getReader === "function") {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          armInactivity();
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
              const chunk = JSON.parse(trimmed) as {
                response?: string;
                prompt_eval_count?: number;
                eval_count?: number;
              };
              if (chunk.response) fullText += chunk.response;
              if (chunk.prompt_eval_count != null) promptEvalCount = chunk.prompt_eval_count;
              if (chunk.eval_count != null) evalCount = chunk.eval_count;
            } catch {
              /* ignore partial ndjson line */
            }
          }
        }
        if (buffer.trim()) {
          try {
            const tail = JSON.parse(buffer.trim()) as {
              response?: string;
              prompt_eval_count?: number;
              eval_count?: number;
            };
            if (tail.response) fullText += tail.response;
            if (tail.prompt_eval_count != null) promptEvalCount = tail.prompt_eval_count;
            if (tail.eval_count != null) evalCount = tail.eval_count;
          } catch {
            /* ignore */
          }
        }
      } else {
        const body = (await res.json()) as {
          response?: string;
          prompt_eval_count?: number;
          eval_count?: number;
        };
        fullText = body.response ?? "";
        promptEvalCount = body.prompt_eval_count ?? null;
        evalCount = body.eval_count ?? null;
      }
      if (inactivityTimer) clearTimeout(inactivityTimer);

      return {
        kind: "ModelInvokeResult",
        provider_id: this.provider_id,
        status: "ok",
        code: "OK",
        message: "ollama generate ok",
        model,
        text: fullText,
        latency_ms: Date.now() - started,
        tokens_in: promptEvalCount,
        tokens_out: evalCount,
        cost_usd: null,
        cost_provenance:
          promptEvalCount != null || evalCount != null ? "reported" : "UNAVAILABLE",
        limitations: health.limitations,
      };
    } catch (err) {
      if (inactivityTimer) clearTimeout(inactivityTimer);
      const name = err instanceof Error ? err.name : "";
      const rawMsg = err instanceof Error ? err.message : String(err);
      const isTimeout =
        name === "AbortError" ||
        name === "TimeoutError" ||
        /aborted|timeout/i.test(rawMsg);
      return {
        kind: "ModelInvokeResult",
        provider_id: this.provider_id,
        status: "failed",
        code: isTimeout ? "TIMEOUT" : "INVOKE_ERROR",
        message: isTimeout
          ? `${this.provider_id} (${model}) em ${this.url()} excedeu timeout de ${timeoutMs}ms`
          : rawMsg,
        model,
        latency_ms: Date.now() - started,
        cost_provenance: "UNAVAILABLE",
        limitations: health.limitations,
      };
    }
  }
}
