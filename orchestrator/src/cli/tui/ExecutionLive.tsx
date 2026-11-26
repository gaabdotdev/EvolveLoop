/**
 * Live execution HUD — Open Canvas expanded active cycle (▾) with semantic diff collapse
 * for finished cycles (▸), drift alerts (⚠ DRIFT BLOCKED), and always 1 ghost next-step line.
 */

import React, { useEffect, useState } from "react";
import { Box, Text } from "ink";
import {
  formatElapsed,
  formatLastSignalHint,
  formatSilenceHint,
  isSilentTooLong,
  type ActivityWindowState,
} from "./activity-window.js";

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"] as const;

const SESSION_PT: Record<string, string> = {
  INIT: "início",
  LOADING_GOALS: "carregando",
  ANALYZING: "analisando",
  DECOMPOSING: "decompondo",
  DELEGATING: "delegando",
  WAITING_AGENTS: "aguardando agents",
  VALIDATING: "validando",
  BLOCKED: "bloqueada",
  RECOVERING: "recuperando",
  "TRUE-FULL-PASS": "concluída (verificada)",
};

export interface CycleSummary {
  cycle: number;
  elapsed: string;
  clarityBefore: number;
  clarityAfter: number;
  invariantsPassed: number;
  invariantsTotal: number;
}

export function formatCollapsedCycleLine(c: CycleSummary): string {
  const num = String(c.cycle).padStart(2, "0");
  return `▸ CYCLE ${num} [${c.elapsed}]  clarity: ${c.clarityBefore}% ──▶ ${c.clarityAfter}% · ${c.invariantsPassed}/${c.invariantsTotal} invariantes verdes`;
}

export interface ExecutionLiveProps {
  activity: ActivityWindowState;
  /** Injected clock for tests; defaults to Date.now. */
  nowMs?: number;
  task_label?: string;
  /** Show raw activity events (Ctrl+O). Default off. */
  show_technical?: boolean;
  narrow?: boolean;
  cycleNumber?: number;
  nextStep?: string;
  driftAlert?: string;
  activeWorkers?: string[];
}

export function ExecutionLive({
  activity,
  nowMs: nowProp,
  task_label,
  show_technical = false,
  narrow = false,
  cycleNumber = 1,
  nextStep = "aguardando próximo passo na fila",
  driftAlert,
  activeWorkers = [],
}: ExecutionLiveProps): React.ReactElement {
  const [tick, setTick] = useState(0);
  const [spin, setSpin] = useState(0);

  useEffect(() => {
    const t = setInterval(() => {
      setTick((n) => n + 1);
      setSpin((n) => (n + 1) % SPINNER.length);
    }, 200);
    return () => clearInterval(t);
  }, []);

  void tick;
  const now = nowProp ?? Date.now();
  const elapsed = formatElapsed(now - activity.started_at_ms);
  const silent = isSilentTooLong(activity, now);
  const sessionPt = SESSION_PT[activity.phase] ?? activity.phase;
  const agent = activity.worker ? ` · Agent: ${activity.worker}` : "";
  const blocked = activity.phase === "BLOCKED";
  const cycleTag = `CYCLE ${String(cycleNumber).padStart(2, "0")}`;

  return (
    <Box flexDirection="column" marginBottom={1} paddingLeft={1}>
      <Text>
        <Text color="#FAFAFA" bold>
          ▾ {cycleTag}{" "}
        </Text>
        <Text color="#22C55E">{SPINNER[spin]} </Text>
        {task_label ? (
          <Text>
            <Text bold>{task_label}</Text>
            {" · "}
          </Text>
        ) : null}
        <Text bold>{sessionPt}</Text>
        <Text color="#71717A">
          {" "}
          [{elapsed}]{agent} · {formatLastSignalHint(activity, now)}
        </Text>
      </Text>

      {activeWorkers.map((w, idx) => (
        <Text key={`wk-${idx}`}>
          <Text color="#3F3F46">├─ </Text>
          <Text color="#FAFAFA">{w}</Text>
        </Text>
      ))}

      {driftAlert ? (
        <Text>
          <Text color="#3F3F46">├─ </Text>
          <Text color="#EF4444" bold>
            ⚠ DRIFT BLOCKED:{" "}
          </Text>
          <Text color="#EF4444">{driftAlert}</Text>
        </Text>
      ) : null}

      {blocked ? (
        <Text>
          <Text color="#3F3F46">├─ </Text>
          <Text color="#F59E0B">
            ■ Bloqueio: Session precisa de intervenção (veja /status)
          </Text>
        </Text>
      ) : null}

      {silent ? (
        <Text>
          <Text color="#3F3F46">├─ </Text>
          <Text color="#F59E0B">{formatSilenceHint(activity, now)}</Text>
        </Text>
      ) : null}

      {show_technical ? (
        <Box flexDirection="column">
          {activity.events.map((ev) => (
            <Text key={ev.id} color="#71717A">
              <Text color="#3F3F46">│  </Text>
              {ev.text}
            </Text>
          ))}
        </Box>
      ) : activity.events.length > 0 && !narrow ? (
        <Text color="#71717A">
          <Text color="#3F3F46">├─ </Text>
          último sinal: {activity.events[activity.events.length - 1]!.text.slice(0, 72)}
        </Text>
      ) : null}

      <Text dimColor>
        <Text color="#3F3F46">└─ </Text>◌ next{"           "}
        {nextStep}
      </Text>
    </Box>
  );
}
