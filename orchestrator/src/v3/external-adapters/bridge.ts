/**
 * V5.1 M07 — Async Adapter Bridge.
 * Execução assíncrona desacoplada de executores externos vinculada a Attempt IDs persistidos.
 * Substitui o kick síncrono frágil e bloqueante.
 */

import { authorizeInvoke } from "../governance-foundation/authorize-invoke.js";
import type { PolicyBundle } from "../governance-foundation/types.js";
import type { ExternalAdapterRegistry } from "./registry.js";
import type { AsyncAdapterExecution } from "./types.js";

export interface StartAdapterExecutionRequest {
  work_id: string;
  task_id: string;
  attempt_id: string;
  adapter_id: string;
  prompt: string;
  workspace_root: string;
  policy?: PolicyBundle;
  principal_id?: string;
  customRunner?: (req: StartAdapterExecutionRequest) => Promise<{ output: string }>;
}

export class AsyncAdapterBridge {
  private registry: ExternalAdapterRegistry;
  private executions: Map<string, AsyncAdapterExecution> = new Map();

  constructor(registry: ExternalAdapterRegistry) {
    this.registry = registry;
  }

  async startExecution(req: StartAdapterExecutionRequest): Promise<AsyncAdapterExecution> {
    const execution: AsyncAdapterExecution = {
      attempt_id: req.attempt_id,
      work_id: req.work_id,
      task_id: req.task_id,
      adapter_id: req.adapter_id,
      state: "pending",
      started_at: new Date().toISOString(),
    };
    this.executions.set(req.attempt_id, execution);

    // 1. Checagem de consentimento no registry
    const check = this.registry.canInvoke(req.adapter_id, req.workspace_root);
    if (!check.allowed) {
      execution.state = "failed";
      execution.error = check.reason;
      execution.completed_at = new Date().toISOString();
      return execution;
    }

    // 2. Autorização formal via Policy Engine (M09A)
    if (req.policy) {
      const auth = authorizeInvoke({
        action: "process.spawn",
        identity: {
          principal_id: req.principal_id || "operator",
          principal_kind: "operator",
        },
        work: {
          work_id: req.work_id,
          task_id: req.task_id,
          attempt_id: req.attempt_id,
        },
        subject: { kind: "adapter", id: req.adapter_id },
        grant_source: "operator",
        policy: req.policy,
        consent: { adapter: true },
        workspace_root: req.workspace_root,
      });

      if (auth.verdict !== "allow") {
        execution.state = "failed";
        execution.error = `Policy denied adapter spawn: ${auth.reason}`;
        execution.completed_at = new Date().toISOString();
        return execution;
      }
    }

    // 3. Inicia execução desacoplada assíncrona
    execution.state = "running";

    if (req.customRunner) {
      // Async dispatch sem travar o chamador
      req.customRunner(req)
        .then((res) => {
          execution.state = "succeeded";
          execution.output = res.output;
          execution.completed_at = new Date().toISOString();
        })
        .catch((err) => {
          execution.state = "failed";
          execution.error = err instanceof Error ? err.message : String(err);
          execution.completed_at = new Date().toISOString();
        });
    } else {
      // Mock / Simulação de conclusão assíncrona em background
      setTimeout(() => {
        if (execution.state === "running") {
          execution.state = "succeeded";
          execution.output = `Async execution of ${req.adapter_id} completed successfully`;
          execution.completed_at = new Date().toISOString();
        }
      }, 50);
    }

    return execution;
  }

  getExecution(attemptId: string): AsyncAdapterExecution | undefined {
    return this.executions.get(attemptId);
  }

  cancelExecution(attemptId: string): boolean {
    const exec = this.executions.get(attemptId);
    if (!exec || exec.state !== "running") return false;

    exec.state = "cancelled";
    exec.completed_at = new Date().toISOString();
    return true;
  }

  listExecutions(filter?: { work_id?: string; adapter_id?: string }): AsyncAdapterExecution[] {
    return Array.from(this.executions.values()).filter((e) => {
      if (filter?.work_id && e.work_id !== filter.work_id) return false;
      if (filter?.adapter_id && e.adapter_id !== filter.adapter_id) return false;
      return true;
    });
  }
}
