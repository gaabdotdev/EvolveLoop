/**
 * V5.1 M12 — Self-Hosting, Confiabilidade Demonstrada e Recuperação Offline Tests.
 */

import { describe, it, expect, beforeEach } from "vitest";
import {
  createPersistenceMinStack,
  registerAttemptWithReconcile,
} from "../../src/v3/persistence-min/index.js";
import {
  ContinuityMemoryManager,
} from "../../src/v3/continuity-handoff/index.js";
import {
  OfflineRecoveryTool,
  ReliabilityReportGenerator,
} from "../../src/v3/self-hosting/index.js";

describe("V5.1 M12 — Self-Hosting e Confiabilidade Demonstrada", () => {
  let stack: ReturnType<typeof createPersistenceMinStack>;
  let memoryManager: ContinuityMemoryManager;
  let offlineTool: OfflineRecoveryTool;

  beforeEach(() => {
    stack = createPersistenceMinStack("/tmp/v51-m12-stack-" + Date.now());
    memoryManager = new ContinuityMemoryManager();
    offlineTool = new OfflineRecoveryTool(stack.store, stack.recovery);
  });

  describe("Nível 0 — Inspeção Determinística Offline", () => {
    it("inspeciona integridade do repositório/store sem Agent Runtime ou LLM", () => {
      const summary = offlineTool.diagnose();
      expect(summary).toBeDefined();
      expect(summary.works_total).toBe(0);
      expect(summary.healthy).toBe(true);
      expect(summary.notes.some((n) => n.includes("Clean state"))).toBe(true);
    });
  });

  describe("Nível 1 & 2 — Mudança Isolada e Missão Multi-Task", () => {
    it("isola tarefas em tentativas independentes sem modificar branch principal", () => {
      const reg1 = registerAttemptWithReconcile(stack.store, stack.writeIntents, {
        work_id: "w-self",
        task_id: "t-self-1",
        idempotency_key: "ik-self-1",
        process_session_id: "sess-1",
        session: { session_id: "sess-1", pid: 101, starttime: "100" },
        executor_id: "exec-isolated",
      });

      const reg2 = registerAttemptWithReconcile(stack.store, stack.writeIntents, {
        work_id: "w-self",
        task_id: "t-self-2",
        idempotency_key: "ik-self-2",
        process_session_id: "sess-2",
        session: { session_id: "sess-2", pid: 102, starttime: "101" },
        executor_id: "exec-isolated",
      });

      expect(reg1.status).toBe("created");
      expect(reg2.status).toBe("created");

      const graph = stack.store.load("w-self");
      expect(graph?.tasks).toHaveLength(2);
      expect(graph?.attempts).toHaveLength(2);
    });
  });

  describe("Nível 3 & 4 — Recuperação pós-interrupção e Handoff Seguro", () => {
    it("detecta tentativa não terminal e gera relatório de diagnóstico determinístico", () => {
      registerAttemptWithReconcile(stack.store, stack.writeIntents, {
        work_id: "w-recov",
        task_id: "t-recov",
        idempotency_key: "ik-recov",
        process_session_id: "sess-orphan",
        session: { session_id: "sess-orphan", pid: 99999, starttime: "999" },
        executor_id: "exec-crashed",
      });

      const summary = offlineTool.diagnose();
      expect(summary.non_terminal_attempts).toBeGreaterThanOrEqual(1);
      expect(summary.healthy).toBe(false);
      expect(summary.notes.some((n) => n.includes("requiring recovery"))).toBe(true);
    });
  });

  describe("Nível 5 — Relatório de Confiabilidade por Work", () => {
    it("emite relatório consolidado com auditoria completa de testes, artefatos e veredito", () => {
      const mem = memoryManager.getOrCreate("w-rel", "t-rel", "att-rel", "Self-hosting milestone");
      mem.modified_artifacts.push({ path: "src/core.ts", change_type: "modified" });
      mem.test_results.push({
        command: "npm run test:m11",
        passed: true,
        exit_code: 0,
        summary: "9 passed",
        timestamp: new Date().toISOString(),
      });

      const report = ReliabilityReportGenerator.generate(mem, "LEVEL_5_SUPERVISED_EVOLUTION", {
        total_tasks: 3,
        total_attempts: 4,
        timeouts_observed: 1,
        retries_executed: 1,
        checkpoints_recorded: 3,
        unknown_effects: 0,
      });

      expect(report.maturity_level).toBe("LEVEL_5_SUPERVISED_EVOLUTION");
      expect(report.final_verdict).toBe("PASSED");
      expect(report.artifacts_modified).toContain("src/core.ts");
      expect(report.tests_executed[0].passed).toBe(true);
      expect(report.timeouts_observed).toBe(1);
    });
  });
});
