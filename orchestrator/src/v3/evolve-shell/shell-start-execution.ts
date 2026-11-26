/**
 * Post–Grill-Me kickoff: when a Goal Contract is MSO-confirmed, "continuar/ok"
 * must start authorized execution — not re-enter Grill-Me.
 */

import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { CursorCircuitAdapter } from "../circuit/cursor-adapter.js";
import type { CircuitAgentAdapter } from "../circuit/adapter-types.js";
import { NativeAgentRuntime } from "../agent-runtime/loop.js";
import { ToolBroker, buildWorkspaceAgentTools } from "../tool-broker/index.js";
import { createDefaultPolicyBundle } from "../governance-foundation/policy.js";
import {
  createV1FreeLLMAPI,
  OllamaModelProvider,
  OpenRouterModelProvider,
} from "../model-providers/index.js";
import type { ModelProvider } from "../model-providers/types.js";
import { redactSecrets } from "../environment/secrets.js";
import {
  resolveExecutionRuntime,
  type ExternalAdapterCandidateInput,
  type RuntimeResolutionResult,
} from "../runtime-resolver/index.js";
import {
  classifyExecutionDiagnostic,
  type ExecutionDiagnostic,
} from "../execution-runner/diagnostics.js";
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

export interface ShellStartExecutionResult {
  started: boolean;
  message_pt: string;
  mso_state?: string;
  goal_contract_id?: string;
  adapter_status?: string;
  executor_id?: string;
  executor_kind?: "native_runtime" | "external_adapter";
  selection_reason?: string;
  resolution?: RuntimeResolutionResult;
  diagnostic?: ExecutionDiagnostic;
  diagnostic_reason?: string;
  diagnostic_detail?: string;
  tokens_in?: number | null;
  tokens_out?: number | null;
  verification?: { command: string; exit_code: number };
  sandbox_used?: boolean;
  work_terminated?: boolean;
  recoverable?: boolean;
}

function summarizeWorkspaceRoot(workspace: string): string {
  try {
    const entries = readdirSync(workspace, { withFileTypes: true })
      .filter((e) => e.name !== ".git" && e.name !== "node_modules" && e.name !== ".evolveloop")
      .slice(0, 40)
      .map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
    return entries.length > 0 ? entries.join(", ") : "(empty workspace)";
  } catch {
    return "(unavailable)";
  }
}

function captureGitStatus(workspace: string): string {
  if (!existsSync(resolve(workspace, ".git"))) return "";
  const r = spawnSync("git", ["status", "--porcelain"], {
    cwd: workspace,
    encoding: "utf-8",
    timeout: 3000,
  });
  return r.status === 0 ? (r.stdout ?? "").trim() : "";
}

async function resolveDefaultNativeProvider(
  preferredExecutor?: string,
): Promise<ModelProvider | undefined> {
  if (preferredExecutor && preferredExecutor !== "native_agent_runtime") {
    return undefined;
  }
  const requested = (process.env.EVOLVELOOP_NATIVE_PROVIDER ?? "").trim().toLowerCase();
  const candidates: ModelProvider[] = [];
  if (requested === "freellmapi") {
    candidates.push(createV1FreeLLMAPI());
  } else if (requested === "openrouter") {
    candidates.push(new OpenRouterModelProvider());
  } else if (requested === "ollama") {
    candidates.push(new OllamaModelProvider());
  } else {
    candidates.push(
      new OllamaModelProvider(),
      createV1FreeLLMAPI(),
      new OpenRouterModelProvider(),
    );
  }
  for (const provider of candidates) {
    try {
      const h = await provider.healthCheck();
      if (h.ok) return provider;
    } catch {
      /* ignore unreachable provider */
    }
  }
  return undefined;
}

/**
 * Start MSO + delegate the confirmed Goal Contract objective via canonical Runtime/Executor Resolver.
 */
export async function startAuthorizedExecution(opts: {
  workspace: string;
  write: (line: string) => void;
  /** Stop after DELEGATING without invoking the live adapter (unit tests). */
  dry_run?: boolean;
  /**
   * When consent is missing, ask the operator (interactive shell).
   * Return true to grant+persist; false to abort before spawn.
   */
  requestConsent?: () => Promise<boolean>;
  /** M01 — Optional native ModelProvider for NativeAgentRuntime path (no external CLI needed). */
  native_provider?: ModelProvider;
  /** M01 — Explicit preferred executor ("native_agent_runtime" | "cursor" | ...). No silent fallback. */
  preferred_executor?: string;
  /** M01 — Opt-in explicit fallback (default false). */
  allow_explicit_fallback?: boolean;
  /** M01 — Optional custom external adapter candidates (defaults to CursorCircuitAdapter). */
  external_adapters?: Array<{ adapter: CircuitAgentAdapter; consented?: boolean; binary_available?: boolean }>;
  /** Require workspace mutation or passing verification command for native runtime ok. */
  require_workspace_evidence?: boolean;
  /** Notify UI/caller as soon as executor is selected (before execution begins). */
  onPhaseChange?: (info: {
    executor_id: string;
    executor_kind: "native_runtime" | "external_adapter";
    sandbox_used: boolean;
  }) => void;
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
    if (
      existing &&
      existing.state !== "INIT" &&
      existing.state !== "TRUE-FULL-PASS" &&
      existing.state !== "BLOCKED" &&
      existing.state !== "RECOVERING"
    ) {
      return {
        started: false,
        message_pt: `Já existe Session ativa (${existing.session_id} · ${existing.state}). Use 'status' ou aguarde.`,
        mso_state: existing.state,
        goal_contract_id: existing.goal_contract_id,
      };
    }

    write(`Iniciando execução autorizada para ${contract.goal_contract_id}…`);
    write(`Objetivo: ${contract.objective.slice(0, 160)}${contract.objective.length > 160 ? "…" : ""}`);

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
    const work_id = `work-${randomUUID().slice(0, 8)}`;
    const task_id = `task-${randomUUID().slice(0, 8)}`;
    const session = db.createMsoSession({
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

    if (opts.dry_run) {
      write("dry_run: parando em DELEGATING (sem adapter live).");
      return {
        started: true,
        message_pt: "dry_run: Session em delegando — execução live não invocada.",
        mso_state: "DELEGATING",
        goal_contract_id: contract.goal_contract_id,
        adapter_status: "dry_run",
        work_terminated: false,
      };
    }

    const runner = defaultExecutionRunner;
    let consented = harnessConsentGranted();
    if (consented) {
      applyHarnessConsentEnv(true);
    }

    const preferredExecutor =
      opts.preferred_executor ?? process.env.EVOLVELOOP_PREFERRED_EXECUTOR;
    const nativeProvider =
      opts.native_provider ??
      (opts.external_adapters === undefined || preferredExecutor === "native_agent_runtime"
        ? await resolveDefaultNativeProvider(preferredExecutor)
        : undefined);

    const externalCandidates: ExternalAdapterCandidateInput[] = (
      opts.external_adapters ?? [{ adapter: new CursorCircuitAdapter(runner) }]
    ).map((c) => ({
      adapter: c.adapter,
      consented: c.consented ?? consented,
      binary_available: c.binary_available,
    }));

    let resolution = await resolveExecutionRuntime({
      workspace_root: workspace,
      work_id,
      task_id,
      preferred_executor: preferredExecutor,
      allow_explicit_fallback: opts.allow_explicit_fallback,
      native: nativeProvider ? { provider: nativeProvider } : undefined,
      external_adapters: externalCandidates,
    });

    // If consent is the only blocker for external execution and interactive requestConsent is provided, ask once.
    if (!resolution.resolved && resolution.code === "CONSENT_REQUIRED" && !consented) {
      write(
        "Consentimento do harness em falta: o EvolveLoop não spawna adapter externo sem autorização explícita.",
      );
      if (opts.requestConsent) {
        const ok = await opts.requestConsent();
        if (ok) {
          const saved = persistHarnessConsent(true);
          write(`Consentimento gravado em ${saved.path} (chmod 600).`);
          consented = true;
          applyHarnessConsentEnv(true);
          resolution = await resolveExecutionRuntime({
            workspace_root: workspace,
            work_id,
            task_id,
            preferred_executor: preferredExecutor,
            allow_explicit_fallback: opts.allow_explicit_fallback,
            native: nativeProvider ? { provider: nativeProvider } : undefined,
            external_adapters: externalCandidates.map((c) => ({ ...c, consented: true })),
          });
        }
      }
    }

    if (!resolution.resolved || !resolution.selected) {
      const preWaitReason =
        resolution.code === "CONSENT_REQUIRED"
          ? opts.requestConsent
            ? "consent_prompt_declined_pre"
            : "consent_missing_noninteractive"
          : "executor_resolution_failed";
      const valReason =
        resolution.code === "CONSENT_REQUIRED" ? "consent_missing" : "executor_unavailable";

      db.transitionMso({
        session_id: session.session_id,
        to: "WAITING_AGENTS",
        fencing_token: lease.fencing_token,
        holder_id,
        reason: preWaitReason,
      });
      db.transitionMso({
        session_id: session.session_id,
        to: "VALIDATING",
        fencing_token: lease.fencing_token,
        holder_id,
        reason: valReason,
      });
      db.transitionMso({
        session_id: session.session_id,
        to: "BLOCKED",
        fencing_token: lease.fencing_token,
        holder_id,
        reason: resolution.code,
      });
      const failedExecutor =
        preferredExecutor ??
        resolution.evaluations[0]?.executor_id ??
        "none";
      return {
        started: false,
        message_pt:
          resolution.code === "CONSENT_REQUIRED"
            ? "CONSENT_REQUIRED: defina EVOLVELOOP_HARNESS_CONSENT=true ou harness_consent: true em ~/.config/evolveloop/config.yaml, depois diga 'continuar'."
            : `Executor indisponível (${resolution.code}): ${resolution.selection_reason}. Session → bloqueada.`,
        mso_state: "BLOCKED",
        goal_contract_id: contract.goal_contract_id,
        adapter_status: resolution.code,
        executor_id: failedExecutor,
        selection_reason: resolution.selection_reason,
        resolution,
        diagnostic_reason: resolution.code,
        diagnostic_detail: resolution.selection_reason,
        sandbox_used: false,
        work_terminated: false,
        recoverable: true,
      };
    }

    const selected = resolution.selected;
    write(`Executor selecionado: ${selected.executor_id} (${selected.kind}) — ${resolution.selection_reason}`);
    opts.onPhaseChange?.({
      executor_id: selected.executor_id,
      executor_kind: selected.kind,
      sandbox_used: false,
    });

    db.transitionMso({
      session_id: session.session_id,
      to: "WAITING_AGENTS",
      fencing_token: lease.fencing_token,
      holder_id,
      reason: `delegated_to_${selected.kind}`,
    });
    write(`${formatSessionTransitionUi("WAITING_AGENTS")} (a delegar ao ${selected.executor_id})…`);

    const rootSummary = summarizeWorkspaceRoot(workspace);
    const prompt = [
      `You are the EvolveLoop executor for an MSO-authorized Goal Contract.`,
      `goal_contract_id: ${contract.goal_contract_id}`,
      `work_id: ${work_id}`,
      `task_id: ${task_id}`,
      `workspace: ${workspace}`,
      `root_entries: ${rootSummary}`,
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
      `Use your workspace tools (list_files, read_file, edit_file/write_file, run_command) to implement the objective, run the project's verification (e.g. pytest/npm test), and stop when green.`,
    ].join("\n");

    let execStatus: "ok" | "blocked" | "failed" | "timeout" | "cancelled" = "failed";
    let execCode = "UNKNOWN_FAILURE";
    let execMessage = "";
    let exitCode: number | null = null;
    let durationMs = 0;
    let tokensIn: number | null = null;
    let tokensOut: number | null = null;
    let verification: { command: string; exit_code: number } | undefined;
    let costUsd: number | null = null;
    let costProvenance: "reported" | "estimated" | "UNAVAILABLE" = "UNAVAILABLE";
    let diagnostic: ExecutionDiagnostic | undefined;

    if (selected.kind === "native_runtime" && selected.native_provider) {
      const runtime = new NativeAgentRuntime();
      const broker = new ToolBroker({ workspace_root: workspace });
      const basePolicy = createDefaultPolicyBundle(workspace);
      const workspacePolicy = {
        ...basePolicy,
        filesystem: { ...basePolicy.filesystem, default_write: "allow" as const },
        shell: { default: "allow" as const },
        approval_required_actions: [],
      };
      const tools = buildWorkspaceAgentTools(broker, workspacePolicy);
      const beforeGitStatus = captureGitStatus(workspace);

      const loopRes = await runtime.executeTask(prompt, {
        work_id,
        task_id,
        model_provider: selected.native_provider,
        acceptance_criteria: criteria.map((c) => c.description ?? "").filter(Boolean),
        tools,
        policy: workspacePolicy,
        onStep: (step) => {
          const argHint =
            step.action.type === "tool_call" && step.action.tool_args?.path
              ? `(${String(step.action.tool_args.path)})`
              : step.action.type === "tool_call" && step.action.tool_args?.command
                ? `(${String(step.action.tool_args.command).slice(0, 40)})`
                : "";
          const label =
            step.action.type === "tool_call"
              ? `${step.action.tool_name || "tool"}${argHint}`
              : step.action.type;
          const obsErr =
            step.observation &&
            typeof step.observation === "object" &&
            "error" in (step.observation as Record<string, unknown>)
              ? `error(${String((step.observation as Record<string, unknown>).error)})`
              : "ok";
          write(`[turn ${step.step_number}] ${label} -> ${obsErr}`);
        },
      });

      const afterGitStatus = captureGitStatus(workspace);
      const wroteFile = loopRes.steps.some(
        (s) =>
          s.action.type === "tool_call" &&
          (s.action.tool_name === "write_file" || s.action.tool_name === "edit_file") &&
          s.observation &&
          typeof s.observation === "object" &&
          !("error" in (s.observation as Record<string, unknown>)),
      );
      const passedVerify = loopRes.steps.some(
        (s) =>
          s.action.type === "tool_call" &&
          s.action.tool_name === "run_command" &&
          s.observation &&
          typeof s.observation === "object" &&
          (s.observation as { exitCode?: number }).exitCode === 0,
      );
      const gitChanged = afterGitStatus !== "" && afterGitStatus !== beforeGitStatus;
      const requireEvidence = opts.require_workspace_evidence ?? !opts.native_provider;

      const formatTraceStep = (s: (typeof loopRes.steps)[number]) => {
        const act =
          s.action.type === "tool_call"
            ? s.action.tool_name || "unknown_tool"
            : s.action.type;
        const obsErr =
          s.observation &&
          typeof s.observation === "object" &&
          "error" in (s.observation as Record<string, unknown>)
            ? `error(${String((s.observation as Record<string, unknown>).error)})`
            : "ok";
        return `turn ${s.step_number}: ${act} -> ${obsErr}`;
      };
      const traceSteps =
        loopRes.steps.length <= 8
          ? loopRes.steps.map(formatTraceStep)
          : [
              ...loopRes.steps.slice(0, 3).map(formatTraceStep),
              "...",
              ...loopRes.steps.slice(-5).map(formatTraceStep),
            ];
      const turnTrace = traceSteps.join("; ");
      const runtimeSummary = `provider=${loopRes.provider_id ?? selected.native_provider.provider_id}/${loopRes.model ?? "default"} turns=${loopRes.total_iterations} total_tool_calls=${loopRes.total_tool_calls}${turnTrace ? ` trace=[${turnTrace}]` : ""}${loopRes.last_raw_output ? ` raw_sample=${loopRes.last_raw_output.slice(0, 300)}` : ""}`;

      if (loopRes.ok && requireEvidence && !wroteFile && !gitChanged && !passedVerify) {
        execStatus = "failed";
        execCode = "NO_WORKSPACE_CHANGES";
        execMessage = `${runtimeSummary}\n${(loopRes.output || loopRes.message || "").slice(0, 300)}`;
        diagnostic = classifyExecutionDiagnostic({
          status: "failed",
          code: "NO_WORKSPACE_CHANGES",
          stderr: execMessage,
        });
      } else {
        execStatus = loopRes.ok
          ? "ok"
          : loopRes.status === "timed_out"
            ? "timeout"
            : "failed";
        execCode = loopRes.code;
        execMessage = loopRes.ok
          ? loopRes.output || loopRes.message
          : `${runtimeSummary}\n${loopRes.output || loopRes.message}`;
        if (!loopRes.ok) {
          diagnostic = classifyExecutionDiagnostic({
            status: execStatus,
            code: loopRes.code,
            stderr: execMessage,
          });
        }
      }
      durationMs = loopRes.duration_ms;
      tokensIn = loopRes.tokens_in ?? loopRes.total_tokens;
      tokensOut = loopRes.tokens_out ?? 0;
      if (loopRes.ok && loopRes.verification && loopRes.verification.exit_code === 0) {
        verification = {
          command: loopRes.verification.command,
          exit_code: loopRes.verification.exit_code,
        };
      }
    } else if (selected.external_adapter) {
      const adapter_result = await selected.external_adapter.invoke({
        work_id,
        task_id,
        prompt,
        workspace_path: workspace,
        timeout_ms: 600_000,
        force_tools: true,
      });
      execStatus = adapter_result.status;
      execCode = adapter_result.code;
      execMessage = adapter_result.message;
      exitCode = adapter_result.exit_code;
      durationMs = adapter_result.duration_ms;
      tokensIn = adapter_result.tokens_in ?? null;
      tokensOut = adapter_result.tokens_out ?? null;
      costUsd = adapter_result.cost_usd ?? null;
      costProvenance = adapter_result.cost_provenance ?? "UNAVAILABLE";
      diagnostic =
        adapter_result.diagnostic ??
        (execStatus !== "ok"
          ? classifyExecutionDiagnostic({
              status: execStatus,
              code: execCode,
              exit_code: exitCode,
              stdout: adapter_result.stdout,
              stderr: adapter_result.stderr,
            })
          : undefined);
    }

    db.recordTokenLedger({
      work_id,
      task_id,
      goal_contract_id: contract.goal_contract_id,
      subsystem: "shell.authorized_execution",
      adapter_id: selected.executor_id,
      tokens_in: tokensIn,
      tokens_out: tokensOut,
      latency_ms: durationMs,
      cost_usd: costUsd,
      cost_provenance: costProvenance,
      status: execStatus,
      payload: {
        code: execCode,
        message: execMessage,
        exit_code: exitCode,
        executor_kind: selected.kind,
        selection_reason: resolution.selection_reason,
        discarded_alternatives: resolution.discarded_alternatives.map((d) => ({
          executor_id: d.executor_id,
          stage_failed: d.stage_failed,
          code: d.code,
        })),
        diagnostic,
      },
    });

    db.transitionMso({
      session_id: session.session_id,
      to: "VALIDATING",
      fencing_token: lease.fencing_token,
      holder_id,
      reason: "adapter_returned",
    });
    write(
      `${formatSessionTransitionUi("VALIDATING")} (executor=${selected.executor_id} status=${execStatus})`,
    );

    if (execStatus === "ok") {
      const terminalMsoState: MsoState =
        verification && verification.exit_code === 0 ? "TRUE-FULL-PASS" : "BLOCKED";
      db.transitionMso({
        session_id: session.session_id,
        to: terminalMsoState,
        fencing_token: lease.fencing_token,
        holder_id,
        reason:
          terminalMsoState === "TRUE-FULL-PASS"
            ? "verified_run_command_pass"
            : "unverified_missing_verification",
      });
      write(
        terminalMsoState === "TRUE-FULL-PASS"
          ? `Delegação concluída e verificada (${verification!.command}, exit 0).`
          : "Delegação concluída com status ok, mas sem evidência de verificação (objetivo não validado).",
      );
      write(`Executor: ${selected.executor_id} · ${execMessage}`);
      return {
        started: true,
        message_pt:
          terminalMsoState === "TRUE-FULL-PASS"
            ? "Execução autorizada concluída e verificada."
            : "Execução autorizada devolvida sem verificação (objetivo não validado).",
        mso_state: terminalMsoState,
        goal_contract_id: contract.goal_contract_id,
        adapter_status: execStatus,
        executor_id: selected.executor_id,
        executor_kind: selected.kind,
        selection_reason: resolution.selection_reason,
        resolution,
        tokens_in: tokensIn,
        tokens_out: tokensOut,
        verification,
        sandbox_used: false,
        work_terminated: false,
      };
    }

    // M01: Attempt failure (EXIT_NONZERO / TIMEOUT) does NOT terminate the Master Work when recoverable,
    // and we do NOT transition to RECOVERING without an active supervisor/recovery loop.
    const recoverable = diagnostic?.recoverable ?? true;
    const rootCause =
      diagnostic?.root_cause_code && diagnostic.root_cause_code !== "UNKNOWN_FAILURE"
        ? diagnostic.root_cause_code
        : execCode;
    const diagnostic_reason = `${rootCause}${exitCode !== null ? ` (exit ${exitCode})` : ""}`;
    const diagnostic_detail = redactSecrets(execMessage || "");
    db.transitionMso({
      session_id: session.session_id,
      to: "BLOCKED",
      fencing_token: lease.fencing_token,
      holder_id,
      reason: `adapter:${execCode}:${rootCause}`,
    });
    const finalMsoState: MsoState = "BLOCKED";
    write(
      `${formatSessionTransitionUi(finalMsoState)} (${execCode} -> ${rootCause}: ${diagnostic_detail})`,
    );
    const hint =
      execCode === "CONSENT_REQUIRED"
        ? " Autorize o harness (sim no prompt) ou config.yaml e diga 'continuar' de novo."
        : recoverable
          ? " Master Work preservado (BLOCKED recuperável)."
          : "";
    return {
      started: true,
      message_pt: `Tentativa falhou (${execCode}, causa=${rootCause}).${hint}`,
      mso_state: finalMsoState,
      goal_contract_id: contract.goal_contract_id,
      adapter_status: execStatus,
      executor_id: selected.executor_id,
      executor_kind: selected.kind,
      selection_reason: resolution.selection_reason,
      resolution,
      diagnostic,
      diagnostic_reason,
      diagnostic_detail,
      tokens_in: tokensIn,
      tokens_out: tokensOut,
      sandbox_used: false,
      work_terminated: false,
      recoverable,
    };
  } finally {
    db.close();
  }
}
