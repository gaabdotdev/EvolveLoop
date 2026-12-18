/**
 * Optional live Chat completion via Ollama (local). Fail-soft to stub.
 */

export interface ChatCompletionRequest {
  system: string;
  messages: Array<{ role: "user" | "assistant" | "system"; content: string }>;
  model?: string;
  baseUrl?: string;
  timeoutMs?: number;
}

export interface ChatCompletionResult {
  ok: boolean;
  text: string;
  model?: string;
  kind: "ollama" | "stub" | "error";
  input_tokens?: number | null;
  output_tokens?: number | null;
}

export async function completeChat(
  req: ChatCompletionRequest,
): Promise<ChatCompletionResult> {
  const base = (req.baseUrl ?? process.env.OLLAMA_HOST ?? "http://127.0.0.1:11434").replace(
    /\/$/,
    "",
  );
  const model = req.model ?? process.env.EVOLVELOOP_CHAT_MODEL ?? "qwen3:8b";
  const timeoutMs = req.timeoutMs ?? 60_000;

  const prompt = [
    req.system,
    "",
    ...req.messages.map((m) => `${m.role.toUpperCase()}: ${m.content}`),
    "ASSISTANT:",
  ].join("\n");

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(`${base}/api/generate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, prompt, stream: false }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      return {
        ok: false,
        text: `Chat provider HTTP ${res.status}`,
        kind: "error",
        model,
      };
    }
    const data = (await res.json()) as {
      response?: string;
      prompt_eval_count?: number;
      eval_count?: number;
    };
    const text = (data.response ?? "").trim();
    if (!text) {
      return { ok: false, text: "(resposta vazia)", kind: "error", model };
    }
    return {
      ok: true,
      text,
      model,
      kind: "ollama",
      input_tokens: data.prompt_eval_count ?? null,
      output_tokens: data.eval_count ?? null,
    };
  } catch (err) {
    return {
      ok: false,
      text: err instanceof Error ? err.message : String(err),
      kind: "error",
      model,
    };
  }
}
