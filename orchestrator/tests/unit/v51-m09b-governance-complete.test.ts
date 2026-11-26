/**
 * V5.1 M09B — Governance Complete, Evidence Bus & Delivery Gate Tests.
 */

import { describe, it, expect, beforeEach } from "vitest";
import {
  EvidenceBus,
  BudgetGuard,
  DeliveryGate,
  type DeliveryCriterion,
} from "../../src/v3/governance-complete/index.js";

describe("V5.1 M09B — Governança Completa, Evidence Bus e Delivery Gate", () => {
  let evidenceBus: EvidenceBus;
  let budgetGuard: BudgetGuard;
  let deliveryGate: DeliveryGate;

  beforeEach(() => {
    evidenceBus = new EvidenceBus();
    budgetGuard = new BudgetGuard();
    deliveryGate = new DeliveryGate(evidenceBus);
  });

  describe("1. Evidence Bus & Redaction", () => {
    it("emite evidência e sanitiza automaticamente segredos e tokens sensíveis", () => {
      const record = evidenceBus.emit({
        work_id: "w-1",
        task_id: "t-1",
        attempt_id: "att-1",
        level: "L2_EXEC_EXIT",
        source: "vitest",
        command: "npm run test:m08b",
        exit_code: 0,
        raw_output: "Running test with token=sk-ant-api03-abcdef123456789 and Authorization: Bearer secret-pass-9999",
        verified: true,
      });

      expect(record.evidence_id).toContain("evi-");
      expect(record.output_redacted).not.toContain("sk-ant-api03-abcdef123456789");
      expect(record.output_redacted).not.toContain("secret-pass-9999");
      expect(record.output_redacted).toContain("[REDACTED_API_KEY]");
      expect(record.output_redacted).toContain("[REDACTED_AUTH_TOKEN]");
    });

    it("recupera a mais alta evidência para uma dada tarefa", () => {
      evidenceBus.emit({
        work_id: "w-1",
        task_id: "t-1",
        attempt_id: "att-1",
        level: "L0_CLAIM",
        source: "agent",
        claim: "Tudo implementado",
        verified: false,
      });

      expect(evidenceBus.getHighestLevel("t-1")).toBe("L0_CLAIM");

      evidenceBus.emit({
        work_id: "w-1",
        task_id: "t-1",
        attempt_id: "att-1",
        level: "L2_EXEC_EXIT",
        source: "vitest",
        command: "npm test",
        exit_code: 0,
        verified: true,
      });

      expect(evidenceBus.getHighestLevel("t-1")).toBe("L2_EXEC_EXIT");
    });
  });

  describe("2. Hierarchical Budget Guard", () => {
    it("permite execução enquanto o budget estiver dentro dos limites", () => {
      const scope = "work-budget-1";
      budgetGuard.recordUsage(scope, { tool_invocations: 5, tokens: 1000, cost_usd: 0.05 });

      const check = budgetGuard.checkBudget(scope, {
        max_tool_invocations: 10,
        max_tokens: 5000,
        max_cost_usd: 1.0,
      });

      expect(check.allowed).toBe(true);
    });

    it("bloqueia fail-closed quando limite de chamadas de ferramentas é atingido", () => {
      const scope = "work-budget-2";
      budgetGuard.recordUsage(scope, { tool_invocations: 15 });

      const check = budgetGuard.checkBudget(scope, { max_tool_invocations: 10 });
      expect(check.allowed).toBe(false);
      expect(check.exceeded_metric).toBe("tool_invocations");
      expect(check.reason).toContain("Tool invocations limit reached");
    });

    it("bloqueia fail-closed quando limite de custo financeiro é atingido", () => {
      const scope = "work-budget-3";
      budgetGuard.recordUsage(scope, { cost_usd: 5.5 });

      const check = budgetGuard.checkBudget(scope, { max_cost_usd: 5.0 });
      expect(check.allowed).toBe(false);
      expect(check.exceeded_metric).toBe("cost_usd");
      expect(check.reason).toContain("Cost limit reached");
    });
  });

  describe("3. Delivery Gate & Critérios de Aceite Reais", () => {
    it("rejeita entrega quando o critério possui apenas alegação verbal L0_CLAIM", () => {
      const crit: DeliveryCriterion = {
        id: "c-1",
        description: "Todos os testes de unidade passando",
        required_evidence_level: "L2_EXEC_EXIT",
        satisfied: true, // Agente alega satisfeito
        evidence_refs: [],
      };

      // Injeta apenas L0 no bus
      evidenceBus.emit({
        work_id: "w-gate",
        task_id: "t-gate",
        attempt_id: "att-gate",
        level: "L0_CLAIM",
        source: "agent",
        claim: "Testes passaram perfeitamente",
        verified: false,
      });

      const evalResult = deliveryGate.evaluateDelivery("t-gate", [crit]);
      expect(evalResult.verdict).toBe("REJECTED");
      expect(evalResult.blocking_reasons[0]).toContain("lacks required evidence level L2_EXEC_EXIT");
    });

    it("aprova entrega quando o critério é suportado por evidência L2_EXEC_EXIT verificada", () => {
      const ev = evidenceBus.emit({
        work_id: "w-gate",
        task_id: "t-gate",
        attempt_id: "att-gate",
        level: "L2_EXEC_EXIT",
        source: "vitest",
        command: "npm test",
        exit_code: 0,
        raw_output: "Tests: 15 passed",
        verified: true,
      });

      const crit: DeliveryCriterion = {
        id: "c-1",
        description: "Todos os testes de unidade passando",
        required_evidence_level: "L2_EXEC_EXIT",
        satisfied: true,
        evidence_refs: [ev.evidence_id],
      };

      const evalResult = deliveryGate.evaluateDelivery("t-gate", [crit]);
      expect(evalResult.verdict).toBe("PASSED");
      expect(evalResult.blocking_reasons).toHaveLength(0);
    });

    it("aceita exceção formal assinada pelo operador quando critérios técnicos falham", () => {
      const crit: DeliveryCriterion = {
        id: "c-2",
        description: "Zero flaky network tests",
        required_evidence_level: "L2_EXEC_EXIT",
        satisfied: false,
        evidence_refs: [],
      };

      const evalResult = deliveryGate.evaluateDelivery("t-gate-flaky", [crit], {
        approved_by: "operator@admin",
        reason: "Flakiness devida a instabilidade no upstream de teste externo; builds locais validadas",
      });

      expect(evalResult.verdict).toBe("EXCEPTION_APPROVED");
      expect(evalResult.exception?.approved_by).toBe("operator@admin");
      expect(evalResult.exception?.reason).toContain("Flakiness devida a instabilidade");
    });
  });
});
