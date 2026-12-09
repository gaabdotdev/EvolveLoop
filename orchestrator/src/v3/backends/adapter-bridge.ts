/**
 * Bridge from OrchestratorBackend (V6.1) to CircuitAgentAdapter (V0/V3 circuit).
 * Allows runV0Circuit and other Core consumers to execute through any registered
 * OrchestratorBackend without modifying Core circuit contracts.
 */

import type { ExecutionRunnerResult } from "../execution-runner/types.js";
import type {
  AdapterHealth,
  AdapterInvokeRequest,
  CircuitAgentAdapter,
  NormalizedAdapterResult,
} from "../circuit/adapter-types.js";
import type { OrchestratorBackend } from "./types.js";

export function backendToCircuitAdapter(
  backend: OrchestratorBackend,
  opts?: {
    model?: string;
    backend_params?: Record<string, string | number | boolean>;
  },
): CircuitAgentAdapter {
  return {
    adapter_id: backend.id,

    async healthCheck(): Promise<AdapterHealth> {
      const h = await backend.healthCheck();
      return {
        kind: "AdapterHealth",
        adapter_id: backend.id,
        ok: h.ok,
        code: h.code,
        message: h.message,
        cli_path: h.cli_path,
        checked_at: h.checked_at,
        limitations: h.limitations,
      };
    },

    async invoke(req: AdapterInvokeRequest): Promise<NormalizedAdapterResult> {
      const res = await backend.execute({
        work_id: req.work_id,
        task_id: req.task_id,
        prompt: req.prompt,
        workspace_path: req.workspace_path,
        model: opts?.model,
        timeout_ms: req.timeout_ms,
        force_tools: req.force_tools,
        mode: req.cli_mode,
        backend_params: opts?.backend_params,
      });

      return {
        kind: "NormalizedAdapterResult",
        adapter_id: backend.id,
        status: res.status,
        code: res.code,
        message: res.message,
        exit_code: res.exit_code,
        stdout: res.stdout,
        stderr: res.stderr,
        duration_ms: res.duration_ms,
        session_id: res.session_id,
        pid: res.pid,
        pgid: res.pgid,
        tokens_in: res.tokens_in,
        tokens_out: res.tokens_out,
        cost_usd: res.cost_usd,
        cost_provenance: res.cost_provenance,
        model: res.model_served ?? res.model_requested,
        limitations: res.limitations,
      };
    },

    cancel(pid: number) {
      return backend.cancel({ pid });
    },

    normalizeResult(
      runner: ExecutionRunnerResult,
      meta?: Partial<NormalizedAdapterResult>,
    ): NormalizedAdapterResult {
      const status =
        runner.status === "ok"
          ? "ok"
          : runner.status === "timeout"
            ? "timeout"
            : runner.status === "cancelled"
              ? "cancelled"
              : runner.status === "blocked"
                ? "blocked"
                : "failed";
      return {
        kind: "NormalizedAdapterResult",
        adapter_id: backend.id,
        status,
        code: runner.code,
        message: runner.stderr || runner.stdout || runner.code,
        exit_code: runner.exit_code,
        stdout: runner.stdout,
        stderr: runner.stderr,
        duration_ms: runner.duration_ms,
        pid: runner.pid,
        pgid: runner.pgid,
        tokens_in: null,
        tokens_out: null,
        cost_usd: null,
        cost_provenance: "UNAVAILABLE",
        limitations: [...runner.limitations],
        raw_runner: runner,
        ...meta,
      };
    },
  };
}
