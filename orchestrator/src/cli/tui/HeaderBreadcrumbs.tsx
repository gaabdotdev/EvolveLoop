/**
 * Permanent Header with Mascot + Breadcrumbs (Open Canvas, zero border pollution).
 * Displays version/session, active provider/model, clarity %, truncated objective (<= 55),
 * and invariant LEDs: [■ ■ ▣ □].
 */

import React from "react";
import { Box, Text } from "ink";
import {
  Mascot,
  MASCOT_COLLAPSE_COLUMNS,
  type MascotState,
} from "./Mascot.js";

export type InvariantLedStatus = "pending" | "verifying" | "passed" | "violated";

export interface InvariantLed {
  id: string;
  label?: string;
  status: InvariantLedStatus;
}

export function invariantLedSymbol(status: InvariantLedStatus): string {
  switch (status) {
    case "passed":
      return "■";
    case "verifying":
      return "▣";
    case "violated":
      return "✖";
    case "pending":
    default:
      return "□";
  }
}

export function invariantLedColor(status: InvariantLedStatus): string {
  switch (status) {
    case "passed":
      return "#22C55E";
    case "verifying":
      return "#F59E0B";
    case "violated":
      return "#EF4444";
    case "pending":
    default:
      return "#71717A";
  }
}

export function truncateObjective55(objective?: string): string {
  const clean = (objective ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return "aguardando objetivo";
  if (clean.length <= 55) return clean;
  return clean.slice(0, 54) + "…";
}

export interface HeaderBreadcrumbsProps {
  mascotState: MascotState;
  contractSigned?: boolean;
  version?: string;
  sessionId?: string;
  providerLabel: string;
  clarityPct: number;
  objective?: string;
  invariants: readonly InvariantLed[];
  columns?: number;
}

export function HeaderBreadcrumbs({
  mascotState,
  contractSigned = false,
  version = "2.0.0",
  sessionId,
  providerLabel,
  clarityPct,
  objective,
  invariants,
  columns = process.stdout.columns ?? 100,
}: HeaderBreadcrumbsProps): React.ReactElement {
  const compact = columns < MASCOT_COLLAPSE_COLUMNS;
  const clampedClarity = Math.max(0, Math.min(100, Math.round(clarityPct)));
  const sessionTag = sessionId ? sessionId.slice(0, 12) : "local";
  const objText = truncateObjective55(objective);
  const leds: readonly InvariantLed[] =
    invariants.length > 0
      ? invariants
      : [{ id: "default-0", status: "pending" }];

  if (compact) {
    return (
      <Box flexDirection="column" marginBottom={1}>
        <Box flexDirection="row" justifyContent="space-between">
          <Mascot
            state={mascotState}
            columns={columns}
            contractSigned={contractSigned}
          />
          <Text dimColor>
            {" "}
            v{version} · {providerLabel || "—"} · clarity: {clampedClarity}%
          </Text>
        </Box>
        <Text dimColor>
          {objText} · INVARIANTS: [
          {leds.map((l, i) => (
            <Text key={l.id} color={invariantLedColor(l.status)}>
              {i > 0 ? " " : ""}
              {invariantLedSymbol(l.status)}
            </Text>
          ))}
          ]
        </Text>
        <Text color="#27272A">{"─".repeat(Math.max(20, Math.min(columns, 120)))}</Text>
      </Box>
    );
  }

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Box flexDirection="row">
        <Mascot
          state={mascotState}
          columns={columns}
          contractSigned={contractSigned}
        />
        <Box flexDirection="column" marginLeft={2} justifyContent="center">
          <Text>
            <Text bold color="#FAFAFA">
              evolveLoop
            </Text>{" "}
            <Text color="#71717A">
              v{version} · session:{sessionTag}
            </Text>
          </Text>
          <Text>
            <Text color="#71717A">provider: </Text>
            <Text color="#FAFAFA">{providerLabel || "não configurado"}</Text>
            <Text color="#71717A"> · clarity: </Text>
            <Text color={clampedClarity >= 80 ? "#22C55E" : "#F59E0B"} bold>
              {clampedClarity}%
            </Text>
          </Text>
          <Text>
            <Text color="#71717A">contrato: </Text>
            <Text>{objText}</Text>
          </Text>
          <Text>
            <Text color="#71717A">INVARIANTS: [</Text>
            {leds.map((l, i) => (
              <Text key={l.id} color={invariantLedColor(l.status)}>
                {i > 0 ? " " : ""}
                {invariantLedSymbol(l.status)}
              </Text>
            ))}
            <Text color="#71717A">]</Text>
          </Text>
          <Text color="#71717A">
            estado: <Text bold>{mascotState}</Text> · ? ajuda · / comandos
          </Text>
        </Box>
      </Box>
      <Text color="#27272A">{"─".repeat(Math.max(40, Math.min(columns, 120)))}</Text>
    </Box>
  );
}
