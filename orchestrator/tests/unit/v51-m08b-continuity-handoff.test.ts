/**
 * V5.1 M08B — Continuity, Structured Memory & Executor Handoff Tests.
 */

import { describe, it, expect, beforeEach } from "vitest";
import {
  ContinuityMemoryManager,
  HandoffPackageBuilder,
  ExecutorHandoffManager,
  exportRecoveryBundle,
} from "../../src/v3/continuity-handoff/index.js";
import {
  ExternalAdapterRegistry,
  ConsentManager,
} from "../../src/v3/external-adapters/index.js";
import type { CapabilityAction } from "../../src/v3/governance-foundation/types.js";

describe("V5.1 M08B — Continuidade, Memória Estruturada e Handoff entre Executores", () => {
  let memoryManager: ContinuityMemoryManager;
  let consentManager: ConsentManager;
  let adapterRegistry: ExternalAdapterRegistry;
  let handoffManager: ExecutorHandoffManager;

  const workspaceRoot = "/workspace/project";

  beforeEach(() => {
    memoryManager = new ContinuityMemoryManager();
    consentManager = new ConsentManager();
    adapterRegistry = new ExternalAdapterRegistry(consentManager);
    handoffManager = new ExecutorHandoffManager(adapterRegistry);
  });

  describe("1. Memória estruturada de continuidade e proveniência", () => {
    it("registra decisões com proveniência explícita (fact, inference, hypothesis)", () => {
      const decFact = memoryManager.recordDecision(
        "w-1",
        "t-1",
        "Framework Selection",
        "Adopt Vitest",
        "Vitest has native TS and ESM support",
        "fact",
        ["package.json"]
      );

      const decInference = memoryManager.recordDecision(
        "w-1",
        "t-1",
        "Performance Bottleneck",
        "Optimize AST caching",
        "High CPU in parser step",
        "inference",
        ["trace.json"]
      );

      expect(decFact.kind).toBe("fact");
      expect(decInference.kind).toBe("inference");

      const mem = memoryManager.get("w-1", "t-1");
      expect(mem).toBeDefined();
      expect(mem?.decisions).toHaveLength(2);
      expect(mem?.decisions[0].decision).toBe("Adopt Vitest");
    });

    it("registra resultados de testes e modificações de artefatos", () => {
      memoryManager.recordTestExecution("w-1", "t-1", "npm run test:m07", 0, "9 passed");
      memoryManager.recordArtifactChange("w-1", "t-1", "src/core.ts", "modified", "Added handoff hooks");

      const mem = memoryManager.get("w-1", "t-1");
      expect(mem?.test_results).toHaveLength(1);
      expect(mem?.test_results[0].passed).toBe(true);
      expect(mem?.modified_artifacts).toHaveLength(1);
      expect(mem?.modified_artifacts[0].path).toBe("src/core.ts");
    });
  });

  describe("2. Handoff Package Builder & Regra Inviolável de Grants", () => {
    it("constrói pacote de handoff herdando grants sem ampliação", () => {
      const mem = memoryManager.getOrCreate("w-1", "t-1", "att-1", "Complete feature");
      const currentGrants: CapabilityAction[] = ["filesystem.read", "shell.execute"];
      const requestedGrants: CapabilityAction[] = ["filesystem.read", "shell.execute", "filesystem.write"];

      const pkg = HandoffPackageBuilder.build({
        workId: "w-1",
        taskId: "t-1",
        sourceAttemptId: "att-1",
        sourceExecutor: { kind: "native_runtime", id: "agent-native" },
        targetExecutor: { kind: "external_adapter", id: "cursor" },
        checkpointId: "chk-1",
        remainingPlan: ["Step 2", "Step 3"],
        continuityMemory: mem,
        currentGrants,
        requestedGrants, // Tenta pedir filesystem.write a mais
      });

      expect(pkg.inherited_grants).toEqual(["filesystem.read", "shell.execute"]);
      expect(pkg.inherited_grants).not.toContain("filesystem.write");
      expect(pkg.transfer_limitations.some((l) => l.includes("Grant expansion blocked"))).toBe(true);
    });

    it("sinaliza explicitamente a necessidade de revalidação de segredos", () => {
      const mem = memoryManager.getOrCreate("w-1", "t-1", "att-1", "Secret deployment");
      const currentGrants: CapabilityAction[] = ["secrets.read", "filesystem.read"];

      const pkg = HandoffPackageBuilder.build({
        workId: "w-1",
        taskId: "t-1",
        sourceAttemptId: "att-1",
        sourceExecutor: { kind: "native_runtime", id: "agent-native" },
        checkpointId: "chk-sec",
        remainingPlan: ["Deploy"],
        continuityMemory: mem,
        currentGrants,
      });

      expect(pkg.requires_secrets_revalidation).toBe(true);
      expect(pkg.transfer_limitations.some((l) => l.includes("Secrets access requires explicit re-approval"))).toBe(
        true
      );
    });
  });

  describe("3. Executor Handoff Manager (Transições e Governança)", () => {
    it("rejeita transição para adaptador externo sem consentimento", () => {
      adapterRegistry.setBinaryAvailable("cursor-agent", true);
      // Sem consentimento

      const mem = memoryManager.getOrCreate("w-2", "t-2", "att-2", "Refactor module");
      const result = handoffManager.transitionExecutor({
        workId: "w-2",
        taskId: "t-2",
        sourceAttemptId: "att-2",
        sourceExecutor: { kind: "native_runtime", id: "native-1" },
        targetExecutor: { kind: "external_adapter", id: "cursor" },
        checkpointId: "chk-2",
        remainingPlan: ["Finish refactor"],
        continuityMemory: mem,
        currentGrants: ["filesystem.read"],
        workspaceRoot,
      });

      expect(result.success).toBe(false);
      expect(result.denial_reason).toContain("Presence is not consent");
      expect(result.handoff_package).toBeUndefined();
    });

    it("permite transição para adaptador externo devidamente consentido e gera sucessor", () => {
      adapterRegistry.setBinaryAvailable("cursor-agent", true);
      consentManager.grantConsent("cursor", workspaceRoot);

      const mem = memoryManager.getOrCreate("w-2", "t-2", "att-2", "Refactor module");
      const result = handoffManager.transitionExecutor({
        workId: "w-2",
        taskId: "t-2",
        sourceAttemptId: "att-2",
        sourceExecutor: { kind: "native_runtime", id: "native-1" },
        targetExecutor: { kind: "external_adapter", id: "cursor" },
        checkpointId: "chk-2",
        remainingPlan: ["Finish refactor"],
        continuityMemory: mem,
        currentGrants: ["filesystem.read"],
        workspaceRoot,
      });

      expect(result.success).toBe(true);
      expect(result.handoff_package).toBeDefined();
      expect(result.handoff_package?.target_executor?.id).toBe("cursor");
      expect(result.new_attempt_id).toContain("att-handoff-");
    });

    it("rejeita transição para o mesmo executor sem nova tentativa justificada", () => {
      const mem = memoryManager.getOrCreate("w-3", "t-3", "att-3", "Loop test");
      const result = handoffManager.transitionExecutor({
        workId: "w-3",
        taskId: "t-3",
        sourceAttemptId: "att-3",
        sourceExecutor: { kind: "native_runtime", id: "native-1" },
        targetExecutor: { kind: "native_runtime", id: "native-1" },
        checkpointId: "chk-3",
        remainingPlan: [],
        continuityMemory: mem,
        currentGrants: [],
        workspaceRoot,
      });

      expect(result.success).toBe(false);
      expect(result.denial_reason).toContain("Target executor must be distinct");
    });
  });

  describe("4. Exportação para Recuperação Manual", () => {
    it("gera bundle de recuperação com relatório Markdown legível", () => {
      const mem = memoryManager.getOrCreate("w-rec", "t-rec", "att-rec", "Manual recovery test");
      mem.completed_milestones.push({
        title: "Setup initialized",
        evidence: "git status clean",
        completed_at: "2026-11-24T12:00:00Z",
      });
      mem.pending_items.push("Run final audit");
      memoryManager.recordDecision("w-rec", "t-rec", "Recovery Policy", "Use fail-closed", "Zero leaks", "fact");

      const bundle = exportRecoveryBundle(mem);
      expect(bundle.work_id).toBe("w-rec");
      expect(bundle.markdown_report).toContain("# Relatório de Continuidade e Recuperação Manual");
      expect(bundle.markdown_report).toContain("Setup initialized");
      expect(bundle.markdown_report).toContain("Run final audit");
      expect(bundle.markdown_report).toContain("Recovery Policy");
    });
  });
});
