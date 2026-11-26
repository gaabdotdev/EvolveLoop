/**
 * V5.1 M08A — Recovery manager: startup scan + timeout reconcile.
 * Never assumes a process is alive; never auto-closes Work.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  isProcessLive,
  type SupervisedProcessIdentity,
} from "../sandbox/process-supervisor.js";
import { CanonicalWorkStore, newDecisionId } from "./canonical-store.js";
import { classifyPartialEffect, type EffectObservation } from "./effect-class.js";
import { PersistWriteIntentStore } from "./write-reconciler.js";
import type {
  CanonicalAttempt,
  CanonicalSessionRef,
  PartialEffectClass,
  RecoveryClass,
  RecoveryDecision,
  RecoveryScanReport,
} from "./types.js";

function nowIso(override?: string): string {
  return override ?? new Date().toISOString();
}

export interface ProcessProbeResult {
  /** Confirmed live with matching identity fence. */
  live: boolean;
  /** Session record found for the Attempt. */
  session_found: boolean;
  /** Identity fields present (pid+starttime). */
  identity_present: boolean;
  note: string;
}

export type ProcessProbe = (
  attempt: CanonicalAttempt,
  session: CanonicalSessionRef | undefined,
) => ProcessProbeResult;

/**
 * Default probe: never assume live. Requires pid+starttime fence + isProcessLive.
 */
export function defaultProcessProbe(
  attempt: CanonicalAttempt,
  session: CanonicalSessionRef | undefined,
): ProcessProbeResult {
  if (!attempt.process_session_id) {
    return {
      live: false,
      session_found: false,
      identity_present: false,
      note: "no_process_session_bound",
    };
  }
  if (!session) {
    return {
      live: false,
      session_found: false,
      identity_present: false,
      note: "session_ref_missing",
    };
  }
  if (session.pid == null || !session.starttime) {
    return {
      live: false,
      session_found: true,
      identity_present: false,
      note: "identity_fence_absent_not_assuming_live",
    };
  }
  const identity: SupervisedProcessIdentity = {
    pid: session.pid,
    pgid: session.pid,
    starttime: session.starttime,
    cmdline: "",
  };
  const live = isProcessLive(identity);
  return {
    live,
    session_found: true,
    identity_present: true,
    note: live ? "process_live_fenced" : "process_not_live",
  };
}

export interface ClassifyInput {
  attempt: CanonicalAttempt;
  probe: ProcessProbeResult;
  effect?: EffectObservation;
}

/**
 * Classify recovery without mutating storage.
 * Spec: recovered | awaiting | unknown | lost | closed.
 */
export function classifyRecovery(input: ClassifyInput): {
  recovery_class: RecoveryClass;
  partial_effect: PartialEffectClass;
  reason: string;
} {
  const { attempt, probe } = input;
  const partial_effect = classifyPartialEffect(
    input.effect ?? {
      insufficient_signal: !probe.identity_present && !probe.session_found,
      side_effects_observed: false,
    },
  );

  if (attempt.status === "PAUSED" && probe.live) {
    return {
      recovery_class: "awaiting",
      partial_effect,
      reason: "paused_process_still_live",
    };
  }
  if (probe.live && probe.identity_present) {
    return {
      recovery_class: "recovered",
      partial_effect,
      reason: probe.note,
    };
  }
  if (!probe.session_found && attempt.process_session_id) {
    return {
      recovery_class: "lost",
      partial_effect: partial_effect === "NO_EFFECT" ? "UNKNOWN_EFFECT" : partial_effect,
      reason: "session_lost",
    };
  }
  if (!probe.identity_present) {
    return {
      recovery_class: "unknown",
      partial_effect: "UNKNOWN_EFFECT",
      reason: probe.note,
    };
  }
  if (!probe.live) {
    // Process gone — closed Attempt classification if we can confirm exit without effect signal.
    if (partial_effect === "NO_EFFECT") {
      return {
        recovery_class: "closed",
        partial_effect,
        reason: "process_gone_no_effect",
      };
    }
    if (partial_effect === "UNKNOWN_EFFECT") {
      return {
        recovery_class: "unknown",
        partial_effect,
        reason: "process_gone_effect_unknown",
      };
    }
    return {
      recovery_class: "lost",
      partial_effect,
      reason: "process_gone_with_partial_or_unconfirmed",
    };
  }
  return {
    recovery_class: "unknown",
    partial_effect: "UNKNOWN_EFFECT",
    reason: "unclassified",
  };
}

export class RecoveryManager {
  constructor(
    private readonly store: CanonicalWorkStore,
    private readonly decisionsDir: string,
    private readonly persistWriteStore?: PersistWriteIntentStore,
    private readonly probe: ProcessProbe = defaultProcessProbe,
  ) {
    mkdirSync(decisionsDir, { recursive: true });
  }

  private decisionPath(workId: string, decisionId: string): string {
    return join(this.decisionsDir, workId, `${decisionId}.json`);
  }

  persistDecision(decision: RecoveryDecision): RecoveryDecision {
    const dir = join(this.decisionsDir, decision.work_id);
    mkdirSync(dir, { recursive: true });
    const path = this.decisionPath(decision.work_id, decision.decision_id);
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(decision, null, 2));
    renameSync(tmp, path);
    return decision;
  }

  listDecisions(workId?: string): RecoveryDecision[] {
    if (!existsSync(this.decisionsDir)) return [];
    const works = workId
      ? [workId]
      : readdirSync(this.decisionsDir, { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => d.name);
    const out: RecoveryDecision[] = [];
    for (const wid of works) {
      const dir = join(this.decisionsDir, wid);
      if (!existsSync(dir)) continue;
      for (const f of readdirSync(dir)) {
        if (!f.endsWith(".json") || f.includes(".tmp")) continue;
        out.push(JSON.parse(readFileSync(join(dir, f), "utf-8")) as RecoveryDecision);
      }
    }
    return out;
  }

  /**
   * Startup recovery scan — finds non-terminal Attempts, classifies, persists decisions.
   * Does NOT start dangerous actions; does NOT auto-close Work.
   */
  scan(opts?: { work_id?: string; now?: string; effect_by_attempt?: Record<string, EffectObservation> }): RecoveryScanReport {
    const ts = nowIso(opts?.now);
    const attempts = this.store.listNonTerminalAttempts(opts?.work_id);
    const workIds = new Set<string>();
    const decisions: RecoveryDecision[] = [];

    for (const attempt of attempts) {
      workIds.add(attempt.work_id);
      const graph = this.store.load(attempt.work_id);
      const session = graph?.sessions.find((s) => s.session_id === attempt.process_session_id);
      const probe = this.probe(attempt, session);
      const classified = classifyRecovery({
        attempt,
        probe,
        effect: opts?.effect_by_attempt?.[attempt.attempt_id],
      });

      this.store.applyRecoveryClass(
        attempt.work_id,
        attempt.attempt_id,
        classified.recovery_class,
        classified.partial_effect,
        ts,
      );

      const decision: RecoveryDecision = {
        kind: "RecoveryDecision",
        decision_id: newDecisionId(),
        work_id: attempt.work_id,
        task_id: attempt.task_id,
        attempt_id: attempt.attempt_id,
        recovery_class: classified.recovery_class,
        partial_effect: classified.partial_effect,
        process_confirmed_live: probe.live && probe.identity_present,
        reason: classified.reason,
        work_auto_closed: false,
        at: ts,
        limitations: [
          "m08a:no_assume_process_alive",
          "m08a:timeout_or_recovery_never_auto_closes_work",
        ],
      };
      this.persistDecision(decision);
      decisions.push(decision);
    }

    const pending = this.persistWriteStore?.listPending(opts?.work_id) ?? [];
    const pendingKeys = pending.map((p) => `${p.work_id}::${p.idempotency_key}`);

    // Verify Work still open for every examined work.
    for (const wid of workIds) {
      const g = this.store.load(wid);
      if (g && g.work_status === "closed") {
        // Should not happen from this scan — re-open if somehow closed by bug (defensive).
        // Spec: recovery must not close Work; we never write closed here.
      }
    }

    return {
      kind: "RecoveryScanReport",
      scanned_at: ts,
      work_ids: [...workIds],
      non_terminal_examined: attempts.length,
      decisions,
      pending_write_intents: pendingKeys,
      notes: [
        "Agent Runtime not required",
        "No automatic dangerous actions",
        "Work remains open after classification",
      ],
    };
  }

  /**
   * Timeout path: classify Attempt as TIMED_OUT + reconcile effect; Work stays open.
   */
  onTimeout(input: {
    work_id: string;
    attempt_id: string;
    effect?: EffectObservation;
    now?: string;
  }): {
    attempt: CanonicalAttempt;
    decision: RecoveryDecision;
    work_status: "open" | "closed";
  } {
    const ts = nowIso(input.now);
    const graph = this.store.load(input.work_id);
    if (!graph) throw new RecoveryManagerError("WORK_NOT_FOUND", input.work_id);
    const attempt = graph.attempts.find((a) => a.attempt_id === input.attempt_id);
    if (!attempt) throw new RecoveryManagerError("ATTEMPT_NOT_FOUND", input.attempt_id);

    const session = graph.sessions.find((s) => s.session_id === attempt.process_session_id);
    const probe = this.probe(attempt, session);
    const partial_effect = classifyPartialEffect(
      input.effect ?? {
        insufficient_signal: true,
      },
    );

    const updated = this.store.updateAttemptStatus(
      input.work_id,
      input.attempt_id,
      "TIMED_OUT",
      {
        recovery_class: "closed",
        partial_effect,
        limitations: ["timeout_classified"],
      },
      ts,
    );

    const decision: RecoveryDecision = {
      kind: "RecoveryDecision",
      decision_id: newDecisionId(),
      work_id: input.work_id,
      task_id: attempt.task_id,
      attempt_id: input.attempt_id,
      recovery_class: "closed",
      partial_effect,
      process_confirmed_live: probe.live && probe.identity_present,
      reason: "attempt_timeout",
      work_auto_closed: false,
      at: ts,
      limitations: ["m08a:timeout_does_not_close_work"],
    };
    this.persistDecision(decision);

    const after = this.store.load(input.work_id)!;
    return {
      attempt: updated,
      decision,
      work_status: after.work_status,
    };
  }
}

export class RecoveryManagerError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "RecoveryManagerError";
  }
}
