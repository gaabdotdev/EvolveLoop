/**
 * Post–Grill-Me kickoff: when a Goal Contract is MSO-confirmed, "continuar/ok"
 * must start authorized execution — not re-enter Grill-Me.
 *
 * V6.1 (ADR-003): Resolves the active OrchestratorBackend via user-config +
 * OrchestratorBackendRegistry (Cursor | Antigravity | OpenRouter | custom).
 * Preserves ADR-002 (Core deterministic Single Ownership), ADR-V3-0008 (harness consent),
 * and strict fail-closed semantics (no silent fallback to another backend).
 */

import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import {
  createDefaultBackendRegistry,
  resolveActiveOrchestratorBackend,
  type BackendExecutionResult,
  type OrchestratorBackendRegistry,
} from "../backends/index.js";
import type { LoadUserConfigOptions } from "./user-config.js";
import { defaultExecutionRunner } from "../execution-runner/index.js";
import type { MsoState } from "../mso/states.js";
import {
  applyHarnessConsentEnv,
  harnessConsentGranted,
  persistHarnessConsent,
} from "../security/harness-consent.js";
import { defaultStateDbPath, StateDb } from "../state-db/store.js";
import type { PersistedGoalContract } from "../state-db/types.js";
import { formatSessionTransitionUi } from "../../cli/product-copy.js";
import type { GoalContract } from "../goal-contract/types.js";
import {
  runNativeToolLoop,
  settleAuthorizedDelivery,
  writeImmutablePrompt,
  type NativeTool,
} from "../closed-loop/index.js";
import type { EvidenceValidatorOptions } from "../circuit/evidence-validator.js";
import { runEvidenceValidator } from "../circuit/evidence-validator.js";
import type { VerificationCommand } from "../closed-loop/verify-commands.js";

export function isProceedAfterConfirmIntent(line: string): boolean {
  const t = line.trim();
  if (!t) return false;
  return /^(?:ok(?:ay)?|sim|yes|y|continuar|continue|começar|comecar|pode\s+continuar|ok,?\s*continue|vamos(?:\s+l[aá])?|start|go|executar|iniciar)(?:\s*[.!]*)?$/i.test(
    t,
  );
}

function latestConfirmedContract(db: StateDb): PersistedGoalContract | undefined {
  return db.listValidatedGoalContracts().find((c) => c.mso_confirmed);
}

/** 10 min killed a live StockFlow implementation before templates/tests existed. */
export const HARNESS_TIMEOUT_DEFAULT_MS = 45 * 60_000;
export const HARNESS_TIMEOUT_MIN_MS = 60_000;
export const HARNESS_TIMEOUT_MAX_MS = 60 * 60_000;

/**
 * Bounded harness timeout. Empty or non-numeric values use the default.
 * Values outside the range are clamped so the limit cannot be removed.
 */
export function resolveHarnessTimeoutMs(
  env: NodeJS.ProcessEnv = process.env,
): number {
  const raw = env.EVOLVELOOP_HARNESS_TIMEOUT_MS;
  if (raw == null || raw.trim() === "") return HARNESS_TIMEOUT_DEFAULT_MS;
  const n = Number(raw);
  if (!Number.isFinite(n)) return HARNESS_TIMEOUT_DEFAULT_MS;
  return Math.min(
    HARNESS_TIMEOUT_MAX_MS,
    Math.max(HARNESS_TIMEOUT_MIN_MS, Math.floor(n)),
  );
}

function transitionChain(
  db: StateDb,
  sessionId: string,
  fencingToken: number,
  holderId: string,
  states: MsoState[],
  write: (line: string) => void,
): void {
  for (const to of states) {
    const s = db.transitionMso({
      session_id: sessionId,
      to,
      fencing_token: fencingToken,
      holder_id: holderId,
      reason: "shell_authorized_kickoff",
      event: "evolve_shell_continue",
    });
    write(formatSessionTransitionUi(s.state));
  }
}

function blockSession(
  db: StateDb,
  sessionId: string,
  fencingToken: number,
  holderId: string,
  preReason: string,
  valReason: string,
  blockReason: string,
): void {
  db.transitionMso({
    session_id: sessionId,
    to: "WAITING_AGENTS",
    fencing_token: fencingToken,
    holder_id: holderId,
    reason: preReason,
  });
  db.transitionMso({
    session_id: sessionId,
    to: "VALIDATING",
    fencing_token: fencingToken,
    holder_id: holderId,
    reason: valReason,
  });
  db.transitionMso({
    session_id: sessionId,
    to: "BLOCKED",
    fencing_token: fencingToken,
    holder_id: holderId,
    reason: blockReason,
  });
}

export interface ShellStartExecutionResult {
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

/**
 * Start MSO + delegate the confirmed Goal Contract objective via the configured
 * Universal OrchestratorBackend.
 */
export async function startAuthorizedExecution(opts: {
  workspace: string;
  write: (line: string) => void;
  /** Stop after DELEGATING without invoking the live backend (unit tests). */
  dry_run?: boolean;
  /**
   * When consent is missing for cli_harness backends, ask the operator (interactive shell).
   * Return true to grant+persist; false to abort before spawn.
   */
  requestConsent?: () => Promise<boolean>;
  /** Injectable backend registry for unit/integration tests. */
  registry?: OrchestratorBackendRegistry;
  /** Repair invocations after a failed validation. Default 2. */
  max_repairs?: number;
  validator_commands?: VerificationCommand[];
  validator_runner?: EvidenceValidatorOptions["runner"];
  run_validator?: typeof runEvidenceValidator;
  skip_diff_gate?: boolean;
  independent_review_gate?: EvidenceValidatorOptions["independent_review_gate"];
  native_tools?: NativeTool[];
  /** Injectable user config options (e.g. temp config.json / env in tests). */
  configOptions?: LoadUserConfigOptions;
}): Promise<ShellStartExecutionResult> {
  const workspace = resolve(opts.workspace);
  const write = opts.write;
  const db = new StateDb(defaultStateDbPath(workspace));
  const holder_id = `shell-${process.pid}`;

  try {
    const contract = latestConfirmedContract(db);
    if (!contract) {
      return {
        started: false,
        message_pt:
          "Nenhum Plan com Orchestrator confirmado. Envie uma intenção nova ou confirme o Plan primeiro.",
      };
    }

    const existing = db.getLatestMsoSessionForWorkspace(workspace);
    const resumeValidating = existing?.state === "VALIDATING";
    if (
      existing &&
      !resumeValidating &&
      existing.state !== "INIT" &&
      existing.state !== "TRUE-FULL-PASS" &&
      existing.state !== "BLOCKED"
    ) {
      return {
        started: false,
        message_pt: `Já existe Session ativa (${existing.session_id} · ${existing.state}). Use 'status' ou aguarde.`,
        mso_state: existing.state,
        goal_contract_id: existing.goal_contract_id,
      };
    }

    write(`Iniciando execução autorizada para ${contract.goal_contract_id}…`);
    write(
      `Objetivo: ${contract.objective.slice(0, 160)}${contract.objective.length > 160 ? "…" : ""}`,
    );

    const payload =
      contract.payload && typeof contract.payload === "object"
        ? (contract.payload as Record<string, unknown>)
        : {};
    const scope = Array.isArray(payload.scope) ? (payload.scope as string[]) : [];
    const constraints = Array.isArray(payload.constraints)
      ? (payload.constraints as string[])
      : [];
    const criteria = Array.isArray(payload.criteria)
      ? (payload.criteria as Array<{ id?: string; description?: string; mandatory?: boolean }>)
      : [];

    const lease = db.acquireWorkspaceLease({
      workspace_id: workspace,
      on_stale_cleared: (info) => write(info.message),
      holder_id,
      lease_ms: 30 * 60_000,
    });
    let work_id: string;
    let task_id: string;
    let session: ReturnType<StateDb["createMsoSession"]>;
    if (resumeValidating && existing) {
      session = existing;
      work_id = existing.work_id ?? `work-${randomUUID().slice(0, 8)}`;
      task_id = `task-${randomUUID().slice(0, 8)}`;
      write(`Retomando sessão ${session.session_id} em validação.`);
    } else {
      work_id = `work-${randomUUID().slice(0, 8)}`;
      task_id = `task-${randomUUID().slice(0, 8)}`;
      session = db.createMsoSession({
        workspace_id: workspace,
        fencing_token: lease.fencing_token,
        holder_id,
        goal_contract_id: contract.goal_contract_id,
        work_id,
      });
      write(`Session ${session.session_id} criada (início).`);
      transitionChain(
        db,
        session.session_id,
        lease.fencing_token,
        holder_id,
        ["LOADING_GOALS", "ANALYZING", "DECOMPOSING", "DELEGATING"],
        write,
      );
    }

    if (opts.dry_run && !resumeValidating) {
      write("dry_run: parando em DELEGATING (sem adapter live).");
      return {
        started: true,
        message_pt: "dry_run: Session em delegando — execução live não invocada.",
        mso_state: "DELEGATING",
        goal_contract_id: contract.goal_contract_id,
        adapter_status: "dry_run",
      };
    }

    const registry =
      opts.registry ??
      createDefaultBackendRegistry({
        runner: defaultExecutionRunner,
        env: opts.configOptions?.env,
        secretsPath: opts.configOptions?.secretsPath,
        home: opts.configOptions?.home,
      });

    // Resolve active backend WITHOUT silent fallback.
    const resolved = await resolveActiveOrchestratorBackend({
      registry,
      configOptions: opts.configOptions,
      requireAvailable: false,
    });

    if (!resolved.ok) {
      blockSession(
        db,
        session.session_id,
        lease.fencing_token,
        holder_id,
        "backend_resolve_fail_pre_wait",
        "backend_config_invalid",
        `backend:${resolved.code}`,
      );
      write(
        `${formatSessionTransitionUi("BLOCKED")} (${resolved.code}: ${resolved.message})`,
      );
      write(`Ação corretiva: ${resolved.remediation}`);
      return {
        started: false,
        message_pt: `Backend indisponível (${resolved.code}): ${resolved.message}. ${resolved.remediation}`,
        mso_state: "BLOCKED",
        goal_contract_id: contract.goal_contract_id,
        adapter_status: resolved.code,
        backend_id: resolved.backend_id,
        error_category: resolved.category,
        remediation: resolved.remediation,
      };
    }

    const { backend, config } = resolved;

    // Enforce ADR-V3-0008 harness consent ONLY for cli_harness backends
    if (backend.execution_kind === "cli_harness") {
      const env = opts.configOptions?.env ?? process.env;
      if (!harnessConsentGranted(env)) {
        write(
          `Consentimento do harness em falta: o EvolveLoop não spawna ${backend.display_name} sem autorização explícita (EVOLVELOOP_HARNESS_CONSENT=true).`,
        );
        if (opts.requestConsent) {
          const ok = await opts.requestConsent();
          if (!ok) {
            blockSession(
              db,
              session.session_id,
              lease.fencing_token,
              holder_id,
              "consent_prompt_declined_pre",
              "consent_declined",
              "CONSENT_REQUIRED",
            );
            return {
              started: false,
              message_pt:
                "Execução cancelada — sem consentimento. Diga 'continuar' de novo e aceite, ou grave harness_consent: true em ~/.config/evolveloop/config.yaml",
              mso_state: "BLOCKED",
              goal_contract_id: contract.goal_contract_id,
              backend_id: backend.id,
              execution_kind: backend.execution_kind,
              error_category: "consent_required",
            };
          }
          const saved = persistHarnessConsent(true);
          write(`Consentimento gravado em ${saved.path} (chmod 600).`);
        } else {
          blockSession(
            db,
            session.session_id,
            lease.fencing_token,
            holder_id,
            "consent_missing_noninteractive",
            "consent_missing",
            "CONSENT_REQUIRED",
          );
          return {
            started: false,
            message_pt:
              "CONSENT_REQUIRED: defina EVOLVELOOP_HARNESS_CONSENT=true ou harness_consent: true em ~/.config/evolveloop/config.yaml, depois diga 'continuar'.",
            mso_state: "BLOCKED",
            goal_contract_id: contract.goal_contract_id,
            backend_id: backend.id,
            execution_kind: backend.execution_kind,
            error_category: "consent_required",
          };
        }
      } else {
        applyHarnessConsentEnv(true, env);
      }
    }

    // Re-check health after consent check (fail-closed; no silent substitution)
    const health = await backend.healthCheck();
    if (!health.ok) {
      blockSession(
        db,
        session.session_id,
        lease.fencing_token,
        holder_id,
        "backend_health_fail_pre_wait",
        "backend_unavailable",
        `backend:${health.code}`,
      );
      write(
        `${formatSessionTransitionUi("BLOCKED")} (${health.code}: ${health.message})`,
      );
      if (health.remediation) {
        write(`Ação corretiva: ${health.remediation}`);
      }
      return {
        started: false,
        message_pt: `Backend '${backend.id}' indisponível (${health.code}): ${health.message}.${health.remediation ? ` ${health.remediation}` : ""}`,
        mso_state: "BLOCKED",
        goal_contract_id: contract.goal_contract_id,
        adapter_status: health.code,
        backend_id: backend.id,
        execution_kind: backend.execution_kind,
        error_category: health.category,
        remediation: health.remediation,
      };
    }

    const goal = contract.payload as GoalContract;
    if (!goal || goal.kind !== "GoalContract") {
      return {
        started: false,
        message_pt: "Contrato confirmado sem payload GoalContract. A entrega não foi aceite.",
        mso_state: session.state,
        goal_contract_id: contract.goal_contract_id,
      };
    }

    const timeout_ms = resolveHarnessTimeoutMs(opts.configOptions?.env ?? process.env);
    const recordLedger = (result: BackendExecutionResult) =>
      db.recordTokenLedger({
        work_id,
        task_id,
        goal_contract_id: contract.goal_contract_id,
        subsystem: "shell.authorized_execution",
        provider_id: backend.id,
        adapter_id: backend.id,
        model_requested: result.model_requested ?? config.model,
        model_served: result.model_served,
        tokens_in: result.tokens_in ?? null,
        tokens_out: result.tokens_out ?? null,
        latency_ms: result.duration_ms ?? null,
        cost_usd: result.cost_usd ?? null,
        cost_provenance: result.cost_provenance ?? "UNAVAILABLE",
        status: result.status,
        payload: {
          execution_kind: result.execution_kind,
          code: result.code,
          error_category: result.error_category ?? null,
          message: result.message,
          exit_code: result.exit_code,
          session_id: result.session_id,
          evidence_meta: result.evidence_meta ?? null,
          logical_session_id: session.session_id,
        },
      });

    const runTurn = async (promptText: string) => {
      const request = {
        work_id,
        task_id,
        prompt: promptText,
        workspace_path: workspace,
        model: config.model,
        timeout_ms,
        force_tools: true,
        backend_params: config.backend_params,
        policy_context: {
          goal_contract_id: contract.goal_contract_id,
          require_verification: true,
        },
      };
      if (backend.execution_kind === "api_runtime") {
        return runNativeToolLoop({
          request,
          complete: (req) => backend.execute(req),
          tools: opts.native_tools ?? [],
          workspace,
          model_id: config.model || backend.id,
          provider_id: backend.id,
          session_id: session.session_id,
          run_id: work_id,
        });
      }
      return backend.execute(request);
    };

    let execResult: BackendExecutionResult | null = null;
    let ledgerId: string | undefined;
    if (!resumeValidating) {
      db.transitionMso({
        session_id: session.session_id,
        to: "WAITING_AGENTS",
        fencing_token: lease.fencing_token,
        holder_id,
        reason: `delegated_to_${backend.id}`,
      });
      write(
        `${formatSessionTransitionUi("WAITING_AGENTS")} (backend=${backend.id}${config.model ? ` · model=${config.model}` : ""} · kind=${backend.execution_kind})…`,
      );

      const prompt = [
      `You are the EvolveLoop executor for an MSO-authorized Goal Contract.`,
      `goal_contract_id: ${contract.goal_contract_id}`,
      `work_id: ${work_id}`,
      `task_id: ${task_id}`,
      ``,
      `## Objective`,
      contract.objective,
      ``,
      `## Scope`,
      ...scope.map((s) => `- ${s}`),
      ``,
      `## Constraints`,
      ...constraints.map((c) => `- ${c}`),
      `- Stay inside this workspace only.`,
      `- Do NOT use rm -rf, git push --force, or git reset --hard.`,
      `- Do NOT push to remote.`,
      ``,
      `## Acceptance`,
      ...criteria.map(
        (c) =>
          `- [${c.id ?? "?"}] ${c.description ?? ""}${c.mandatory ? " (mandatory)" : ""}`,
      ),
      ``,
        `Implement the objective, run the project's verification (e.g. pytest/npm test), and stop when green.`,
      ].join("\n");
      writeImmutablePrompt(workspace, session.session_id, 0, prompt);
      execResult = await runTurn(prompt);
      ledgerId = recordLedger(execResult).entry_id;
      db.transitionMso({
        session_id: session.session_id,
        to: "VALIDATING",
        fencing_token: lease.fencing_token,
        holder_id,
        reason: "backend_returned",
      });
      write(
        `${formatSessionTransitionUi("VALIDATING")} (backend=${backend.id} status=${execResult.status})`,
      );
    }

    return await settleAuthorizedDelivery({
      db,
      workspace,
      session_id: session.session_id,
      fencing_token: lease.fencing_token,
      holder_id,
      work_id,
      contract: goal,
      backend_id: backend.id,
      execution_kind: backend.execution_kind,
      model: config.model,
      exec: execResult,
      ledger_entry_id: ledgerId,
      write,
      max_repairs: opts.max_repairs,
      commands: opts.validator_commands,
      validator_runner: opts.validator_runner,
      skip_diff_gate: opts.skip_diff_gate,
      independent_review_gate: opts.independent_review_gate,
      run_validator: opts.run_validator,
      execute_repair: runTurn,
      record_ledger: recordLedger,
    });
  } finally {
    db.close();
  }
}
