/**
 * After a backend returns, the Core validates and either accepts, repairs, or blocks.
 * Repair keeps the same MSO session and writes a new prompt. It does not resume the provider chat.
 */

import { accessSync, constants as fsConstants } from "node:fs";
import { formatSessionTransitionUi } from "../../cli/product-copy.js";
import type { BackendExecutionResult } from "../backends/types.js";
import {
  runEvidenceValidator,
  type EvidenceValidatorOptions,
  type EvidenceValidatorResult,
} from "../circuit/evidence-validator.js";
import type { GoalContract } from "../goal-contract/types.js";
import type { StateDb } from "../state-db/store.js";
import { classifyFailure, type ClassifiedFailure } from "./classify.js";
import { appendLoopEvent, appendRepairHistory, writeImmutablePrompt } from "./history.js";
import { buildRepairContext, collectWorkspaceRepairEvidence } from "./repair.js";
import {
  canAdaptRepairStrategy,
  detectRepairEffect,
  loadUntrackedExcerpts,
  nextRepairStrategy,
  type RepairAttemptRecord,
  type RepairOutcomeCode,
  type RepairStrategyId,
} from "./repair-effect.js";
import { listVerificationCommands, type VerificationCommand } from "./verify-commands.js";

export interface DeliverySettlement {
  started: boolean;
  message_pt: string;
  mso_state?: string;
  goal_contract_id?: string;
  adapter_status?: string;
  backend_id?: string;
  execution_kind?: "cli_harness" | "api_runtime";
  model_used?: string;
  error_category?: string;
  remediation?: string;
  token_ledger_entry_id?: string;
  delivery?: "DELIVERY_ACCEPTED" | "BLOCKED";
  repair_attempts?: number;
  continuation?: "logical_resume";
}

export async function settleAuthorizedDelivery(opts: {
  db: StateDb;
  workspace: string;
  session_id: string;
  fencing_token: number;
  holder_id: string;
  work_id: string;
  contract: GoalContract;
  backend_id: string;
  execution_kind: "cli_harness" | "api_runtime";
  model?: string;
  /** Null when resuming a session already in VALIDATING. */
  exec: BackendExecutionResult | null;
  ledger_entry_id?: string;
  write: (line: string) => void;
  max_repairs?: number;
  commands?: VerificationCommand[];
  validator_runner?: EvidenceValidatorOptions["runner"];
  skip_diff_gate?: boolean;
  independent_review_gate?: EvidenceValidatorOptions["independent_review_gate"];
  /**
   * When set, a PASS from another session is required after deterministic validation.
   * The callback must not be the worker session. Absence keeps the recorded-review gate.
   */
  ai_verifier?: (input: {
    objective: string;
    criteria: string[];
    diff_excerpt: string;
    test_results: string;
    worker_session_id: string;
  }) => Promise<{
    verdict: "PASS" | "FAIL" | "INCONCLUSIVE";
    session_id: string;
    findings: string[];
    model_id?: string;
    limitation?: string;
  }>;
  run_validator?: typeof runEvidenceValidator;
  execute_repair: (prompt: string) => Promise<BackendExecutionResult>;
  record_ledger: (result: BackendExecutionResult) => { entry_id: string };
}): Promise<DeliverySettlement> {
  const maxRepairs = opts.max_repairs ?? 2;
  const validate = opts.run_validator ?? runEvidenceValidator;
  const signatures: string[] = [];
  const priorOutcomes: RepairAttemptRecord[] = [];
  let strategy: RepairStrategyId = "baseline";
  let lastOutcome: RepairOutcomeCode | null = null;
  let exec = opts.exec;
  let ledgerId = opts.ledger_entry_id;
  let repairs = 0;
  let promptAttempt = exec ? 1 : 0;

  const workspaceWritable = (): boolean => {
    try {
      accessSync(opts.workspace, fsConstants.W_OK);
      return true;
    } catch {
      return false;
    }
  };

  const base = {
    started: true,
    goal_contract_id: opts.contract.goal_contract_id,
    backend_id: opts.backend_id,
    execution_kind: opts.execution_kind,
    model_used: opts.model,
  };

  const note = (draft: Parameters<typeof appendLoopEvent>[1]) => {
    try {
      appendLoopEvent(opts.workspace, {
        ...draft,
        session_id: opts.session_id,
        run_id: opts.work_id,
      });
    } catch {
      opts.write("Evento de histórico não foi gravado.");
    }
  };

  const block = (failure: ClassifiedFailure, detail: string): DeliverySettlement => {
    opts.db.transitionMso({
      session_id: opts.session_id,
      to: "BLOCKED",
      fencing_token: opts.fencing_token,
      holder_id: opts.holder_id,
      reason: failure.signature.slice(0, 180),
    });
    opts.write(`${formatSessionTransitionUi("BLOCKED")} (${failure.class}: ${detail})`);
    note({
      type: "run.blocked",
      summary: `Delivery blocked: ${failure.class}`,
      severity: "warning",
      metadata: {
        provenance: "native_event",
        failure_class: failure.class,
        hypothesis: failure.hypothesis,
        evidence: failure.evidence,
      },
    });
    return {
      ...base,
      message_pt: `Entrega bloqueada (${failure.class}). ${detail}`,
      mso_state: "BLOCKED",
      adapter_status: exec?.status ?? "blocked",
      delivery: "BLOCKED",
      repair_attempts: repairs,
      error_category: exec?.error_category,
      remediation: failure.hypothesis,
      token_ledger_entry_id: ledgerId,
    };
  };

  while (true) {
    if (exec && exec.status !== "ok" && exec.code !== "TOOL_LOOP_LIMIT") {
      const failure = classifyFailure({
        backend_status: exec.status,
        backend_code: exec.code,
        error_category: exec.error_category,
        exit_code: exec.exit_code,
        reasons: [exec.message],
      });
      if (!failure.recoverable || repairs >= maxRepairs || signatures.includes(failure.signature)) {
        return block(failure, exec.message || failure.symptom);
      }
      signatures.push(failure.signature);
    } else {
      const commands = opts.commands ?? listVerificationCommands(opts.workspace);
      if (commands.length === 0) {
        return block(
          classifyFailure({
            validator_status: "NOT_PASS",
            validator_code: "NO_VERIFICATION_COMMAND",
            reasons: ["missing_verification_command"],
          }),
          "Não há comando de build, typecheck, lint ou teste para verificar a entrega.",
        );
      }
      note({
        type: "verification.started",
        summary: "Deterministic validation started",
        metadata: { provenance: "test_result", commands: commands.map((c) => c.id) },
      });
      opts.write("Validação determinística em curso.");
      let validator: EvidenceValidatorResult;
      try {
        validator = await validate({
          workspace_root: opts.workspace,
          goal_contract: opts.contract,
          commands,
          runner: opts.validator_runner,
          skip_diff_gate: opts.skip_diff_gate,
          independent_review_gate: opts.independent_review_gate,
        });
      } catch (err) {
        return block(
          classifyFailure({
            validator_status: "NOT_PASS",
            validator_code: "VALIDATOR_THREW",
            reasons: [err instanceof Error ? err.message : String(err)],
          }),
          "O validador não concluiu.",
        );
      }
      if (validator.status === "TRUE_FULL_PASS") {
        if (opts.ai_verifier) {
          const evidence = collectWorkspaceRepairEvidence(opts.workspace, `${opts.session_id}-verify`);
          const untrackedExcerpts = loadUntrackedExcerpts(evidence);
          const verifierDiff =
            evidence.diff_excerpt.trim() ||
            (untrackedExcerpts.length
              ? `Untracked recoverable excerpts:\n${untrackedExcerpts.join("\n")}`
              : "");
          const invokeVerifier = () =>
            opts.ai_verifier!({
              objective: opts.contract.objective,
              criteria: opts.contract.criteria.map((item) => item.description ?? item.id),
              diff_excerpt: verifierDiff,
              test_results: validator.command_results
                .map((result) => `${result.id} exit=${result.exit_code ?? "null"} ${result.status}`)
                .join("; "),
              worker_session_id: opts.session_id,
            });
          let verdict: Awaited<ReturnType<NonNullable<typeof opts.ai_verifier>>>;
          try {
            verdict = await invokeVerifier();
            // One retry on INCONCLUSIVE only. FAIL stays FAIL; Core still requires PASS.
            if (verdict.verdict === "INCONCLUSIVE") {
              note({
                type: "verification.failed",
                summary: "AI verifier INCONCLUSIVE — retrying once",
                severity: "warning",
                metadata: {
                  provenance: "native_event",
                  verdict: "INCONCLUSIVE",
                  retry: true,
                  verifier_session_id: verdict.session_id,
                  limitation: verdict.limitation ?? null,
                },
              });
              verdict = await invokeVerifier();
            }
          } catch (err) {
            return block(
              classifyFailure({
                validator_status: "NOT_PASS",
                validator_code: "VERIFIER_UNAVAILABLE",
                reasons: [err instanceof Error ? err.message : String(err)],
              }),
              "O verificador automático não concluiu.",
            );
          }
          note({
            type: verdict.verdict === "PASS" ? "verification.completed" : "verification.failed",
            summary: `AI verifier ${verdict.verdict}`,
            severity: verdict.verdict === "PASS" ? "info" : "warning",
            metadata: {
              provenance: "native_event",
              verdict: verdict.verdict,
              model_id: verdict.model_id ?? null,
              verifier_session_id: verdict.session_id,
              limitation: verdict.limitation ?? null,
              findings: verdict.findings.slice(0, 8),
            },
          });
          if (verdict.session_id === opts.session_id || verdict.verdict !== "PASS") {
            return block(
              classifyFailure({
                validator_status: "NOT_PASS",
                validator_code: "AI_VERIFIER_NOT_PASS",
                reasons: [
                  `verdict=${verdict.verdict}`,
                  verdict.session_id === opts.session_id ? "verifier_session_matches_worker" : "verifier_not_pass",
                  ...verdict.findings.slice(0, 4),
                ],
              }),
              `O verificador devolveu ${verdict.verdict}. O Core não aceitou a entrega.`,
            );
          }
        } else if (opts.contract.require_independent_review === true) {
          opts.independent_review_gate?.bindContract(opts.contract);
          const review = opts.independent_review_gate?.evaluateForPass("TRUE_FULL_PASS", {
            work_id: opts.contract.work_id,
            goal_contract_id: opts.contract.goal_contract_id,
          });
          if (!review?.allowed) {
            return block(
              classifyFailure({
                validator_status: "NOT_PASS",
                validator_code: "MISSING_INDEPENDENT_REVIEW",
                reasons: review?.reasons ?? ["missing_independent_review_gate"],
              }),
              "A revisão independente ainda não tem um PASS de outro agente e de outra sessão.",
            );
          }
        }
        opts.db.transitionMso({
          session_id: opts.session_id,
          to: "TRUE-FULL-PASS",
          fencing_token: opts.fencing_token,
          holder_id: opts.holder_id,
          reason: "evidence_validator_pass",
        });
        opts.write(formatSessionTransitionUi("TRUE-FULL-PASS"));
        note({
          type: "verification.completed",
          summary: "Deterministic validation passed",
          metadata: { provenance: "test_result", code: validator.code },
        });
        note({
          type: "run.completed",
          summary: "Core accepted the delivery after validation",
          metadata: { provenance: "native_event", delivery: "DELIVERY_ACCEPTED" },
        });
        return {
          ...base,
          message_pt: "Entrega aceite pelo Core depois da validação determinística.",
          mso_state: "TRUE-FULL-PASS",
          adapter_status: exec?.status ?? "ok",
          delivery: "DELIVERY_ACCEPTED",
          repair_attempts: repairs,
          ...(repairs > 0 ? { continuation: "logical_resume" as const } : {}),
          model_used: exec?.model_served ?? exec?.model_requested ?? opts.model,
          token_ledger_entry_id: ledgerId,
        };
      }
      const failure = classifyFailure({
        validator_status: validator.status,
        validator_code: validator.code,
        reasons: validator.reasons,
        exit_code: validator.command_results.find((row) => row.exit_code !== 0)?.exit_code ?? null,
      });
      note({
        type: "verification.failed",
        summary: `Validation ${validator.status}: ${failure.class}`,
        severity: "warning",
        metadata: {
          provenance: "test_result",
          reasons: validator.reasons.slice(0, 8),
          hypothesis: failure.hypothesis,
        },
      });
      const sameSignature = signatures.includes(failure.signature);
      const adaptLeft = canAdaptRepairStrategy(strategy, lastOutcome);
      if (sameSignature && lastOutcome && lastOutcome !== "REPAIR_NO_EFFECT") {
        lastOutcome = "REPAIR_SAME_ERROR";
      }
      if (
        sameSignature &&
        (lastOutcome === "REPAIR_SAME_ERROR" || lastOutcome === "REPAIR_EFFECTIVE") &&
        adaptLeft
      ) {
        const previousStrategy: RepairStrategyId = strategy;
        const adapted: RepairStrategyId = nextRepairStrategy(strategy, "REPAIR_SAME_ERROR");
        strategy = adapted;
        if (adapted !== previousStrategy) {
          note({
            type: "recovery.strategy_updated",
            summary: `Repair strategy ${previousStrategy} → ${adapted}`,
            metadata: {
              provenance: "native_event",
              from: previousStrategy,
              to: adapted,
              reason: "REPAIR_SAME_ERROR",
            },
          });
          opts.write(`Estratégia de reparo actualizada: ${previousStrategy} → ${adapted}`);
        }
      }
      const unproductive =
        (lastOutcome === "REPAIR_NO_EFFECT" && !adaptLeft) ||
        (sameSignature &&
          (lastOutcome === "REPAIR_SAME_ERROR" || lastOutcome === "REPAIR_EFFECTIVE") &&
          !canAdaptRepairStrategy(strategy, lastOutcome));
      if (!failure.recoverable || repairs >= maxRepairs || unproductive) {
        return block(failure, validator.reasons[0] ?? validator.code);
      }
      if (!sameSignature) signatures.push(failure.signature);
      const failed = validator.command_results.find((row) => row.exit_code !== 0);
      const evidenceBefore = collectWorkspaceRepairEvidence(
        opts.workspace,
        `${opts.session_id}-attempt-${promptAttempt}`,
      );
      if (!workspaceWritable()) {
        note({
          type: "recovery.failed",
          summary: "Workspace is not writable; cannot apply repair",
          severity: "warning",
          metadata: {
            provenance: "native_event",
            code: "WORKSPACE_NOT_WRITABLE",
            workspace: opts.workspace,
          },
        });
        return block(
          {
            ...failure,
            class: "permission",
            recoverable: false,
            symptom: "workspace_not_writable",
            signature: `permission:workspace_not_writable:${failure.signature}`,
          },
          "workspace_not_writable",
        );
      }
      const repair = buildRepairContext({
        contract_id: opts.contract.goal_contract_id,
        contract_version: opts.contract.version,
        objective: opts.contract.objective,
        criteria: opts.contract.criteria.map((c) => c.description),
        failure,
        evidence: evidenceBefore,
        validation_command: failed ? failed.argv.join(" ") : commands.map((c) => c.argv.join(" ")).join(" && "),
        exit_code: failed?.exit_code ?? null,
        output_excerpt: [
          failed?.stdout_excerpt,
          failed?.stderr_excerpt,
          validator.reasons.join("\n"),
          failed?.id ?? "",
        ]
          .filter(Boolean)
          .join("\n"),
        test_results: validator.command_results
          .map((row) => `${row.id} exit=${row.exit_code} ${row.status}`)
          .join("; "),
        prior_attempts: signatures,
        prior_outcomes: priorOutcomes,
        strategy,
        constraints: opts.contract.constraints,
        workspace_writable: true,
      });
      const promptPath = writeImmutablePrompt(
        opts.workspace,
        opts.session_id,
        promptAttempt,
        repair.text,
      );
      note({
        type: "recovery.started",
        summary: `Logical resume attempt ${repairs + 1} for ${failure.class}`,
        metadata: {
          provenance: "native_event",
          continuation: "logical_resume",
          native_resume: false,
          prompt_path: promptPath,
          strategy,
          workspace_hash: evidenceBefore.workspace_hash,
        },
      });
      opts.db.transitionMso({
        session_id: opts.session_id,
        to: "DELEGATING",
        fencing_token: opts.fencing_token,
        holder_id: opts.holder_id,
        reason: "repair_logical_resume",
      });
      opts.db.transitionMso({
        session_id: opts.session_id,
        to: "WAITING_AGENTS",
        fencing_token: opts.fencing_token,
        holder_id: opts.holder_id,
        reason: "repair_dispatched",
      });
      opts.write(
        `${formatSessionTransitionUi("DELEGATING")} (reparo ${repairs + 1}, strategy=${strategy}, mesma sessão, invocação nova)`,
      );
      exec = await opts.execute_repair(repair.text);
      const entry = opts.record_ledger(exec);
      ledgerId = entry.entry_id;
      const evidenceAfter = collectWorkspaceRepairEvidence(
        opts.workspace,
        `${opts.session_id}-attempt-${promptAttempt}-after`,
      );
      const effect = detectRepairEffect({
        before: evidenceBefore,
        after: evidenceAfter,
        // Persistence is decided on the next validation; here only workspace effect.
        failure_persists: false,
      });
      lastOutcome = effect.outcome;
      const record: RepairAttemptRecord = {
        attempt: repairs + 1,
        outcome: effect.outcome,
        strategy,
        hash_before: evidenceBefore.workspace_hash,
        hash_after: evidenceAfter.workspace_hash,
        signature: failure.signature,
        at: new Date().toISOString(),
      };
      priorOutcomes.push(record);
      appendRepairHistory(opts.workspace, opts.session_id, {
        attempt: record.attempt,
        signature: failure.signature,
        failure_class: failure.class,
        continuation: "logical_resume",
        prompt_path: promptPath,
        at: record.at,
        outcome: effect.outcome,
        strategy,
        workspace_hash_before: evidenceBefore.workspace_hash,
        workspace_hash_after: evidenceAfter.workspace_hash,
      });
      if (effect.outcome === "REPAIR_NO_EFFECT") {
        note({
          type: "recovery.no_effect",
          summary: `REPAIR_NO_EFFECT on attempt ${repairs + 1}`,
          severity: "warning",
          metadata: {
            provenance: "native_event",
            code: "REPAIR_NO_EFFECT",
            detail: effect.detail,
            strategy,
            workspace_hash: evidenceBefore.workspace_hash,
          },
        });
        const previousStrategy: RepairStrategyId = strategy;
        const adapted: RepairStrategyId = nextRepairStrategy(strategy, effect.outcome);
        strategy = adapted;
        if (adapted !== previousStrategy) {
          note({
            type: "recovery.strategy_updated",
            summary: `Repair strategy ${previousStrategy} → ${adapted}`,
            metadata: {
              provenance: "native_event",
              from: previousStrategy,
              to: adapted,
              reason: "REPAIR_NO_EFFECT",
            },
          });
          opts.write(`Estratégia de reparo actualizada: ${previousStrategy} → ${adapted}`);
        }
      } else if (effect.outcome === "REPAIR_SAME_ERROR" || effect.outcome === "REPAIR_UNRELATED") {
        const previousStrategy: RepairStrategyId = strategy;
        const adapted: RepairStrategyId = nextRepairStrategy(strategy, effect.outcome);
        strategy = adapted;
        if (adapted !== previousStrategy) {
          note({
            type: "recovery.strategy_updated",
            summary: `Repair strategy ${previousStrategy} → ${adapted}`,
            metadata: {
              provenance: "native_event",
              from: previousStrategy,
              to: adapted,
              reason: effect.outcome,
            },
          });
        }
      }
      opts.db.transitionMso({
        session_id: opts.session_id,
        to: "VALIDATING",
        fencing_token: opts.fencing_token,
        holder_id: opts.holder_id,
        reason: "repair_backend_returned",
      });
      repairs += 1;
      promptAttempt += 1;
      continue;
    }

    const failure = classifyFailure({
      backend_status: exec?.status,
      backend_code: exec?.code,
      error_category: exec?.error_category,
      reasons: [exec?.message ?? "backend_not_ok"],
    });
    const repair = buildRepairContext({
      contract_id: opts.contract.goal_contract_id,
      contract_version: opts.contract.version,
      objective: opts.contract.objective,
      criteria: opts.contract.criteria.map((c) => c.description),
      failure,
      evidence: collectWorkspaceRepairEvidence(
        opts.workspace,
        `${opts.session_id}-attempt-${promptAttempt}`,
      ),
      output_excerpt: exec?.stderr || exec?.stdout || "",
      exit_code: exec?.exit_code ?? null,
      prior_attempts: signatures,
      constraints: opts.contract.constraints,
    });
    const promptPath = writeImmutablePrompt(
      opts.workspace,
      opts.session_id,
      promptAttempt,
      repair.text,
    );
    appendRepairHistory(opts.workspace, opts.session_id, {
      attempt: repairs + 1,
      signature: failure.signature,
      failure_class: failure.class,
      continuation: "logical_resume",
      prompt_path: promptPath,
      at: new Date().toISOString(),
    });
    note({
      type: "recovery.started",
      summary: `Logical resume after ${failure.class}`,
      metadata: { provenance: "native_event", continuation: "logical_resume", native_resume: false },
    });
    opts.db.transitionMso({
      session_id: opts.session_id,
      to: "DELEGATING",
      fencing_token: opts.fencing_token,
      holder_id: opts.holder_id,
      reason: "repair_after_backend",
    });
    opts.db.transitionMso({
      session_id: opts.session_id,
      to: "WAITING_AGENTS",
      fencing_token: opts.fencing_token,
      holder_id: opts.holder_id,
      reason: "repair_dispatched",
    });
    exec = await opts.execute_repair(repair.text);
    ledgerId = opts.record_ledger(exec).entry_id;
    opts.db.transitionMso({
      session_id: opts.session_id,
      to: "VALIDATING",
      fencing_token: opts.fencing_token,
      holder_id: opts.holder_id,
      reason: "repair_backend_returned",
    });
    repairs += 1;
    promptAttempt += 1;
  }
}
