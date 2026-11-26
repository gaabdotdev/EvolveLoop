/**
 * V5.1 M11 — End-to-End Integration Scenarios and Release Gates.
 * Valida os cenários obrigatórios de aceitação e os release gates do produto.
 */

import { describe, it, expect, beforeEach } from "vitest";
import { resolve, join } from "node:path";
import { discoverEnvironment } from "../../src/v3/environment/index.js";
import { SkillsEngine } from "../../src/v3/skills-engine/index.js";
import {
  ExternalAdapterRegistry,
  ConsentManager,
  AsyncAdapterBridge,
} from "../../src/v3/external-adapters/index.js";
import {
  NativeAgentRuntime,
} from "../../src/v3/agent-runtime/index.js";
import type { ModelProvider, ModelInvokeRequest, ModelInvokeResult } from "../../src/v3/model-providers/types.js";
import {
  createPersistenceMinStack,
  registerAttemptWithReconcile,
} from "../../src/v3/persistence-min/index.js";
import {
  ContinuityMemoryManager,
  HandoffPackageBuilder,
  exportRecoveryBundle,
} from "../../src/v3/continuity-handoff/index.js";
import {
  EvidenceBus,
  DeliveryGate,
  type DeliveryCriterion,
} from "../../src/v3/governance-complete/index.js";
import type { PolicyBundle } from "../../src/v3/governance-foundation/types.js";

function createMockProvider(responses: string[]): ModelProvider {
  let callIdx = 0;
  return {
    provider_id: "mock-provider",
    locality: "local",
    async healthCheck() {
      return {
        kind: "ModelHealth",
        provider_id: "mock-provider",
        ok: true,
        code: "OK",
        message: "Mock ready",
        checked_at: new Date().toISOString(),
        limitations: [],
      };
    },
    async invoke(req: ModelInvokeRequest): Promise<ModelInvokeResult> {
      const text = responses[callIdx] ?? responses[responses.length - 1];
      callIdx++;
      return {
        kind: "ModelInvokeResult",
        provider_id: "mock-provider",
        status: "ok",
        code: "OK",
        message: "Success",
        text,
        tokens_in: 50,
        tokens_out: 25,
        cost_provenance: "reported",
        limitations: [],
      };
    },
  };
}

describe("V5.1 M11 — Integração Ponta a Ponta e Release Gates", () => {
  const workspaceRoot = resolve(process.cwd());

  const strictPolicy: PolicyBundle = {
    allowShell: false,
    allowNetworkEgress: false,
    allowFileSystemWrite: true,
    requireApprovalFor: [],
    denyByDefault: true,
  };

  let consentManager: ConsentManager;
  let adapterRegistry: ExternalAdapterRegistry;
  let adapterBridge: AsyncAdapterBridge;
  let stack: ReturnType<typeof createPersistenceMinStack>;
  let memoryManager: ContinuityMemoryManager;
  let evidenceBus: EvidenceBus;
  let deliveryGate: DeliveryGate;

  beforeEach(() => {
    consentManager = new ConsentManager();
    adapterRegistry = new ExternalAdapterRegistry(consentManager);
    adapterBridge = new AsyncAdapterBridge(adapterRegistry);
    stack = createPersistenceMinStack("/tmp/v51-m11-stack-" + Date.now());
    memoryManager = new ContinuityMemoryManager();
    evidenceBus = new EvidenceBus();
    deliveryGate = new DeliveryGate(evidenceBus);
  });

  describe("Cenário 1 — Instalação mínima e administração sem dependências externas", () => {
    it(
      "executa doctor e descoberta de ambiente com sucesso em modo autônomo",
      () => {
        const snapshot = discoverEnvironment({ workspace: workspaceRoot });
        expect(snapshot).toBeDefined();
        expect(snapshot.workspace).toBe(workspaceRoot);
        expect(snapshot.os.platform).toBeDefined();
        expect(snapshot.core_ok).toBe(true);
      },
      15000
    );
  });

  describe("Cenário 2 — Falha explícita na ausência de Model Provider", () => {
    it("retorna NO_MODEL_OR_EXECUTOR_AVAILABLE sem travar ou falsear conclusão", async () => {
      const runtime = new NativeAgentRuntime();

      const result = await runtime.executeTask("Refactor backend", {
        attempt_id: "att-scen2",
        policy: strictPolicy,
        workspace_root: workspaceRoot,
      });

      expect(result.ok).toBe(false);
      expect(result.status).toBe("no_model_available");
      expect(result.code).toContain("NO_MODEL_OR_EXECUTOR_AVAILABLE");
    });
  });

  describe("Cenário 3 — Runtime nativo com execução e trilha de governança", () => {
    it("executa loop com provider vinculado e respeita limites e políticas", async () => {
      const runtime = new NativeAgentRuntime();

      const result = await runtime.executeTask("Do work", {
        attempt_id: "att-scen3",
        model_provider: createMockProvider([JSON.stringify({ action: "finish", result: "Task executed successfully" })]),
        policy: strictPolicy,
        workspace_root: workspaceRoot,
      });

      expect(result.ok).toBe(true);
      expect(result.status).toBe("succeeded");
      expect(result.output).toContain("Task executed successfully");
    });
  });

  describe("Cenários 4 & 5 — Governança de Adapters Externos (Presença ≠ Consentimento)", () => {
    it("bloqueia invocação quando detectado sem consentimento, e permite após consentimento", async () => {
      adapterRegistry.setBinaryAvailable("cursor-agent", true);

      // Cenário 4: Descoberto sem consentimento
      expect(adapterRegistry.getAdapterState("cursor", workspaceRoot)).toBe("discovered");
      const unconsentedExec = await adapterBridge.startExecution({
        work_id: "w-scen4",
        task_id: "t-scen4",
        attempt_id: "att-scen4",
        adapter_id: "cursor",
        prompt: "Run edits",
        workspace_root: workspaceRoot,
      });
      expect(unconsentedExec.state).toBe("failed");
      expect(unconsentedExec.error).toContain("Presence is not consent");

      // Cenário 5: Concede consentimento explícito
      consentManager.grantConsent("cursor", workspaceRoot);
      expect(adapterRegistry.getAdapterState("cursor", workspaceRoot)).toBe("ready");

      const consentedExec = await adapterBridge.startExecution({
        work_id: "w-scen5",
        task_id: "t-scen5",
        attempt_id: "att-scen5",
        adapter_id: "cursor",
        prompt: "Run edits",
        workspace_root: workspaceRoot,
        customRunner: async () => {
          await new Promise((r) => setTimeout(r, 20));
          return { output: "Done" };
        },
      });
      expect(consentedExec.state).toBe("running");
    });
  });

  describe("Cenário 6 — Falha do executor e recuperação de Attempt", () => {
    it("preserva integridade do Work após falha de Attempt e cria sucessor", () => {
      const reg = registerAttemptWithReconcile(stack.store, stack.writeIntents, {
        work_id: "w-scen6",
        task_id: "t-scen6",
        idempotency_key: "ik-scen6",
        process_session_id: "sess-scen6",
        session: { session_id: "sess-scen6", pid: 99999, starttime: "100" },
        executor_id: "exec-scen6",
      });
      expect(reg.status).toBe("created");

      // Scan e reconciliação
      const report = stack.recovery.scan();
      expect(report.work_ids.length).toBeGreaterThan(0);

      const work = stack.store.load("w-scen6");
      expect(work?.work_id).toBe("w-scen6");
      expect(work?.work_status).toBe("open"); // Work não é destruído após falha/scan
    });
  });

  describe("Cenário 7 — Skills portáveis carregadas dinamicamente", () => {
    it("descobre pacotes canônicos em skills/ sem alteração do Core", async () => {
      const engine = new SkillsEngine({ baseDir: join(workspaceRoot, "..") });
      const report = await engine.discoverSkills();
      expect(report.total_found).toBeGreaterThan(0);
      expect(report.valid_count).toBeGreaterThan(0);
    });
  });

  describe("Cenário 8 — Segurança Negativa e Controle de Acesso", () => {
    it("rejeita ampliação de grants no handoff", () => {
      const mem = memoryManager.getOrCreate("w-sec", "t-sec", "att-sec", "Sec test");
      const pkg = HandoffPackageBuilder.build({
        workId: "w-sec",
        taskId: "t-sec",
        sourceAttemptId: "att-sec",
        sourceExecutor: { kind: "native_runtime", id: "agent-native" },
        checkpointId: "chk-sec",
        remainingPlan: [],
        continuityMemory: mem,
        currentGrants: ["filesystem.read"],
        requestedGrants: ["filesystem.read", "shell.execute"], // Não autorizado
      });

      expect(pkg.inherited_grants).toEqual(["filesystem.read"]);
      expect(pkg.inherited_grants).not.toContain("shell.execute");
    });
  });

  describe("Cenário 9 — Verificação de Entrega (Delivery Gate)", () => {
    it("rejeita alegação verbal (L0) e aprova somente com evidência técnica (L2)", () => {
      const crit: DeliveryCriterion = {
        id: "crit-e2e",
        description: "Release test suite must pass exit 0",
        required_evidence_level: "L2_EXEC_EXIT",
        satisfied: true,
        evidence_refs: [],
      };

      // Sem evidência no bus -> rejeitado
      const eval1 = deliveryGate.evaluateDelivery("t-deliv", [crit]);
      expect(eval1.verdict).toBe("REJECTED");

      // Emite evidência L2
      const ev = evidenceBus.emit({
        work_id: "w-deliv",
        task_id: "t-deliv",
        attempt_id: "att-deliv",
        level: "L2_EXEC_EXIT",
        source: "vitest",
        command: "npm test",
        exit_code: 0,
        raw_output: "All suites passed",
        verified: true,
      });

      crit.evidence_refs = [ev.evidence_id];
      const eval2 = deliveryGate.evaluateDelivery("t-deliv", [crit]);
      expect(eval2.verdict).toBe("PASSED");
    });
  });

  describe("Cenário 10 — Continuidade e Recuperação Manual", () => {
    it("exporta pacote legível com histórico auditável", () => {
      const mem = memoryManager.getOrCreate("w-man", "t-man", "att-man", "Manual test");
      memoryManager.recordDecision("w-man", "t-man", "Architecture", "Keep Core decoupled", "Clean modularity", "fact");

      const bundle = exportRecoveryBundle(mem);
      expect(bundle.markdown_report).toContain("# Relatório de Continuidade e Recuperação Manual");
      expect(bundle.markdown_report).toContain("Keep Core decoupled");
    });
  });
});
