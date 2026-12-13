/**
 * Independent verifier session. It receives a bounded package and returns a
 * structured verdict. It does not receive write tools and it does not accept
 * the delivery. The Core does that.
 */

import { OllamaModelProvider } from "../model-providers/ollama.js";
import {
  GlobalTokenEconomyGateway,
  HierarchicalBudgetPool,
  HybridModelRouter,
  type GlobalTokenLedgerEntry,
  type ModelCandidate,
} from "../token-economy/v62/index.js";

export type VerifierVerdictName = "PASS" | "FAIL" | "INCONCLUSIVE";

export interface VerifierVerdict {
  task_id: string;
  verdict: VerifierVerdictName;
  findings: string[];
  acceptance_checks: Array<{ id: string; met: boolean; note?: string }>;
  evidence_refs: string[];
  unsupported_claims: string[];
  model_id?: string;
  provider_id?: string;
  session_id: string;
  limitation?: string;
}

export interface VerifierPackage {
  task_id: string;
  objective: string;
  criteria: string[];
  diff_excerpt: string;
  test_results: string;
  evidence_refs: string[];
  constraints: string[];
  worker_session_id: string;
  verifier_session_id: string;
  worker_model?: string;
}

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string").slice(0, 20);
}

export function buildVerifierPrompt(input: VerifierPackage): string {
  return [
    "You are an independent EvolveLoop verifier.",
    "You are read-only. Do not modify the implementation. Do not approve your own work.",
    "The Core accepts or rejects the delivery. You only return a verdict.",
    `Verifier session: ${input.verifier_session_id}`,
    `Worker session (different): ${input.worker_session_id}`,
    input.worker_model
      ? `Worker model: ${input.worker_model}. If you are the same model, say so in limitation and still judge the evidence.`
      : "Worker model: unrecorded.",
    `Task: ${input.task_id}`,
    `Objective: ${input.objective}`,
    "Criteria:",
    ...input.criteria.slice(0, 12).map((item) => `- ${item}`),
    "Constraints:",
    ...input.constraints.slice(0, 12).map((item) => `- ${item}`),
    `Diff excerpt: ${input.diff_excerpt || "(none)"}`,
    `Test results: ${input.test_results || "(none)"}`,
    `Evidence refs: ${input.evidence_refs.join(", ") || "(none)"}`,
    "Decision rules:",
    "- If every listed test exit is 0 and the criteria are met by the evidence, verdict MUST be PASS.",
    "- If any listed test exit is non-zero, verdict MUST be FAIL.",
    "- Use INCONCLUSIVE only when test results or criteria evidence are missing.",
    "Reply with one JSON object and no other text:",
    '{"task_id":"...","verdict":"PASS|FAIL|INCONCLUSIVE","findings":[],"acceptance_checks":[{"id":"...","met":true}],"evidence_refs":[],"unsupported_claims":[]}',
  ].join("\n");
}

export function parseVerifierVerdict(text: string, taskId: string, sessionId: string): VerifierVerdict {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  const base = (): VerifierVerdict => ({
    task_id: taskId,
    verdict: "INCONCLUSIVE",
    findings: [],
    acceptance_checks: [],
    evidence_refs: [],
    unsupported_claims: ["verifier output was not the required JSON object"],
    session_id: sessionId,
  });
  if (start < 0 || end <= start) return base();
  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    const rawVerdict = parsed.verdict ?? parsed.status;
    const verdict = typeof rawVerdict === "string" ? rawVerdict.toUpperCase() : rawVerdict;
    const name: VerifierVerdictName =
      verdict === "PASS" || verdict === "FAIL" || verdict === "INCONCLUSIVE" ? verdict : "INCONCLUSIVE";
    const checks = Array.isArray(parsed.acceptance_checks)
      ? parsed.acceptance_checks
          .filter((item): item is { id?: unknown; met?: unknown; note?: unknown } => !!item && typeof item === "object")
          .slice(0, 20)
          .map((item) => ({
            id: typeof item.id === "string" ? item.id : "check",
            met: item.met === true,
            ...(typeof item.note === "string" ? { note: item.note } : {}),
          }))
      : [];
    return {
      task_id: typeof parsed.task_id === "string" ? parsed.task_id : taskId,
      verdict: name,
      findings: asStringList(parsed.findings),
      acceptance_checks: checks,
      evidence_refs: asStringList(parsed.evidence_refs),
      unsupported_claims:
        name === "INCONCLUSIVE" && verdict !== "INCONCLUSIVE"
          ? ["verdict was not PASS, FAIL, or INCONCLUSIVE"]
          : asStringList(parsed.unsupported_claims),
      session_id: sessionId,
    };
  } catch {
    return base();
  }
}

export async function dispatchAiVerifier(opts: {
  pkg: VerifierPackage;
  complete: (prompt: string) => Promise<{
    text: string;
    model_id?: string;
    provider_id?: string;
    unavailable?: boolean;
  }>;
}): Promise<VerifierVerdict> {
  if (opts.pkg.verifier_session_id === opts.pkg.worker_session_id) {
    return {
      task_id: opts.pkg.task_id,
      verdict: "INCONCLUSIVE",
      findings: ["verifier session matched the worker session"],
      acceptance_checks: [],
      evidence_refs: [],
      unsupported_claims: [],
      session_id: opts.pkg.verifier_session_id,
      limitation: "session_not_independent",
    };
  }
  const prompt = buildVerifierPrompt(opts.pkg);
  let result: { text: string; model_id?: string; provider_id?: string; unavailable?: boolean };
  try {
    result = await opts.complete(prompt);
  } catch (err) {
    return {
      task_id: opts.pkg.task_id,
      verdict: "INCONCLUSIVE",
      findings: [err instanceof Error ? err.message : String(err)],
      acceptance_checks: [],
      evidence_refs: [],
      unsupported_claims: [],
      session_id: opts.pkg.verifier_session_id,
      limitation: "provider_unavailable",
    };
  }
  if (result.unavailable || !result.text.trim()) {
    return {
      task_id: opts.pkg.task_id,
      verdict: "INCONCLUSIVE",
      findings: ["verifier provider returned no text"],
      acceptance_checks: [],
      evidence_refs: [],
      unsupported_claims: [],
      session_id: opts.pkg.verifier_session_id,
      model_id: result.model_id,
      provider_id: result.provider_id,
      limitation: "provider_unavailable",
    };
  }
  const verdict = parseVerifierVerdict(result.text, opts.pkg.task_id, opts.pkg.verifier_session_id);
  verdict.model_id = result.model_id;
  verdict.provider_id = result.provider_id;
  if (result.model_id && opts.pkg.worker_model && result.model_id === opts.pkg.worker_model) {
    verdict.limitation = verdict.limitation ?? "same_model_independent_session";
  }
  return verdict;
}

/** Local Ollama completion through the shared run gateway. No write tools are sent. */
export async function completeWithLocalVerifier(opts: {
  prompt: string;
  pool: HierarchicalBudgetPool;
  ledger: GlobalTokenLedgerEntry[];
  runId: string;
  scopeId: string;
}): Promise<{ text: string; model_id?: string; provider_id?: string; unavailable?: boolean }> {
  const provider = new OllamaModelProvider();
  const model: ModelCandidate = {
    model_id: process.env.EVOLVELOOP_OLLAMA_MODEL || process.env.OLLAMA_MODEL || "qwen3:8b",
    provider_id: "ollama",
    location: "local",
    version: "runtime",
    cost_per_1k_input_usd: 0,
    cost_per_1k_output_usd: 0,
    max_context_tokens: 32_000,
    supported_roles: ["verifier", "worker", "recovery"],
    available: true,
    price_known: true,
  };
  const gateway = new GlobalTokenEconomyGateway({
    run_id: opts.runId,
    budget_pool: opts.pool,
    ledger: opts.ledger,
    router: new HybridModelRouter([model]),
    executor: async () => {
      const result = await provider.invoke({ prompt: opts.prompt, model: model.model_id, timeout_ms: 90_000 });
      if (result.status !== "ok") {
        return { output: "", usage: { provenance: "unavailable" as const } };
      }
      const reported = result.tokens_in != null && result.tokens_out != null;
      return {
        output: result.text ?? "",
        ...(reported
          ? {
              usage: {
                input_tokens: result.tokens_in ?? undefined,
                output_tokens: result.tokens_out ?? undefined,
                provenance: "reported" as const,
              },
            }
          : { usage: { provenance: "unavailable" as const } }),
      };
    },
  });
  const invoked = await gateway.invoke({
    scope_id: opts.scopeId,
    role: "verifier",
    category: "verification",
    local_first: true,
    bypass_cache: false,
    items: [
      {
        id: "verifier",
        kind: "goal",
        level: "L2",
        trust: "authoritative",
        content: opts.prompt,
      },
    ],
  });
  if (!invoked.ok) {
    return { text: "", unavailable: true, provider_id: "ollama", model_id: model.model_id };
  }
  return {
    text: invoked.output,
    provider_id: "ollama",
    model_id: model.model_id,
    unavailable: !invoked.output.trim(),
  };
}
