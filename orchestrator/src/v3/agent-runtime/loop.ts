/**
 * V5.1 M05 — Native Agent Runtime Execution Loop.
 * Ciclo controlado, observável, limitado e recuperável de raciocínio e ação agêntica.
 */

import { authorizeInvoke } from "../governance-foundation/authorize-invoke.js";
import type {
  AgentRuntimeOptions,
  AgentLoopResult,
  AgentStepRecord,
} from "./types.js";
import {
  DEFAULT_CONTROL_LIMITS,
  checkIterationLimit,
  checkToolCallLimit,
  checkTimeout,
  checkTokenLimit,
  detectConsecutiveNoops,
  detectRepetitiveLoop,
} from "./controls.js";
import { resolveModelProvider } from "./provider-binding.js";
import { assemblePrompt, parseActionResponse } from "./context.js";

function resolveLlmTurnTimeoutMs(): number {
  const raw = Number(process.env.EVOLVELOOP_LLM_TIMEOUT_MS);
  if (Number.isFinite(raw) && raw >= 1_000) return raw;
  return 180_000;
}

export class NativeAgentRuntime {
  /**
   * Executa uma Task agêntica de ponta a ponta usando ModelProvider nativo
   * e ferramentas autorizadas pelo Policy Engine.
   */
  async executeTask(
    taskDescription: string,
    options: AgentRuntimeOptions,
  ): Promise<AgentLoopResult> {
    const startTime = Date.now();
    const attemptId = options.attempt_id || `att-${Date.now()}`;
    const maxIterations = options.max_iterations ?? DEFAULT_CONTROL_LIMITS.max_iterations;
    const maxToolCalls = options.max_tool_calls ?? DEFAULT_CONTROL_LIMITS.max_tool_calls;
    const maxTimeMs = options.max_time_ms ?? DEFAULT_CONTROL_LIMITS.max_time_ms;
    const maxTokens = options.max_tokens ?? DEFAULT_CONTROL_LIMITS.max_tokens;

    // 1. Resolução do Model Provider
    const providerRes = resolveModelProvider(options.model_provider);
    if (!providerRes.available || !providerRes.provider) {
      return {
        ok: false,
        status: "no_model_available",
        code: providerRes.code,
        message: providerRes.message,
        steps: [],
        total_iterations: 0,
        total_tool_calls: 0,
        total_tokens: 0,
        duration_ms: Date.now() - startTime,
        evidence: [],
        limitations: ["No ModelProvider bound for reasoning task"],
      };
    }

    const provider = providerRes.provider;
    const steps: AgentStepRecord[] = [];
    let totalToolCalls = 0;
    let totalTokens = 0;
    let totalTokensIn = 0;
    let totalTokensOut = 0;
    let lastModel = options.model;
    let currentIteration = 0;
    let correctiveTurns = 0;
    let dirtySinceLastVerify = false;
    let verifyGateRejections = 0;
    let lastSuccessfulVerify:
      | { command: string; exit_code: number; stdout_summary?: string }
      | undefined;

    // 2. Loop de raciocínio e ação
    while (true) {
      currentIteration++;
      const elapsedMs = Date.now() - startTime;

      // Check timeout
      if (checkTimeout(elapsedMs, maxTimeMs)) {
        return {
          ok: false,
          status: "timed_out",
          code: "EXECUTION_TIMED_OUT",
          message: `Execution timed out after ${elapsedMs}ms (limit: ${maxTimeMs}ms)`,
          steps,
          total_iterations: currentIteration - 1,
          total_tool_calls: totalToolCalls,
          total_tokens: totalTokens,
          tokens_in: totalTokensIn,
          tokens_out: totalTokensOut,
          model: lastModel,
          provider_id: provider.provider_id,
          duration_ms: elapsedMs,
          evidence: [],
          limitations: ["Task exceeded max_time_ms"],
        };
      }

      // Check iteration limit
      if (checkIterationLimit(currentIteration, maxIterations + 1)) {
        return {
          ok: false,
          status: "budget_exhausted",
          code: "MAX_ITERATIONS_EXCEEDED",
          message: `Exceeded maximum iterations limit (${maxIterations})`,
          steps,
          total_iterations: currentIteration - 1,
          total_tool_calls: totalToolCalls,
          total_tokens: totalTokens,
          tokens_in: totalTokensIn,
          tokens_out: totalTokensOut,
          model: lastModel,
          provider_id: provider.provider_id,
          duration_ms: elapsedMs,
          evidence: [],
          limitations: ["max_iterations limit reached"],
        };
      }

      // Check token budget
      if (checkTokenLimit(totalTokens, maxTokens)) {
        return {
          ok: false,
          status: "budget_exhausted",
          code: "TOKEN_BUDGET_EXHAUSTED",
          message: `Exceeded maximum token budget (${maxTokens})`,
          steps,
          total_iterations: currentIteration - 1,
          total_tool_calls: totalToolCalls,
          total_tokens: totalTokens,
          tokens_in: totalTokensIn,
          tokens_out: totalTokensOut,
          model: lastModel,
          provider_id: provider.provider_id,
          duration_ms: elapsedMs,
          evidence: [],
          limitations: ["max_tokens budget exhausted"],
        };
      }

      // Monta prompt com histórico e ferramentas
      const prompt = assemblePrompt({
        system_prompt: options.system_prompt,
        task_description: taskDescription,
        acceptance_criteria: options.acceptance_criteria,
        tools: options.tools,
        steps,
      });

      const stepStart = Date.now();

      const turnTimeoutMs = resolveLlmTurnTimeoutMs();
      const invokeTimeoutMs = Math.min(turnTimeoutMs, Math.max(1_000, maxTimeMs - elapsedMs));

      // Solicita inferência ao ModelProvider
      const invokeRes = await provider.invoke({
        prompt,
        model: options.model,
        timeout_ms: invokeTimeoutMs,
        work_id: options.work_id,
        task_id: options.task_id,
      });

      const stepTokensIn = invokeRes.tokens_in ?? 0;
      const stepTokensOut = invokeRes.tokens_out ?? 0;
      const stepTokens = stepTokensIn + stepTokensOut;
      totalTokensIn += stepTokensIn;
      totalTokensOut += stepTokensOut;
      totalTokens += stepTokens;
      if (invokeRes.model) lastModel = invokeRes.model;

      if (invokeRes.status !== "ok" || !invokeRes.text) {
        const msg = invokeRes.message || "Model provider failed during invocation";
        const isTimeout =
          invokeRes.code === "TIMEOUT" ||
          invokeRes.code === "TIMEOUT_MID_STREAM" ||
          /aborted|timeout/i.test(msg);
        const detailedMsg =
          isTimeout && !/timeout de \d+ms/i.test(msg)
            ? `${provider.provider_id} (${invokeRes.model || options.model || "default"}) excedeu timeout de ${invokeTimeoutMs}ms: ${msg}`
            : msg;
        return {
          ok: false,
          status: isTimeout ? "timed_out" : "failed",
          code: isTimeout ? "TIMEOUT" : invokeRes.code || "MODEL_INVOKE_FAILED",
          message: detailedMsg,
          steps,
          total_iterations: currentIteration,
          total_tool_calls: totalToolCalls,
          total_tokens: totalTokens,
          tokens_in: totalTokensIn,
          tokens_out: totalTokensOut,
          model: lastModel,
          provider_id: provider.provider_id,
          duration_ms: Date.now() - startTime,
          evidence: [],
          limitations: invokeRes.limitations || [],
        };
      }

      // Interpreta a resposta estruturada
      const lastRawOutput = invokeRes.text;
      const action = parseActionResponse(invokeRes.text);

      const stepRecord: AgentStepRecord = {
        step_number: currentIteration,
        thought: action.thought,
        action,
        duration_ms: Date.now() - stepStart,
        tokens_used: stepTokens,
        timestamp: new Date().toISOString(),
      };

      if (action.type === "final_answer") {
        const ans = (action.answer ?? "").trim();
        const looksLikeErrorOrJson = !ans || ans.startsWith("{") || /"error"\s*:/i.test(ans);
        if (
          options.tools &&
          options.tools.length > 0 &&
          totalToolCalls === 0 &&
          correctiveTurns < 2 &&
          looksLikeErrorOrJson
        ) {
          correctiveTurns++;
          stepRecord.observation = {
            error: "INVALID_ACTION_FORMAT",
            message: "Respond with a valid tool_call JSON using one of available_tools.",
            available_tools: options.tools.map((t) => t.name),
            example: {
              type: "tool_call",
              thought: "Inspect workspace files first",
              tool_name: options.tools[0]?.name ?? "list_files",
              tool_args: {},
            },
          };
          steps.push(stepRecord);
          options.onStep?.(stepRecord);
          continue;
        }
        const hasRunCommandTool = Boolean(
          options.tools?.some((t) => t.name === "run_command"),
        );
        if (dirtySinceLastVerify && verifyGateRejections < 2 && hasRunCommandTool) {
          verifyGateRejections++;
          stepRecord.observation = {
            error: "VERIFICATION_REQUIRED",
            message:
              "Files were modified without a subsequent passing run_command verification. 1) Ensure any new files are integrated/imported into the project flow and all requirements are met. 2) Execute run_command to validate the change before returning final_answer.",
          };
          steps.push(stepRecord);
          options.onStep?.(stepRecord);
          continue;
        }
        steps.push(stepRecord);
        options.onStep?.(stepRecord);
        return {
          ok: true,
          status: "succeeded",
          code: "COMPLETED",
          message: "Task completed successfully with final answer",
          output: action.answer,
          steps,
          total_iterations: currentIteration,
          total_tool_calls: totalToolCalls,
          total_tokens: totalTokens,
          tokens_in: totalTokensIn,
          tokens_out: totalTokensOut,
          model: lastModel,
          provider_id: provider.provider_id,
          verification: lastSuccessfulVerify,
          duration_ms: Date.now() - startTime,
          evidence: [{ name: "final_answer", content: action.answer }],
          limitations: [],
        };
      }

      if (action.type === "tool_call") {
        totalToolCalls++;
        if (checkToolCallLimit(totalToolCalls, maxToolCalls + 1)) {
          steps.push(stepRecord);
          return {
            ok: false,
            status: "budget_exhausted",
            code: "MAX_TOOL_CALLS_EXCEEDED",
            message: `Exceeded maximum tool calls limit (${maxToolCalls})`,
            steps,
            total_iterations: currentIteration,
            total_tool_calls: totalToolCalls,
            total_tokens: totalTokens,
            tokens_in: totalTokensIn,
            tokens_out: totalTokensOut,
            model: lastModel,
            provider_id: provider.provider_id,
            duration_ms: Date.now() - startTime,
            evidence: [],
            limitations: ["max_tool_calls limit reached"],
          };
        }

        const toolName = action.tool_name || "";
        const toolDef = (options.tools || []).find(
          (t) =>
            t.name === toolName ||
            t.aliases?.includes(toolName) ||
            t.action_id === toolName,
        );

        if (!toolDef) {
          stepRecord.observation = {
            error: `Tool '${toolName}' not found in registry`,
            available_tools: (options.tools || []).map((t) => t.name),
          };
        } else {
          // Checagem obrigatória no Policy Engine
          if (options.policy) {
            const auth = authorizeInvoke({
              action: toolDef.action_id,
              identity: {
                principal_id: options.principal_id || "agent",
                principal_kind: "agent",
              },
              work: {
                work_id: options.work_id,
                task_id: options.task_id,
                attempt_id: attemptId,
              },
              subject: { kind: "tool", id: toolDef.name },
              grant_source: "authority",
              policy: options.policy,
            });

            stepRecord.policy_verdict = auth.verdict;
            stepRecord.policy_reason = auth.reason;

            if (auth.verdict !== "allow") {
              stepRecord.observation = {
                error: "POLICY_DENIED",
                reason: auth.reason,
                action: toolDef.action_id,
              };
            } else {
              try {
                const obs = await toolDef.execute(action.tool_args || {}, {
                  work_id: options.work_id,
                  task_id: options.task_id,
                  attempt_id: attemptId,
                  principal_id: options.principal_id || "agent",
                });
                stepRecord.observation = obs;
              } catch (toolErr) {
                stepRecord.observation = {
                  error: "TOOL_EXECUTION_ERROR",
                  message: toolErr instanceof Error ? toolErr.message : String(toolErr),
                };
              }
            }
          } else {
            // Sem policy explícita
            try {
              const obs = await toolDef.execute(action.tool_args || {}, {
                work_id: options.work_id,
                task_id: options.task_id,
                attempt_id: attemptId,
                principal_id: options.principal_id || "agent",
              });
              stepRecord.observation = obs;
            } catch (toolErr) {
              stepRecord.observation = {
                error: "TOOL_EXECUTION_ERROR",
                message: toolErr instanceof Error ? toolErr.message : String(toolErr),
              };
            }
          }
        }

        steps.push(stepRecord);
        options.onStep?.(stepRecord);

        if (toolDef && stepRecord.observation && typeof stepRecord.observation === "object") {
          const obsObj = stepRecord.observation as Record<string, unknown>;
          if (!("error" in obsObj)) {
            if (toolDef.name === "write_file" || toolDef.name === "edit_file") {
              dirtySinceLastVerify = true;
            } else if (toolDef.name === "run_command" && obsObj.exitCode === 0) {
              dirtySinceLastVerify = false;
              lastSuccessfulVerify = {
                command: String(action.tool_args?.command ?? ""),
                exit_code: 0,
                stdout_summary: String(obsObj.stdout ?? "").trim().slice(0, 200),
              };
            }
          }
        }

        // Proteção contra loops repetitivos idênticos
        if (detectRepetitiveLoop(steps, 3)) {
          return {
            ok: false,
            status: "loop_detected",
            code: "REPETITIVE_TOOL_LOOP",
            message: `Repetitive tool call loop detected on '${toolName}'. Terminating.`,
            steps,
            total_iterations: currentIteration,
            total_tool_calls: totalToolCalls,
            total_tokens: totalTokens,
            duration_ms: Date.now() - startTime,
            evidence: [],
            limitations: ["Loop protection triggered"],
          };
        }
      } else {
        // noop or unknown: inject corrective feedback for up to 2 turns
        if (options.tools && options.tools.length > 0 && correctiveTurns < 2) {
          correctiveTurns++;
          stepRecord.observation = {
            error: "INVALID_ACTION_FORMAT",
            message: "Respond with a valid tool_call JSON using one of available_tools.",
            available_tools: options.tools.map((t) => t.name),
            example: {
              type: "tool_call",
              thought: "Inspect workspace files first",
              tool_name: options.tools[0]?.name ?? "list_files",
              tool_args: {},
            },
          };
        }
        steps.push(stepRecord);
        options.onStep?.(stepRecord);

        if (detectConsecutiveNoops(steps, 3)) {
          const rawSample = lastRawOutput.trim().slice(0, 300);
          return {
            ok: false,
            status: "malformed_output",
            code: "MALFORMED_MODEL_OUTPUT",
            message: `Consecutive malformed/noop model outputs (3). raw_sample=${rawSample}`,
            last_raw_output: rawSample,
            steps,
            total_iterations: currentIteration,
            total_tool_calls: totalToolCalls,
            total_tokens: totalTokens,
            tokens_in: totalTokensIn,
            tokens_out: totalTokensOut,
            model: lastModel,
            provider_id: provider.provider_id,
            duration_ms: Date.now() - startTime,
            evidence: [],
            limitations: ["Fail-fast after 3 consecutive noop/malformed outputs"],
          };
        }
      }
    }
  }
}
