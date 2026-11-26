/**
 * V5.1 M08B — Recovery & Continuity Exporter.
 * Permite ao operador exportar Work/Task/Attempt e memória estruturada para recuperação manual.
 */

import type { HandoffPackage, ContinuityMemory } from "./types.js";

export interface ManualRecoveryBundle {
  work_id: string;
  task_id: string;
  attempt_id: string;
  exported_at: string;
  continuity_memory: ContinuityMemory;
  handoff_package?: HandoffPackage;
  markdown_report: string;
}

export function exportRecoveryBundle(
  mem: ContinuityMemory,
  handoff?: HandoffPackage
): ManualRecoveryBundle {
  const md = [
    `# Relatório de Continuidade e Recuperação Manual`,
    `- **Work ID:** ${mem.work_id}`,
    `- **Task ID:** ${mem.task_id}`,
    `- **Attempt ID:** ${mem.attempt_id}`,
    `- **Meta/Objetivo:** ${mem.goal}`,
    `- **Data de Exportação:** ${new Date().toISOString()}`,
    ``,
    `## 1. Milestones Concluídos`,
    ...(mem.completed_milestones.length === 0
      ? ["- Nenhum milestone concluído registrado."]
      : mem.completed_milestones.map((m) => `- [x] **${m.title}** (${m.completed_at}): ${m.evidence}`)),
    ``,
    `## 2. Itens Pendentes`,
    ...(mem.pending_items.length === 0
      ? ["- Nenhum item pendente registrado."]
      : mem.pending_items.map((i) => `- [ ] ${i}`)),
    ``,
    `## 3. Decisões Arquiteturais Registradas`,
    ...(mem.decisions.length === 0
      ? ["- Nenhuma decisão registrada."]
      : mem.decisions.map(
          (d) => `- **[${d.kind.toUpperCase()}] ${d.topic}:** ${d.decision} (Razão: ${d.rationale})`
        )),
    ``,
    `## 4. Testes Executados`,
    ...(mem.test_results.length === 0
      ? ["- Nenhum teste registrado."]
      : mem.test_results.map(
          (t) => `- \`${t.command}\` -> exit code ${t.exit_code} (${t.passed ? "PASS" : "FAIL"}): ${t.summary}`
        )),
    ``,
    `## 5. Instruções para o Próximo Executor`,
    ...(mem.instructions_for_successor.length === 0
      ? ["- Nenhuma instrução adicional."]
      : mem.instructions_for_successor.map((inst) => `- ${inst}`)),
  ].join("\n");

  return {
    work_id: mem.work_id,
    task_id: mem.task_id,
    attempt_id: mem.attempt_id,
    exported_at: new Date().toISOString(),
    continuity_memory: mem,
    handoff_package: handoff,
    markdown_report: md,
  };
}
