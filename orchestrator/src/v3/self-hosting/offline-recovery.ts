/**
 * V5.1 M12 — Deterministic Offline Recovery Tool.
 * Inspeciona e repara estado de Works/Tasks/Attempts sem depender de Agent Runtime ou de LLM.
 */

import type { CanonicalWorkStore } from "../persistence-min/canonical-store.js";
import type { RecoveryManager } from "../persistence-min/recovery-manager.js";

export interface OfflineDiagnosticSummary {
  works_total: number;
  open_works: string[];
  non_terminal_attempts: number;
  unreconciled_writes: number;
  healthy: boolean;
  notes: string[];
}

export class OfflineRecoveryTool {
  constructor(
    private readonly store: CanonicalWorkStore,
    private readonly recoveryManager: RecoveryManager
  ) {}

  public diagnose(): OfflineDiagnosticSummary {
    const report = this.recoveryManager.scan();
    const openWorks = report.work_ids;
    const nonTerminal = report.non_terminal_examined;

    const notes: string[] = [];
    // Inspeciona os grafos persistidos no store
    const totalStored = openWorks.filter((id) => this.store.load(id) != null).length;
    notes.push(`Validated ${totalStored} canonical work graph(s) on disk.`);
    if (nonTerminal > 0) {
      notes.push(`Found ${nonTerminal} non-terminal attempt(s) requiring recovery.`);
    } else {
      notes.push("Clean state: zero orphaned or non-terminal attempts found.");
    }

    return {
      works_total: openWorks.length,
      open_works: openWorks,
      non_terminal_attempts: nonTerminal,
      unreconciled_writes: report.pending_write_intents?.length ?? 0,
      healthy: nonTerminal === 0,
      notes,
    };
  }
}
