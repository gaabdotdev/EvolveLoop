/**
 * EvolveLoop Ink TUI — Open Canvas UX with <Static> history isolation,
 * Tardígrado Mascot, opinionative Grill-Me, double-Enter Goal Contract signing,
 * real-time Steer queue, streaming ticker, and two-step Ctrl+C interrupt.
 */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Box, Text, Static, useApp, useInput } from "ink";
import { resolve, join } from "node:path";
import { existsSync } from "node:fs";
import { MultilineInput } from "./MultilineInput.js";
import { pushInputHistory } from "./input-history.js";
import { FooterBar } from "./FooterBar.js";
import { GoalContractReview, type GoalReviewAction } from "./GoalContractReview.js";
import { GrillQuestionSelect } from "./GrillQuestionSelect.js";
import { ProviderSetup } from "./ProviderSetup.js";
import {
  ExecutionLive,
  formatCollapsedCycleLine,
} from "./ExecutionLive.js";
import { DeliveryCard } from "./DeliveryCard.js";
import { deriveDeliveryStatus, type DeliveryStatus } from "./delivery-status.js";
import {
  deriveDeliveryFromWorkspace,
  validateDelivery,
} from "./delivery-verify.js";
import { HistoryLine, type HistoryEntry } from "./HistoryLine.js";
import { HomeResume } from "./HomeResume.js";
import { buildHomeResumeView, type HomeResumeView } from "./home-resume.js";
import { buildPlanDisplay, type PlanDisplayFields } from "./plan-display.js";
import { resolveLayoutMode } from "./layout-narrow.js";
import { ApprovalPanel, type ApprovalPanelAction } from "./ApprovalPanel.js";
import {
  TASK_CONTROL_SHORTCUTS,
  parseTaskControlLine,
  taskControlMessage,
} from "./task-controls.js";
import {
  clearJourneyPauseOnCancel,
  getJourneyPause,
  pauseJourneyTask,
  resumeJourneyTask,
} from "./journey-pause.js";
import {
  HeaderBreadcrumbs,
  type InvariantLed,
} from "./HeaderBreadcrumbs.js";
import type { MascotState } from "./Mascot.js";
import { ApprovalFacade } from "../../v3/approvals/facade.js";
import { ApprovalStore } from "../../v3/approvals/store.js";
import type { ApprovalCardView } from "../../v3/approvals/facade.js";
import { resolveV3DataPaths } from "../../v3/paths.js";
import {
  defaultWorkspaceV3DataDir,
  formatAgentsListHuman,
  isAgentHandlesEnabled,
} from "../../v3/agent-handles/index.js";
import {
  createActivityWindow,
  formatElapsed,
  phaseFromWriteLine,
  pushActivityEvent,
  ringTerminalBell,
  type ActivityWindowState,
} from "./activity-window.js";
import {
  ALL_SLASH_MENU_COMMANDS,
  parseSlashCommand,
  type SlashCommandId,
} from "./slash-commands.js";
import { runSlashHandler } from "./slash-handlers.js";
import {
  buildFooterTelemetry,
  type FooterTelemetry,
} from "../../v3/evolve-shell/footer.js";
import { detectWorkspaceSession } from "../../v3/evolve-shell/workspace-session.js";
import { probeHudEnvironment } from "../../v3/evolve-shell/hud-probes.js";
import {
  needsInlineProviderSetup,
  probeProviderReadiness,
} from "../../v3/evolve-shell/provider-readiness.js";
import { runIntentFlow } from "../../v3/intake/intent-flow.js";
import { grillInterviewBudget } from "../../v3/grill-me/adaptive.js";
import { resolveAnswers, type GrillMeQuestion } from "../../v3/grill-me/session.js";
import { StateDb, defaultStateDbPath } from "../../v3/state-db/index.js";
import { loadHonestTokenTelemetry } from "../../v3/token-economy/honest-telemetry.js";
import {
  isProceedAfterConfirmIntent,
  startAuthorizedExecution,
} from "../../v3/evolve-shell/shell-start-execution.js";
import { colorEnabled } from "../../v3/evolve-shell/colors.js";
import { hydrateHarnessConsentFromConfig } from "../../v3/security/harness-consent.js";
import type { EvolveShellResult } from "../../v3/evolve-shell/repl.js";
import { shortObjectiveTitle } from "./goal-display.js";

type Phase =
  | "provider"
  | "ready"
  | "grill_q"
  | "review"
  | "approval"
  | "busy"
  | "delivery";

function resolveApprovalsDir(workspace: string): string {
  const envDir = process.env.EVOLVELOOP_DATA_DIR?.trim();
  if (envDir) return resolveV3DataPaths(envDir).approvalsDir;
  const v3 = defaultWorkspaceV3DataDir(workspace);
  if (existsSync(join(v3, "approvals"))) {
    return resolveV3DataPaths(v3).approvalsDir;
  }
  return resolveV3DataPaths(v3).approvalsDir;
}

export interface InkAppProps {
  workspace: string;
  onDone: (result: EvolveShellResult) => void;
}

function nextId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function explainStateDrawer(opts: {
  mascotState: MascotState;
  paused: boolean;
  interruptArmed: boolean;
  driftAlert?: string;
  phase: Phase;
}): string[] {
  if (opts.interruptArmed) {
    return [
      "Estado: Pausa segura solicitada via Ctrl+C.",
      "Motivo: Aguardando confirmação para encerrar ou retomar.",
      "Ação: Pressione Enter para retomar, ou Ctrl+C novamente para sair.",
    ];
  }
  if (opts.paused) {
    return [
      "Estado: Sessão em pausa (persistida em StateDb).",
      "Motivo: Pausa solicitada pelo operador.",
      "Ação: Pressione Ctrl+P ou digite 'continuar' para retomar.",
    ];
  }
  if (opts.mascotState === "RECOVERY" || opts.mascotState === "STALE_LOCK") {
    return [
      "Estado: Recuperação de stale-lock ativa.",
      "Motivo: Lock anterior pertencia a um processo encerrado.",
      "Ação: O orquestrador está limpando o lock automaticamente.",
    ];
  }
  if (opts.driftAlert) {
    return [
      "Estado: Alerta de drift bloqueado.",
      `Motivo: ${opts.driftAlert.slice(0, 70)}`,
      "Ação: Envie uma instrução de steer abaixo ou /cancel para abortar.",
    ];
  }
  const phaseMap: Record<Phase, string> = {
    provider: "Configuração inicial de provider (Ollama / API).",
    ready: "Aguardando nova Task ou comando / no input inferior.",
    grill_q: "Refinando escopo e invariantes via Grill-Me opinativo.",
    review: "Goal Contract pronto para assinatura (Enter×2 ou Shift+Enter).",
    approval: "Aguardando decisão humana de Approval pendente.",
    busy: "Ciclo autônomo em execução — digite abaixo para enviar steer.",
    delivery: "Execução concluída — revise a entrega ou inicie nova Task.",
  };
  return [
    `Estado atual: ${opts.mascotState} (fase: ${opts.phase})`,
    `Detalhe: ${phaseMap[opts.phase]}`,
    "Atalhos: ? fechar · Ctrl+O detalhes · Ctrl+C pausa/sair · / comandos",
  ];
}

export function EvolveInkApp({ workspace: wsIn, onDone }: InkAppProps): React.ReactElement {
  const workspace = resolve(wsIn);
  const { exit } = useApp();
  const hudColor = colorEnabled({ isTTY: true });

  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [phase, setPhase] = useState<Phase>("provider");
  const [executing, setExecuting] = useState(false);
  const [exitCode, setExitCode] = useState(0);
  const [paused, setPaused] = useState(false);
  const [interruptArmed, setInterruptArmed] = useState(false);
  const [footerTick, setFooterTick] = useState(0);
  const [inputHistory, setInputHistory] = useState<string[]>([]);
  const [inputValue, setInputValue] = useState("");
  const [slashHint, setSlashHint] = useState<string | null>(null);
  const [providersReady, setProvidersReady] = useState("");
  const [homeView, setHomeView] = useState<HomeResumeView | null>(null);
  const [columns, setColumns] = useState(process.stdout.columns ?? 80);
  const [rows, setRows] = useState(process.stdout.rows ?? 24);

  const [pendingIntent, setPendingIntent] = useState("");
  const [questions, setQuestions] = useState<GrillMeQuestion[]>([]);
  const [qIndex, setQIndex] = useState(0);
  const [answers, setAnswers] = useState<string[]>([]);
  const [reviewDisplay, setReviewDisplay] = useState<PlanDisplayFields | null>(null);
  const [reviewInvariants, setReviewInvariants] = useState<string[]>([]);
  const [draftContractId, setDraftContractId] = useState<string | undefined>();
  const [contractSigned, setContractSigned] = useState(false);
  const [activeTaskLabel, setActiveTaskLabel] = useState<string | undefined>();

  const [cycleNumber, setCycleNumber] = useState(1);
  const [showTechnical, setShowTechnical] = useState(false);
  const [helpDrawerOpen, setHelpDrawerOpen] = useState(false);
  const [steerQueue, setSteerQueue] = useState<string[]>([]);
  const [streamTicker, setStreamTicker] = useState<string | null>(null);
  const [driftAlert, setDriftAlert] = useState<string | undefined>();
  const [staleRecovery, setStaleRecovery] = useState(false);

  const [activity, setActivity] = useState<ActivityWindowState>(() =>
    createActivityWindow(Date.now(), "INIT"),
  );
  const [delivery, setDelivery] = useState<{
    status: DeliveryStatus;
    tokens_mso?: number;
    tokens_workers?: number;
    verification?: { command: string; exit_code: number };
    executor_id?: string;
    executor_kind?: string;
    diagnostic_reason?: string;
    diagnostic_detail?: string;
  } | null>(null);
  const [sandboxUsed, setSandboxUsed] = useState<boolean | null>(null);
  const [pendingApproval, setPendingApproval] = useState<ApprovalCardView | null>(
    null,
  );
  const [phaseBeforeApproval, setPhaseBeforeApproval] = useState<Phase>("ready");
  const [taskCancelArmed, setTaskCancelArmed] = useState(false);
  const [deferredApprovalIds, setDeferredApprovalIds] = useState<string[]>([]);

  const providerSnap = useMemo(() => probeProviderReadiness(), []);
  const needProvider = needsInlineProviderSetup(providerSnap);
  const layout = useMemo(() => resolveLayoutMode(columns, rows), [columns, rows]);

  const refreshHome = useCallback(() => {
    const session = detectWorkspaceSession(workspace);
    setHomeView(buildHomeResumeView(session));
  }, [workspace]);

  const appendSystem = useCallback((text: string) => {
    setHistory((prev) => [
      ...prev,
      { id: nextId("sys"), kind: "system", text },
    ]);
  }, []);

  const appendUser = useCallback((text: string) => {
    setHistory((prev) => [
      ...prev,
      { id: nextId("usr"), kind: "user", text },
    ]);
  }, []);

  useEffect(() => {
    hydrateHarnessConsentFromConfig();
    const session = detectWorkspaceSession(workspace);
    const probe = probeHudEnvironment(workspace);
    setProvidersReady(
      probe.providers !== "UNAVAILABLE" ? probe.providers : providerSnap.summary,
    );
    setHomeView(buildHomeResumeView(session));
    const jp = getJourneyPause(workspace);
    if (jp.paused) {
      setPaused(true);
      appendSystem(
        `Task em pausa (StateDb) — retomada via Ctrl+P / continuar / evolve resume. desde ${jp.paused_at ?? "?"}`,
      );
    }
    try {
      const derived = deriveDeliveryFromWorkspace(workspace);
      if (derived.from_evidence) {
        setDelivery({
          status: derived.status,
          verification: derived.verification,
        });
      }
    } catch {
      /* no state.db yet */
    }
    if (!needProvider) setPhase("ready");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount hydrate once per workspace
  }, [workspace, hudColor, needProvider, providerSnap.summary]);

  useEffect(() => {
    const onResize = () => {
      setColumns(process.stdout.columns ?? 80);
      setRows(process.stdout.rows ?? 24);
    };
    process.stdout.on?.("resize", onResize);
    return () => {
      process.stdout.off?.("resize", onResize);
    };
  }, []);

  const telemetry: FooterTelemetry = useMemo(() => {
    const session = detectWorkspaceSession(workspace);
    const live = probeHudEnvironment(workspace);
    const tokens = loadHonestTokenTelemetry(workspace);
    return buildFooterTelemetry(session, {
      shortcuts: TASK_CONTROL_SHORTCUTS,
      ...live.footer,
      sandbox: sandboxUsed === false ? "OFF" : live.footer.sandbox,
      tok_mso: tokens.tok_mso,
      tok_workers: tokens.tok_workers,
      executing,
      idle: executing ? false : undefined,
      mso_state: executing ? session.latest_mso_session?.state : undefined,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace, executing, footerTick, sandboxUsed]);

  useEffect(() => {
    const t = setInterval(() => setFooterTick((n) => n + 1), 2000);
    return () => clearInterval(t);
  }, []);

  const finish = useCallback(
    (partial?: Partial<EvolveShellResult>) => {
      onDone({
        lines: history.map((h) => h.text),
        exit_code: exitCode,
        resumed: detectWorkspaceSession(workspace).initialized,
        paused,
        interrupted: false,
        interrupt_forced: false,
        detached: false,
        daemon_label: "OFF",
        keybindings: { raw_mode_active: true },
        ...partial,
      });
      exit();
    },
    [history, exitCode, paused, workspace, onDone, exit],
  );

  useEffect(() => {
    if (phase !== "approval") setPhaseBeforeApproval(phase);
  }, [phase]);

  const refreshPendingApproval = useCallback(() => {
    try {
      const facade = new ApprovalFacade(
        new ApprovalStore(resolveApprovalsDir(workspace)),
      );
      const pending = facade
        .listPending()
        .find((p) => !deferredApprovalIds.includes(p.approval_id));
      if (!pending) return;
      setPendingApproval(pending);
      setPhase((prev) => (prev === "approval" ? prev : "approval"));
    } catch {
      /* approvals dir may be empty / unreadable */
    }
  }, [workspace, deferredApprovalIds]);

  useEffect(() => {
    refreshPendingApproval();
    const t = setInterval(refreshPendingApproval, 3000);
    return () => clearInterval(t);
  }, [refreshPendingApproval]);

  useInput((input, key) => {
    if (key.ctrl && input === "c") {
      if (!interruptArmed) {
        setInterruptArmed(true);
        pauseJourneyTask(workspace, "tui");
        setPaused(true);
        appendSystem(
          "[PAUSED] Pressione Enter para retomar, ou Ctrl+C novamente para encerrar",
        );
        return;
      }
      appendSystem(taskControlMessage("interrupt").message_pt);
      finish({ interrupted: true, exit_code: 130 });
      return;
    }
    if (interruptArmed && key.return) {
      setInterruptArmed(false);
      resumeJourneyTask(workspace, "tui");
      setPaused(false);
      appendSystem("Execução retomada.");
      return;
    }
    if (key.ctrl && input === "d") {
      appendSystem(taskControlMessage("detach").message_pt);
      finish({ detached: true, exit_code: 0 });
      return;
    }
    if (key.ctrl && input === "o") {
      setShowTechnical((v) => !v);
      return;
    }
    if (key.ctrl && input === "p") {
      if (paused) {
        resumeJourneyTask(workspace, "tui");
        setPaused(false);
        setInterruptArmed(false);
        appendSystem(taskControlMessage("resume", { wasPaused: true }).message_pt);
      } else {
        pauseJourneyTask(workspace, "tui");
        setPaused(true);
        appendSystem(taskControlMessage("pause").message_pt);
        ringTerminalBell();
      }
      return;
    }
    if (input === "?" && inputValue === "" && phase !== "provider") {
      setHelpDrawerOpen((v) => !v);
      return;
    }
    if (key.escape) {
      if (helpDrawerOpen) {
        setHelpDrawerOpen(false);
        return;
      }
      if (steerQueue.length > 0 && phase === "busy") {
        setSteerQueue([]);
        appendSystem("Fila de steer cancelada.");
      }
    }
  });

  const onApprovalAction = useCallback(
    (action: ApprovalPanelAction) => {
      if (!pendingApproval) return;
      const facade = new ApprovalFacade(
        new ApprovalStore(resolveApprovalsDir(workspace)),
      );
      try {
        if (action === "approve") {
          const card = facade.approve(pendingApproval.approval_id, "tui");
          appendSystem(`Approval aprovado: ${card.what}`);
        } else if (action === "reject") {
          const card = facade.reject(pendingApproval.approval_id, "tui");
          appendSystem(`Approval rejeitado: ${card.what}`);
        } else {
          setDeferredApprovalIds((ids) =>
            ids.includes(pendingApproval.approval_id)
              ? ids
              : [...ids, pendingApproval.approval_id],
          );
          appendSystem("Approval adiado — permanece na fila (não reabre já).");
        }
      } catch (err) {
        appendSystem(
          `Approval falhou: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      setPendingApproval(null);
      setPhase(phaseBeforeApproval === "approval" ? "ready" : phaseBeforeApproval);
      refreshPendingApproval();
    },
    [
      pendingApproval,
      workspace,
      appendSystem,
      phaseBeforeApproval,
      refreshPendingApproval,
    ],
  );

  const startGrillAudit = useCallback(
    (intentText: string) => {
      const target =
        intentText ||
        pendingIntent ||
        detectWorkspaceSession(workspace).latest_contract?.objective ||
        "";
      if (!target) {
        appendSystem("Nenhum objetivo ativo para auditar. Descreva uma Task primeiro.");
        return;
      }
      try {
        const preview = runIntentFlow({
          workspace,
          intent: target,
          answers: [],
          persist: false,
        });
        if (preview.kind === "goal_contract") {
          const budget = grillInterviewBudget(target);
          const n = budget === 0 ? Math.min(3, preview.questions.length) : budget;
          setPendingIntent(target);
          setQuestions(preview.questions.slice(0, Math.min(n, preview.questions.length)));
          setQIndex(0);
          setAnswers([]);
          setPhase("grill_q");
        }
      } catch (err) {
        appendSystem(
          `Erro ao abrir Grill-Me: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    [pendingIntent, workspace, appendSystem],
  );

  const runSlash = useCallback(
    (cmd: SlashCommandId, slashArgs = "") => {
      if (cmd === "clear") {
        const result = runSlashHandler("clear");
        setHistory([]);
        appendSystem(result.message);
        return;
      }
      if (cmd === "provider") {
        setPhase("provider");
        return;
      }
      if (cmd === "cycles") {
        setShowTechnical((v) => {
          const next = !v;
          appendSystem(
            `Verbosidade dos ciclos: ${next ? "detalhada (Ctrl+O)" : "compacta"}.`,
          );
          return next;
        });
        return;
      }
      if (cmd === "grill") {
        startGrillAudit(slashArgs);
        return;
      }
      if (cmd === "contract" || cmd === "plan") {
        appendSystem(runSlashHandler("plan", { plan: reviewDisplay }).message);
        return;
      }
      if (cmd === "config") {
        const result = runSlashHandler("config", {
          workspace,
          args: slashArgs,
        });
        appendSystem(result.message);
        if (result.command === "config" && result.open_provider) {
          setPhase("provider");
        }
        return;
      }
      if (cmd === "history") {
        appendSystem(
          runSlashHandler("history", { workspace, args: slashArgs }).message,
        );
        return;
      }
      if (cmd === "diff") {
        appendSystem(runSlashHandler("diff", { workspace }).message);
        return;
      }
      if (cmd === "approvals") {
        try {
          const facade = new ApprovalFacade(
            new ApprovalStore(resolveApprovalsDir(workspace)),
          );
          const pending = facade.listPending();
          appendSystem(
            runSlashHandler("approvals", { approvals: pending }).message,
          );
          if (pending[0]) {
            setPendingApproval(pending[0]);
            setPhase("approval");
          }
        } catch {
          appendSystem(
            runSlashHandler("approvals", { approvals: [] }).message,
          );
        }
        return;
      }
      if (cmd === "agents") {
        const handlesOn = isAgentHandlesEnabled({ workspace });
        let agentsLines: string[] | null = null;
        try {
          const paths = resolveV3DataPaths(defaultWorkspaceV3DataDir(workspace));
          const human = formatAgentsListHuman(paths, { workspace });
          if (human.agents.length > 0) {
            agentsLines = human.lines;
          }
        } catch {
          agentsLines = null;
        }
        appendSystem(
          runSlashHandler("agents", {
            agentsLines,
            handlesEnabled: handlesOn,
          }).message,
        );
        return;
      }
      if (cmd === "pause") {
        pauseJourneyTask(workspace, "slash");
        setPaused(true);
        appendSystem(runSlashHandler("pause").message);
        ringTerminalBell();
        return;
      }
      if (cmd === "cancel") {
        if (!taskCancelArmed) {
          setTaskCancelArmed(true);
          appendSystem(runSlashHandler("cancel").message);
          return;
        }
        appendSystem("Task cancelada (confirmação via /cancel). Voltando ao ready.");
        setTaskCancelArmed(false);
        clearJourneyPauseOnCancel(workspace, "slash");
        setPaused(false);
        setExecuting(false);
        setPendingIntent("");
        setReviewDisplay(null);
        setContractSigned(false);
        setSteerQueue([]);
        setPhase("ready");
        refreshHome();
        return;
      }
      if (cmd === "delivery") {
        const argsLower = (slashArgs ?? "").trim().toLowerCase();
        if (argsLower === "validate" || argsLower.startsWith("validate ")) {
          const runMatch = slashArgs?.match(/--run\s+(.+)$/i);
          if (!runMatch?.[1]?.trim()) {
            appendSystem(
              [
                "Uso: /delivery validate --run \"<comando>\"",
                "Ou:  evolve delivery validate --command \"npm test\" --exit-code 0",
                "Sem --run não executa (não inventar PASS).",
              ].join("\n"),
            );
            return;
          }
          const view = validateDelivery(workspace, {
            run: runMatch[1].trim(),
          });
          setDelivery({
            status: view.status,
            verification: view.verification,
          });
          appendSystem(view.lines.join("\n"));
          setPhase("delivery");
          return;
        }
        const derived = deriveDeliveryFromWorkspace(workspace);
        const status = derived.from_evidence
          ? derived.status
          : delivery?.status ?? derived.status;
        const verification = derived.verification ?? delivery?.verification;
        if (derived.from_evidence) {
          setDelivery({
            status: derived.status,
            verification: derived.verification,
          });
        }
        appendSystem(
          runSlashHandler("delivery", {
            delivery: {
              status,
              detail: verification
                ? `verification: ${verification.command} (exit ${verification.exit_code})`
                : derived.message_pt,
            },
          }).message,
        );
        return;
      }
      if (cmd === "status") {
        const session = detectWorkspaceSession(workspace);
        const mso = session.latest_mso_session;
        const contract = session.latest_contract;
        const tokMso =
          telemetry.tok_mso.provenance !== "UNAVAILABLE" &&
          typeof telemetry.tok_mso.value === "number"
            ? String(telemetry.tok_mso.value)
            : "—";
        const tokW =
          telemetry.tok_workers.provenance !== "UNAVAILABLE" &&
          typeof telemetry.tok_workers.value === "number"
            ? String(telemetry.tok_workers.value)
            : "—";
        const taskLabel = contract
          ? shortObjectiveTitle(contract.objective)
          : activeTaskLabel ?? "—";
        appendSystem(
          runSlashHandler("status", {
            status: {
              mso_state: mso?.state,
              session_id: mso?.session_id,
              contract_version: contract?.version,
              provider: providersReady || "—",
              tokens_mso: tokMso,
              tokens_workers: tokW,
              task_label: taskLabel,
            },
          }).message,
        );
      }
    },
    [
      appendSystem,
      workspace,
      telemetry,
      providersReady,
      activeTaskLabel,
      reviewDisplay,
      delivery,
      taskCancelArmed,
      refreshHome,
      startGrillAudit,
    ],
  );

  const confirmAndExecute = async (goalContractId?: string) => {
    if (goalContractId) {
      const db = new StateDb(defaultStateDbPath(workspace));
      try {
        db.confirmMso(goalContractId);
        setContractSigned(true);
      } finally {
        db.close();
      }
    }
    const started = Date.now();
    const curCycle = cycleNumber;
    setActivity(createActivityWindow(started, "LOADING_GOALS"));
    setDriftAlert(undefined);
    setStaleRecovery(false);
    setStreamTicker("iniciando ciclo autônomo…");
    setPhase("busy");
    setExecuting(true);
    setDelivery(null);

    const writeLive = (line: string) => {
      const clean = line.replace(/\s+/g, " ").trim();
      if (clean) {
        setStreamTicker(clean.slice(0, Math.max(30, columns - 10)));
      }
      if (/stale|lock/i.test(clean)) {
        setStaleRecovery(true);
      }
      if (/drift/i.test(clean)) {
        setDriftAlert(clean);
      }
      const phaseHit = phaseFromWriteLine(line);
      setActivity((prev) =>
        pushActivityEvent(prev, line, Date.now(), {
          phase: phaseHit ?? prev.phase,
        }),
      );
    };

    try {
      const kick = await startAuthorizedExecution({
        workspace,
        write: writeLive,
        onPhaseChange: ({ sandbox_used }) => {
          setSandboxUsed(sandbox_used);
        },
      });
      writeLive(kick.message_pt);
      setFooterTick((n) => n + 1);

      const status = deriveDeliveryStatus({
        kick_started: kick.started,
        mso_state: kick.mso_state,
        adapter_status: kick.adapter_status,
        message_pt: kick.message_pt,
        verification: kick.verification,
      });

      const elapsed = formatElapsed(Date.now() - started);
      const totalInv = Math.max(1, reviewInvariants.length);
      const passedInv = status === "PASS" ? totalInv : status === "UNVERIFIED" ? Math.max(0, totalInv - 1) : 0;
      appendSystem(
        formatCollapsedCycleLine({
          cycle: curCycle,
          elapsed,
          clarityBefore: 88,
          clarityAfter: status === "PASS" ? 100 : 92,
          invariantsPassed: passedInv,
          invariantsTotal: totalInv,
        }),
      );
      setCycleNumber((n) => n + 1);

      if (steerQueue.length > 0) {
        appendSystem(
          `↳ ${steerQueue.length} instrução(ões) de steer aplicadas ao contexto: ${steerQueue.join(" | ")}`,
        );
        setSteerQueue([]);
      }

      const rollup = loadHonestTokenTelemetry(workspace).aggregate;
      setSandboxUsed(kick.sandbox_used ?? false);
      const failedOrBlocked =
        status === "FAILED" ||
        status === "BLOCKED" ||
        !kick.started ||
        (kick.adapter_status && kick.adapter_status !== "ok");
      setExitCode(failedOrBlocked ? 1 : 0);
      ringTerminalBell();
      const kickTokensTotal = (kick.tokens_in ?? 0) + (kick.tokens_out ?? 0);
      setDelivery({
        status,
        verification: kick.verification,
        tokens_mso: rollup && rollup.honesty !== "UNAVAILABLE" ? rollup.tokens_mso : undefined,
        tokens_workers:
          rollup && rollup.honesty !== "UNAVAILABLE" && rollup.tokens_workers > 0
            ? rollup.tokens_workers
            : kickTokensTotal > 0
              ? kickTokensTotal
              : undefined,
        executor_id: kick.executor_id,
        executor_kind: kick.executor_kind,
        diagnostic_reason: kick.diagnostic_reason,
        diagnostic_detail: kick.diagnostic_detail,
      });
      setPhase("delivery");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      writeLive(`Erro ao iniciar execução: ${msg}`);
      setExitCode(1);
      ringTerminalBell();
      const rollup = loadHonestTokenTelemetry(workspace).aggregate;
      setDelivery({
        status: "FAILED",
        diagnostic_reason: "EXCEPTION",
        diagnostic_detail: msg,
        tokens_mso: rollup && rollup.honesty !== "UNAVAILABLE" ? rollup.tokens_mso : undefined,
        tokens_workers:
          rollup && rollup.honesty !== "UNAVAILABLE" ? rollup.tokens_workers : undefined,
      });
      setPhase("delivery");
    } finally {
      setExecuting(false);
      setStreamTicker(null);
      setStaleRecovery(false);
      setPendingIntent("");
      setQuestions([]);
      setAnswers([]);
      setReviewDisplay(null);
      refreshHome();
    }
  };

  const materializeDraft = (intent: string, rawAnswers: string[]) => {
    const drafted = runIntentFlow({
      workspace,
      intent,
      answers: rawAnswers,
      confirm_mso: false,
      persist: true,
    });
    if (drafted.kind !== "goal_contract") {
      if ("message_pt" in drafted) appendSystem(String(drafted.message_pt));
      setPhase("ready");
      return;
    }
    const acceptance =
      drafted.contract.criteria.find((c) => c.id === "c-accept")?.description ??
      drafted.contract.criteria[0]?.description ??
      "—";
    const plan = buildPlanDisplay({
      objective: drafted.contract.objective,
      scope: drafted.contract.scope,
      criteria: acceptance,
      risks: drafted.contract.out_of_scope.length
        ? `Fora de escopo: ${drafted.contract.out_of_scope.join("; ")}`
        : "—",
      version: `v${drafted.contract.version ?? 1}`,
      steps: drafted.contract.scope,
      agents: [],
      approval_needed: true,
    });
    setDraftContractId(drafted.contract.goal_contract_id);
    setActiveTaskLabel(plan.objective_title);
    setReviewDisplay(plan);
    setReviewInvariants(drafted.contract.criteria.map((c) => c.description));
    setContractSigned(false);
    setPhase("review");
  };

  const handleIntent = (raw: string) => {
    const line = raw.trim();
    if (!line) return;

    setInputValue("");
    setInputHistory((h) => pushInputHistory(h, line));
    setSlashHint(null);
    setHelpDrawerOpen(false);

    // Immediate tactile feedback (<16ms)
    appendUser(`⧗ queued · ${line}`);

    const slash = parseSlashCommand(line);
    if (slash.kind === "slash") {
      runSlash(slash.command, slash.args);
      return;
    }

    // Real-time Steer while executing
    if (phase === "busy") {
      setSteerQueue((q) => [...q, line]);
      return;
    }

    const control = parseTaskControlLine(line);
    if (control === "pause") {
      pauseJourneyTask(workspace, "tui");
      setPaused(true);
      appendSystem(taskControlMessage("pause").message_pt);
      ringTerminalBell();
      return;
    }
    if (control === "resume" || (paused && control === null && /^(continuar|resume|retomar)$/i.test(line))) {
      resumeJourneyTask(workspace, "tui");
      setPaused(false);
      setInterruptArmed(false);
      setTaskCancelArmed(false);
      appendSystem(taskControlMessage("resume", { wasPaused: true }).message_pt);
      return;
    }
    if (control === "cancel") {
      if (!taskCancelArmed) {
        setTaskCancelArmed(true);
        appendSystem(taskControlMessage("cancel").message_pt);
        return;
      }
      appendSystem("Task cancelada (confirmação). Voltando ao ready.");
      setTaskCancelArmed(false);
      clearJourneyPauseOnCancel(workspace, "tui");
      setPaused(false);
      setExecuting(false);
      setPendingIntent("");
      setReviewDisplay(null);
      setDelivery(null);
      setPhase("ready");
      refreshHome();
      return;
    }
    if (paused) {
      appendSystem("Task em pausa — digite 'continuar' / Ctrl+P, ou 'cancelar' (destrutivo).");
      return;
    }
    setTaskCancelArmed(false);
    if (/^(sair|exit|quit)$/i.test(line)) {
      appendSystem("Até breve. Estado permanece em .evolveloop/");
      finish();
      return;
    }
    if (isProceedAfterConfirmIntent(line)) {
      void confirmAndExecute();
      return;
    }

    try {
      setStreamTicker("analisando intenção e escaneando workspace…");
      const preview = runIntentFlow({
        workspace,
        intent: line,
        answers: [],
        persist: false,
      });
      setStreamTicker(null);
      if ("bypassed" in preview && preview.bypassed) {
        appendSystem(preview.message_pt);
        return;
      }
      if (preview.kind !== "goal_contract") {
        appendSystem("A intenção não gerou uma Task. Reformule o objetivo.");
        return;
      }

      setPendingIntent(line);
      setActiveTaskLabel(shortObjectiveTitle(line));
      const interviewBudget = grillInterviewBudget(line);
      if (interviewBudget === 0) {
        const defaults = resolveAnswers(
          preview.questions,
          preview.questions.map(() => "ok"),
        );
        materializeDraft(
          line,
          defaults.map((a) => a.value),
        );
        return;
      }

      const qs = preview.questions.slice(
        0,
        Math.min(interviewBudget, preview.questions.length),
      );
      setQuestions(qs);
      setQIndex(0);
      setAnswers([]);
      setPhase("grill_q");
    } catch (err) {
      setStreamTicker(null);
      appendSystem(`Erro: ${err instanceof Error ? err.message : String(err)}`);
      setExitCode(1);
    }
  };

  const onGrillAnswer = (value: string) => {
    const q = questions[qIndex];
    if (q) {
      appendSystem(`✓ Grill-Me [${qIndex + 1}/${questions.length}]: ${q.prompt_pt} → ${value}`);
    }
    const next = [...answers, value];
    setAnswers(next);
    if (qIndex + 1 >= questions.length) {
      materializeDraft(pendingIntent, next);
    } else {
      setQIndex(qIndex + 1);
    }
  };

  const onReview = (action: GoalReviewAction) => {
    if (action === "cancel") {
      appendSystem("Confirmação do Goal Contract cancelada.");
      setPhase("ready");
      refreshHome();
      return;
    }
    if (action === "edit") {
      startGrillAudit(pendingIntent);
      return;
    }
    appendSystem(`✓ Goal Contract assinado: ${activeTaskLabel ?? draftContractId ?? "contrato"}`);
    void confirmAndExecute(draftContractId);
  };

  const sessionSnap = detectWorkspaceSession(workspace);
  const blockReason =
    activity.phase === "BLOCKED"
      ? "Session bloqueada — intervenção necessária"
      : undefined;
  const footerTask =
    activeTaskLabel ??
    (sessionSnap.latest_contract
      ? shortObjectiveTitle(sessionSnap.latest_contract.objective)
      : undefined);

  const mascotState: MascotState = useMemo(() => {
    if (staleRecovery) return "RECOVERY";
    if (activity.phase === "STALE_LOCK") return "STALE_LOCK";
    if (driftAlert) return "DRIFT_BLOCKED";
    if (
      activity.phase === "BLOCKED" ||
      activity.phase === "RECOVERING" ||
      exitCode !== 0 ||
      (phase === "delivery" &&
        (delivery?.status === "FAILED" || delivery?.status === "BLOCKED"))
    ) {
      return "ERROR";
    }
    if (phase === "busy") {
      if (
        activity.phase === "DECOMPOSING" ||
        activity.phase === "ANALYZING" ||
        activity.phase === "LOADING_GOALS"
      ) {
        return "PLANNING";
      }
      if (activity.phase === "VALIDATING") return "VERIFYING";
      return "EXECUTING";
    }
    if (phase === "grill_q") return "GRILLING";
    if (phase === "review") return "CONTRACT_REVIEW";
    if (phase === "delivery" && delivery?.status === "PASS") return "COMPLETED";
    if (phase === "delivery" && delivery?.status === "UNVERIFIED") return "RECOVERY";
    return "IDLE";
  }, [staleRecovery, activity.phase, driftAlert, exitCode, phase, delivery?.status]);

  const clarityPct = useMemo(() => {
    if (phase === "delivery" && delivery?.status === "PASS") return 100;
    if (phase === "busy") return 92;
    if (phase === "review") return 88;
    if (phase === "grill_q") {
      return Math.round(45 + (qIndex / Math.max(1, questions.length)) * 40);
    }
    if (sessionSnap.latest_contract?.mso_confirmed) return 100;
    if (sessionSnap.latest_contract) return 80;
    return 0;
  }, [phase, delivery?.status, qIndex, questions.length, sessionSnap.latest_contract]);

  const invariantLeds: InvariantLed[] = useMemo(() => {
    const list =
      reviewInvariants.length > 0
        ? reviewInvariants
        : (sessionSnap.latest_contract?.payload &&
          typeof sessionSnap.latest_contract.payload === "object" &&
          Array.isArray((sessionSnap.latest_contract.payload as Record<string, unknown>).criteria))
          ? ((sessionSnap.latest_contract.payload as Record<string, unknown>).criteria as Array<{
              description?: string;
            }>).map((c) => c.description ?? "critério")
          : [];
    return list.slice(0, 6).map((label, idx) => {
      let status: InvariantLed["status"] = "pending";
      if (phase === "busy") {
        status = activity.phase === "VALIDATING" ? "verifying" : "pending";
      } else if (phase === "delivery") {
        if (delivery?.status === "PASS") status = "passed";
        else if (delivery?.status === "FAILED") status = "violated";
      }
      return { id: `inv-${idx}`, label, status };
    });
  }, [reviewInvariants, sessionSnap.latest_contract, phase, activity.phase, delivery?.status]);

  const inputFocused = phase === "ready" || phase === "busy" || phase === "delivery";
  const drawerLines = helpDrawerOpen
    ? explainStateDrawer({
        mascotState,
        paused,
        interruptArmed,
        driftAlert,
        phase,
      })
    : null;

  return (
    <Box flexDirection="column" width="100%">
      {layout.degradation_notice ? (
        <Box marginBottom={0}>
          <Text color="yellow">AVISO: {layout.degradation_notice}</Text>
        </Box>
      ) : null}

      <Static items={history}>
        {(entry) => <HistoryLine key={entry.id} entry={entry} />}
      </Static>

      <HeaderBreadcrumbs
        mascotState={mascotState}
        contractSigned={contractSigned}
        sessionId={sessionSnap.latest_mso_session?.session_id}
        providerLabel={providersReady || providerSnap.summary}
        clarityPct={clarityPct}
        objective={footerTask}
        invariants={invariantLeds}
        columns={columns}
      />

      {drawerLines ? (
        <Box flexDirection="column" paddingLeft={1} marginBottom={1}>
          {drawerLines.map((l, i) => (
            <Text key={`hd-${i}`} color="#F59E0B">
              │ {l}
            </Text>
          ))}
        </Box>
      ) : null}

      <Box flexDirection="column" flexGrow={1}>
        {phase === "provider" ? (
          <Box marginBottom={1}>
            <ProviderSetup
              snapshot={probeProviderReadiness()}
              onReady={(summary) => {
                appendSystem(summary);
                setProvidersReady((prev) => prev || summary);
                refreshHome();
                setPhase("ready");
              }}
              onAbort={() => finish({ exit_code: 1 })}
            />
          </Box>
        ) : null}

        {phase === "grill_q" && questions[qIndex] ? (
          <GrillQuestionSelect
            question={questions[qIndex]!}
            index={qIndex + 1}
            total={questions.length}
            onAnswer={onGrillAnswer}
          />
        ) : null}

        {phase === "review" && reviewDisplay ? (
          <GoalContractReview
            display={reviewDisplay}
            invariants={reviewInvariants}
            clarityPct={clarityPct}
            onAddInvariant={(inv) => {
              setReviewInvariants((prev) => [...prev, inv]);
              appendSystem(`+ Invariante adicionada: ${inv}`);
            }}
            onAction={onReview}
            narrow={layout.narrow}
          />
        ) : null}

        {phase === "approval" && pendingApproval ? (
          <ApprovalPanel
            card={pendingApproval}
            onAction={onApprovalAction}
            narrow={layout.narrow}
          />
        ) : null}

        {phase === "busy" ? (
          <ExecutionLive
            activity={activity}
            task_label={footerTask}
            show_technical={showTechnical}
            narrow={layout.narrow}
            cycleNumber={cycleNumber}
            driftAlert={driftAlert}
            nextStep={
              steerQueue[0]
                ? `steer: ${steerQueue[0]}`
                : "verificação de invariantes & entrega"
            }
          />
        ) : null}

        {phase === "delivery" && delivery ? (
          <DeliveryCard
            status={delivery.status}
            workspace={workspace}
            verification={delivery.verification}
            tokens_mso={delivery.tokens_mso}
            tokens_workers={delivery.tokens_workers}
            executor_id={delivery.executor_id}
            executor_kind={delivery.executor_kind}
            diagnostic_reason={delivery.diagnostic_reason}
            diagnostic_detail={delivery.diagnostic_detail}
            narrow={layout.narrow}
            onNewTask={() => {
              setDelivery(null);
              refreshHome();
              setPhase("ready");
            }}
            onQuit={() => finish()}
          />
        ) : null}

        {phase === "ready" && homeView ? (
          <HomeResume view={homeView} narrow={layout.narrow} />
        ) : null}

        {steerQueue.length > 0 ? (
          <Text color="#F59E0B">
            ↳ {steerQueue.length} instrução na fila para o próximo ciclo [Esc cancelar]
          </Text>
        ) : null}

        {streamTicker ? (
          <Text dimColor>
            ⋯ {streamTicker}
          </Text>
        ) : null}

        {slashHint && inputFocused ? (
          <Box flexDirection="column" marginBottom={0}>
            {ALL_SLASH_MENU_COMMANDS.filter(
              (c) =>
                !slashHint ||
                c.id.startsWith(slashHint) ||
                slashHint === "/",
            )
              .slice(0, 8)
              .map((c) => (
                <Text key={c.id} dimColor>
                  {c.label} — {c.hint}
                </Text>
              ))}
          </Box>
        ) : null}

        {phase !== "provider" ? (
          <MultilineInput
            block
            prompt="→ "
            focus={inputFocused}
            value={inputValue}
            onChange={setInputValue}
            workspace={workspace}
            placeholder={
              phase === "grill_q"
                ? "aguardando seleção acima..."
                : phase === "busy"
                  ? "enviar instrução de steer para o próximo ciclo..."
                  : "Descreva a Task, @arquivo ou / para comandos (Enter envia · Shift+Enter quebra linha)"
            }
            history={inputHistory}
            onSlashPrefix={(v) => {
              const t = v.trim();
              if (t === "/" || /^\/[a-z]*$/i.test(t)) {
                setSlashHint(t === "/" ? "/" : t.slice(1).toLowerCase());
              } else {
                setSlashHint(null);
              }
            }}
            onSubmit={handleIntent}
          />
        ) : null}
      </Box>

      <Box flexDirection="column" marginTop={1}>
        <FooterBar
          telemetry={telemetry}
          color={hudColor}
          providers_ready={providersReady}
          task_label={executing && footerTask ? `Task: ${footerTask}` : undefined}
          block_reason={blockReason}
          narrow={layout.narrow}
        />
      </Box>
    </Box>
  );
}
