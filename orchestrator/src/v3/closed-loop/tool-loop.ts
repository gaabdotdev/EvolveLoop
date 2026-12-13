/**
 * Native tool loop. Each model turn goes through GlobalTokenEconomyGateway.
 * Incomplete arguments are not executed. Harness backends do not use this loop.
 */

import { authorize, type AuthorityContext } from "../../authority/capability-authority.js";
import type {
  BackendExecutionRequest,
  BackendExecutionResult,
  BackendToolCall,
} from "../backends/types.js";
import {
  GlobalTokenEconomyGateway,
  HierarchicalBudgetPool,
  HybridModelRouter,
  type GlobalTokenLedgerEntry,
  type ModelCandidate,
  type V62AgentRole,
} from "../token-economy/v62/index.js";
import { appendLoopEvent } from "./history.js";

export interface NativeTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  capability: string;
  permissions?: {
    filesystem?: "none" | "read" | "write";
    network?: boolean;
    shell?: boolean;
  };
  execute: (
    args: Record<string, unknown>,
    ctx: { workspace: string },
  ) => Promise<string>;
}

export interface ToolTraceEntry {
  id: string;
  name: string;
  status: "executed" | "rejected" | "invalid_arguments";
  reason: string;
}

export interface ToolLoopResult extends BackendExecutionResult {
  iterations: number;
  tool_trace: ToolTraceEntry[];
  gateway_calls: number;
}

function sumOrNull(values: Array<number | null>): number | null {
  if (values.some((value) => value === null)) return null;
  return values.reduce<number>((total, value) => total + (value ?? 0), 0);
}

function parseArgs(raw: string): { ok: true; value: Record<string, unknown> } | { ok: false } {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.endsWith(",") || /[{[]\s*$/.test(trimmed)) return { ok: false };
  try {
    const value = JSON.parse(trimmed) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false };
    return { ok: true, value: value as Record<string, unknown> };
  } catch {
    return { ok: false };
  }
}

export async function runNativeToolLoop(opts: {
  request: BackendExecutionRequest;
  complete: (req: BackendExecutionRequest) => Promise<BackendExecutionResult>;
  tools: NativeTool[];
  workspace: string;
  model_id: string;
  provider_id: string;
  max_iterations?: number;
  allow_parallel?: boolean;
  authority?: AuthorityContext;
  role?: V62AgentRole;
  session_id?: string;
  run_id?: string;
  /** Shared run budget. Omitted: a local pool with the 15% verification reserve. */
  budget_pool?: HierarchicalBudgetPool;
  /** Shared ledger for this run. Omitted: the gateway keeps a private ledger. */
  ledger?: GlobalTokenLedgerEntry[];
  model?: ModelCandidate;
  local_first?: boolean;
  bypass_cache?: boolean;
  scope_id?: string;
}): Promise<ToolLoopResult> {
  const maxIterations = opts.max_iterations ?? 4;
  const role = opts.role ?? "worker";
  const authority: AuthorityContext = {
    workspaceRoot: opts.workspace,
    allowShell: false,
    allowWrite: false,
    allowNetwork: false,
    confirmed: true,
    ...opts.authority,
  };
  const traces: ToolTraceEntry[] = [];
  const tokenIns: Array<number | null> = [];
  const tokenOuts: Array<number | null> = [];
  let gatewayCalls = 0;
  let last: BackendExecutionResult | undefined;
  let messages = opts.request.messages ? [...opts.request.messages] : undefined;
  let prompt = opts.request.prompt;

  const localProvider = opts.provider_id === "ollama" || opts.model?.location === "local";
  const priceKnown = opts.model?.price_known ?? localProvider;
  const model: ModelCandidate = {
    model_id: opts.model?.model_id || opts.model_id || "configured",
    provider_id: opts.model?.provider_id || opts.provider_id,
    location: opts.model?.location ?? (localProvider ? "local" : "cloud"),
    version: opts.model?.version ?? "runtime",
    cost_per_1k_input_usd: opts.model?.cost_per_1k_input_usd ?? 0,
    cost_per_1k_output_usd: opts.model?.cost_per_1k_output_usd ?? 0,
    max_context_tokens: opts.model?.max_context_tokens ?? 200_000,
    supported_roles: opts.model?.supported_roles ?? [role, "worker", "recovery", "verifier"],
    available: opts.model?.available ?? true,
    price_known: priceKnown,
  };
  const pool =
    opts.budget_pool ??
    new HierarchicalBudgetPool(opts.request.work_id || "run", {
      max_tokens: 200_000,
      verification_reserve_ratio: 0.15,
    });
  let scopeId = opts.scope_id ?? pool.getRunScopeId();
  if (!opts.scope_id && role !== "orchestrator") {
    const childId = `${pool.getRunScopeId()}:${role}:${opts.session_id ?? "session"}`;
    if (!pool.hasScope(childId)) {
      pool.allocateChild({
        scope_id: childId,
        parent_scope_id: pool.getRunScopeId(),
        role,
        requested_limits: { max_tokens: model.max_context_tokens },
      });
    }
    scopeId = childId;
  }
  const gateway = new GlobalTokenEconomyGateway({
    run_id: opts.request.work_id || "run",
    budget_pool: pool,
    ledger: opts.ledger,
    router: new HybridModelRouter([model]),
    executor: async () => {
      const request: BackendExecutionRequest = {
        ...opts.request,
        prompt,
        ...(messages ? { messages } : {}),
        ...(opts.tools.length > 0
          ? {
              tools: opts.tools.map((tool) => ({
                name: tool.name,
                description: tool.description,
                parameters: tool.parameters,
              })),
            }
          : {}),
      };
      const result = await opts.complete(request);
      last = result;
      const reported = result.tokens_in !== null && result.tokens_out !== null;
      return {
        output: result.text,
        ...(reported
          ? {
              usage: {
                input_tokens: result.tokens_in ?? undefined,
                output_tokens: result.tokens_out ?? undefined,
                cost_usd: result.cost_usd ?? undefined,
                provenance: "reported" as const,
              },
            }
          : { usage: { provenance: "unavailable" as const } }),
        ...(result.tool_calls ? { tool_calls: result.tool_calls } : {}),
      };
    },
  });

  for (let iteration = 1; iteration <= maxIterations; iteration += 1) {
    const invoked = await gateway.invoke({
      scope_id: scopeId,
      role,
      category: role === "recovery" ? "debugging" : role === "verifier" ? "verification" : "simple_edit",
      requested_level: "L2",
      local_first: opts.local_first ?? model.location === "local",
      bypass_cache: opts.bypass_cache ?? opts.tools.length > 0,
      items: [
        {
          id: `turn-${iteration}`,
          kind: "goal",
          level: "L2",
          trust: "authoritative",
          content: prompt,
        },
      ],
    });
    gatewayCalls += 1;
    if (!invoked.ok || !last) {
      return {
        kind: "BackendExecutionResult",
        backend_id: opts.provider_id as BackendExecutionResult["backend_id"],
        execution_kind: "api_runtime",
        status: "blocked",
        code: "GATEWAY_BLOCKED",
        message: invoked.block_reason ?? "gateway blocked the inference",
        text: "",
        stdout: "",
        stderr: invoked.block_reason ?? "",
        exit_code: null,
        duration_ms: 0,
        tokens_in: null,
        tokens_out: null,
        cost_usd: null,
        cost_provenance: "UNAVAILABLE",
        limitations: ["inference did not leave the token gateway"],
        iterations: iteration,
        tool_trace: traces,
        gateway_calls: gatewayCalls,
      };
    }
    tokenIns.push(last.tokens_in);
    tokenOuts.push(last.tokens_out);
    const calls = invoked.tool_calls ?? [];
    if (calls.length === 0 || last.status !== "ok") {
      return {
        ...last,
        tokens_in: sumOrNull(tokenIns),
        tokens_out: sumOrNull(tokenOuts),
        iterations: iteration,
        tool_trace: traces,
        gateway_calls: gatewayCalls,
      };
    }

    const toolResults: Array<{ id: string; name: string; content: string }> = [];
    const noteTool = (name: string, status: string, summary: string) => {
      try {
        appendLoopEvent(opts.workspace, {
          type: status === "executed" ? "agent.tool.completed" : "agent.tool.failed",
          summary,
          session_id: opts.session_id,
          run_id: opts.run_id ?? opts.request.work_id,
          metadata: { provenance: "native_event", tool: name, status },
        });
      } catch {
        // History must not decide whether the tool ran.
      }
    };

    const runOne = async (call: BackendToolCall) => {
      const tool = opts.tools.find((candidate) => candidate.name === call.name);
      if (!tool) {
        traces.push({
          id: call.id,
          name: call.name,
          status: "rejected",
          reason: "tool_not_registered",
        });
        noteTool(call.name, "rejected", `Tool ${call.name} is not registered`);
        toolResults.push({
          id: call.id,
          name: call.name,
          content: "rejected: tool is not registered with the Core",
        });
        return;
      }
      const parsed = parseArgs(call.arguments_raw);
      if (!parsed.ok) {
        traces.push({
          id: call.id,
          name: call.name,
          status: "invalid_arguments",
          reason: "incomplete_or_invalid_json",
        });
        noteTool(call.name, "invalid_arguments", `Tool ${call.name} received incomplete arguments`);
        toolResults.push({
          id: call.id,
          name: call.name,
          content: "rejected: arguments are incomplete or not a JSON object. Not executed.",
        });
        return;
      }
      const decision = authorize({
        capability: tool.capability,
        permissions: tool.permissions,
        context: authority,
        targetPath:
          typeof parsed.value.path === "string" ? parsed.value.path : undefined,
      });
      if (decision.decision !== "allow") {
        traces.push({
          id: call.id,
          name: call.name,
          status: "rejected",
          reason: decision.reason,
        });
        noteTool(call.name, "rejected", `Tool ${call.name} denied: ${decision.reason}`);
        toolResults.push({
          id: call.id,
          name: call.name,
          content: `rejected by Capability Authority: ${decision.reason}`,
        });
        return;
      }
      const output = await tool.execute(parsed.value, { workspace: opts.workspace });
      traces.push({ id: call.id, name: call.name, status: "executed", reason: "allow" });
      noteTool(call.name, "executed", `Tool ${call.name} executed by the Core`);
      toolResults.push({ id: call.id, name: call.name, content: output });
    };

    if (opts.allow_parallel) {
      await Promise.all(calls.map((call) => runOne(call)));
    } else {
      for (const call of calls) await runOne(call);
    }

    const transcript = toolResults
      .map((result) => `tool ${result.name} (${result.id}): ${result.content}`)
      .join("\n");
    prompt = `${opts.request.prompt}\n\nTool results:\n${transcript}\n\nContinue from these results. Do not repeat a rejected call.`;
    messages = [
      { role: "user", content: opts.request.prompt },
      {
        role: "assistant",
        content: last.text,
      },
      { role: "user", content: transcript },
    ];
    last = undefined;
  }

  const exhausted = tokenIns.length > 0;
  return {
    kind: "BackendExecutionResult",
    backend_id: last?.backend_id ?? "openrouter",
    execution_kind: "api_runtime",
    status: "failed",
    code: "TOOL_LOOP_LIMIT",
    error_category: "execution_error",
    message: `Tool loop stopped after ${maxIterations} iterations`,
    text: "",
    stdout: "",
    stderr: "iteration limit",
    exit_code: null,
    duration_ms: 0,
    tokens_in: exhausted ? sumOrNull(tokenIns) : null,
    tokens_out: exhausted ? sumOrNull(tokenOuts) : null,
    cost_usd: null,
    cost_provenance: "UNAVAILABLE",
    limitations: ["iteration limit reached before a final answer"],
    iterations: maxIterations,
    tool_trace: traces,
    gateway_calls: gatewayCalls,
  };
}
