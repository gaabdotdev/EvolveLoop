/**
 * V5.1 M08A — Deterministic recovery diagnostic API (no Agent Runtime).
 */

import { join } from "node:path";
import type { V3DataPaths } from "../paths.js";
import { CanonicalWorkStore } from "./canonical-store.js";
import { RecoveryManager } from "./recovery-manager.js";
import { PersistWriteIntentStore } from "./write-reconciler.js";
import type { RecoveryDiagnosticReport } from "./types.js";
import type { EffectObservation } from "./effect-class.js";
import type { ProcessProbe } from "./recovery-manager.js";

export interface PersistenceMinPaths {
  canonicalDir: string;
  persistWritesDir: string;
  decisionsDir: string;
  checkpointsDir: string;
  workOpenDir: string;
}

export function resolvePersistenceMinPaths(
  dataDirOrPaths: string | V3DataPaths,
): PersistenceMinPaths {
  const root = typeof dataDirOrPaths === "string" ? dataDirOrPaths : dataDirOrPaths.root;
  return {
    canonicalDir: join(root, "persistence-min", "canonical"),
    persistWritesDir: join(root, "persistence-min", "write-intents"),
    decisionsDir: join(root, "persistence-min", "decisions"),
    checkpointsDir: join(root, "persistence-min", "checkpoints"),
    workOpenDir: join(root, "work-open-intents"),
  };
}

export function createPersistenceMinStack(
  dataDirOrPaths: string | V3DataPaths,
  opts?: { probe?: ProcessProbe },
): {
  paths: PersistenceMinPaths;
  store: CanonicalWorkStore;
  writeIntents: PersistWriteIntentStore;
  recovery: RecoveryManager;
} {
  const paths = resolvePersistenceMinPaths(dataDirOrPaths);
  const store = new CanonicalWorkStore(paths.canonicalDir);
  const writeIntents = new PersistWriteIntentStore(paths.persistWritesDir);
  const recovery = new RecoveryManager(
    store,
    paths.decisionsDir,
    writeIntents,
    opts?.probe,
  );
  return { paths, store, writeIntents, recovery };
}

/**
 * Diagnostic recovery report — runnable without Agent Runtime.
 */
export function diagnoseRecovery(
  dataDirOrPaths: string | V3DataPaths,
  opts?: {
    work_id?: string;
    probe?: ProcessProbe;
    effect_by_attempt?: Record<string, EffectObservation>;
    now?: string;
  },
): RecoveryDiagnosticReport {
  const { store, recovery } = createPersistenceMinStack(dataDirOrPaths, {
    probe: opts?.probe,
  });
  const scan = recovery.scan({
    work_id: opts?.work_id,
    effect_by_attempt: opts?.effect_by_attempt,
    now: opts?.now,
  });
  const workIds = opts?.work_id ? [opts.work_id] : store.listWorkIds();
  const graphs = workIds
    .map((id) => store.load(id))
    .filter((g): g is NonNullable<typeof g> => g != null);
  const open_works = graphs.filter((g) => g.work_status === "open").map((g) => g.work_id);

  return {
    kind: "RecoveryDiagnosticReport",
    at: scan.scanned_at,
    runtime_required: false,
    graphs,
    scan,
    open_works,
    decisions_persisted: scan.decisions.length,
  };
}
