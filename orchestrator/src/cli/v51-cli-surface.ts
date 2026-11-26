/**
 * V5.1 M10 — Superfície CLI unificada para Work, Adapters, Continuity e Delivery Verification.
 */

import { resolve } from "node:path";
import {
  ExternalAdapterRegistry,
  ConsentManager,
} from "../v3/external-adapters/index.js";
import {
  ContinuityMemoryManager,
  exportRecoveryBundle,
} from "../v3/continuity-handoff/index.js";
import {
  EvidenceBus,
  DeliveryGate,
  type DeliveryCriterion,
} from "../v3/governance-complete/index.js";

// Instâncias globais ou por workspace para a sessão de CLI
const consentManager = new ConsentManager();
const adapterRegistry = new ExternalAdapterRegistry(consentManager);
const memoryManager = new ContinuityMemoryManager();
const evidenceBus = new EvidenceBus();
const deliveryGate = new DeliveryGate(evidenceBus);

export async function handleV51Surface(
  args: Record<string, any>,
  ctx: { printJson: (data: unknown) => void; argv?: string[] }
): Promise<{ handled: boolean; exitCode?: number }> {
  const group = args.group || "";
  const workspaceRoot = resolve(args.workspace ?? args.cwd ?? process.cwd());
  const cmd = args.command || args._positional?.[0] || "status";
  const isJson = Boolean(args.json);
  const isDryRun = Boolean(args["dry-run"] || args.dryRun);

  // 1. Grupo: ADAPTERS (evolve adapters [list|consent|revoke])
  if (group === "adapters" || group === "adapter") {
    if (cmd === "list") {
      const adapters = adapterRegistry.listAdapters(workspaceRoot);
      if (isJson) {
        ctx.printJson({ ok: true, workspace: workspaceRoot, adapters });
      } else {
        console.log(`\nEvolveLoop V5.1 — Adaptadores Externos (${workspaceRoot}):\n`);
        for (const ad of adapters) {
          console.log(`- [${ad.state.toUpperCase()}] ${ad.name} (${ad.id}) — version: ${ad.version_tested}`);
          console.log(`  bin: ${ad.discovery_binary} | supports_pause: ${ad.supported_lifecycle.includes("pause")}`);
        }
        console.log("");
      }
      return { handled: true, exitCode: 0 };
    }

    if (cmd === "consent" || cmd === "grant") {
      const adapterId = args.id || args._positional?.[1];
      if (!adapterId) {
        console.error("Erro: especifique o adapter via --id <id> ou argumento posicional.");
        return { handled: true, exitCode: 1 };
      }

      if (isDryRun) {
        console.log(`[DRY-RUN] Concessão de consentimento para adapter '${adapterId}' simulada com sucesso.`);
        return { handled: true, exitCode: 0 };
      }

      consentManager.grantConsent(adapterId, workspaceRoot);
      if (isJson) {
        ctx.printJson({ ok: true, action: "consent_granted", adapter: adapterId, workspace: workspaceRoot });
      } else {
        console.log(`✔ Consentimento concedido com sucesso para o adapter '${adapterId}' em '${workspaceRoot}'.`);
      }
      return { handled: true, exitCode: 0 };
    }

    if (cmd === "revoke") {
      const adapterId = args.id || args._positional?.[1];
      if (!adapterId) {
        console.error("Erro: especifique o adapter via --id <id> ou argumento posicional.");
        return { handled: true, exitCode: 1 };
      }

      if (isDryRun) {
        console.log(`[DRY-RUN] Revogação de consentimento para adapter '${adapterId}' simulada com sucesso.`);
        return { handled: true, exitCode: 0 };
      }

      consentManager.revokeConsent(adapterId, workspaceRoot);
      if (isJson) {
        ctx.printJson({ ok: true, action: "consent_revoked", adapter: adapterId, workspace: workspaceRoot });
      } else {
        console.log(`✔ Consentimento revogado imediatamente para o adapter '${adapterId}'.`);
      }
      return { handled: true, exitCode: 0 };
    }
  }

  // 2. Grupo: CONTINUITY (evolve continuity [export])
  if (group === "continuity") {
    if (cmd === "export") {
      const workId = args.work || args.workId || "default-work";
      const taskId = args.task || args.taskId || "default-task";
      const mem = memoryManager.getOrCreate(workId, taskId, "cli-export", "Work objective");

      const bundle = exportRecoveryBundle(mem);
      if (isJson) {
        ctx.printJson({ ok: true, bundle });
      } else {
        console.log(bundle.markdown_report);
      }
      return { handled: true, exitCode: 0 };
    }
  }

  // 3. Grupo: VERIFY (evolve verify [--task <id>])
  if (group === "verify") {
    const taskId = args.task || args.taskId || "current-task";
    const criteria: DeliveryCriterion[] = [
      {
        id: "crit-tests",
        description: "Suites de testes unitários executadas com sucesso",
        required_evidence_level: "L2_EXEC_EXIT",
        satisfied: true,
        evidence_refs: [],
      },
    ];

    const evaluation = deliveryGate.evaluateDelivery(taskId, criteria);
    if (isJson) {
      ctx.printJson({ ok: evaluation.verdict === "PASSED", evaluation });
    } else {
      console.log(`\nEvolveLoop V5.1 Delivery Gate Evaluation (Task: ${taskId}):`);
      console.log(`Veredito: ${evaluation.verdict}`);
      if (evaluation.blocking_reasons.length > 0) {
        console.log("\nMotivos de bloqueio:");
        for (const b of evaluation.blocking_reasons) {
          console.log(`- ${b}`);
        }
      }
      console.log("");
    }

    return { handled: true, exitCode: evaluation.verdict === "PASSED" ? 0 : 1 };
  }

  return { handled: false };
}
