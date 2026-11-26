/**
 * Tardígrado de Dados — EvolveLoop official 7-line mascot & 4-density palette.
 * Maps directly to real orchestrator states; collapses to 1-line emblem when columns < 85.
 */

import React from "react";
import { Box, Text } from "ink";

export type MascotState =
  | "IDLE"
  | "GRILLING"
  | "CONTRACT_REVIEW"
  | "PLANNING"
  | "EXECUTING"
  | "VERIFYING"
  | "COMPLETED"
  | "STALE_LOCK"
  | "ERROR"
  | "RECOVERY"
  | "DRIFT_BLOCKED";

export const MASCOT_COLLAPSE_COLUMNS = 85;
export const MASCOT_INLINE_EMBLEM = "░▒▓█▄ evolveLoop";

export const SPRITE_ACTIVE: readonly string[] = [
  "                ░▒▓█▄  ",
  "      ░▒▒░░   ▄▓██▀▒░  ",
  "  ░▒▓███████████▓▒░    ",
  " ▓█████▓▒░░███████▒░   ",
  " ▀▓██▓▒░   ░▒▓██▀░▒░   ",
  "   ▐█▌░▒░    ▐█▌ ░▒    ",
  "   ▝▀▘       ▝▀▘       ",
];

export const SPRITE_IDLE: readonly string[] = [
  "                       ",
  "      ░▒▒░░            ",
  "  ░▒▓███████████▓▒░    ",
  " ▓█████▓▒░░███████▒░▄▓█▄",
  " ▀▓██▓▒░   ░▒▓██▀░▒░▀██▀",
  "   ▐█▌░▒░    ▐█▌ ░▒    ",
  "   ▝▀▘       ▝▀▘       ",
];

export const SPRITE_ALERT: readonly string[] = [
  "                       ",
  "      ░▒▒░░            ",
  "  ░▒▓▒░▒▓▒░░▒▓▒░▒▓▒░   ",
  " ▒░▒▓▒░░▒▓▒░░▒▓▒░░▒▓░  ",
  " ▀░▒▓▒░   ░▒▓▒░▀░▒░ ▄▓█▄",
  "   ▐▒▌░▒░    ▐▒▌ ░▒ ▀██▀",
  "   ▝▀▘       ▝▀▘       ",
];

export function selectMascotSprite(state: MascotState): readonly string[] {
  if (state === "EXECUTING" || state === "PLANNING" || state === "VERIFYING") {
    return SPRITE_ACTIVE;
  }
  if (
    state === "STALE_LOCK" ||
    state === "ERROR" ||
    state === "RECOVERY" ||
    state === "DRIFT_BLOCKED"
  ) {
    return SPRITE_ALERT;
  }
  return SPRITE_IDLE;
}

export interface MascotPalette {
  solid: string;
  dense: string;
  medium: string;
  light: string;
}

export function resolveMascotPalette(
  state: MascotState,
  contractSigned = false,
): MascotPalette {
  const isAlert =
    state === "STALE_LOCK" ||
    state === "ERROR" ||
    state === "RECOVERY" ||
    state === "DRIFT_BLOCKED";

  if (isAlert) {
    return {
      solid: state === "RECOVERY" ? "#F59E0B" : "#EF4444",
      dense: "#B91C1C",
      medium: "#7F1D1D",
      light: "#450A0A",
    };
  }

  return {
    solid: contractSigned || state === "COMPLETED" ? "#22C55E" : "#FAFAFA",
    dense: "#71717A",
    medium: "#3F3F46",
    light: "#27272A",
  };
}

export function colorForMascotChar(
  ch: string,
  palette: MascotPalette,
): string | undefined {
  if (ch === "█" || ch === "▀" || ch === "▄" || ch === "▌" || ch === "▐") {
    return palette.solid;
  }
  if (ch === "▓") return palette.dense;
  if (ch === "▒") return palette.medium;
  if (ch === "░" || ch === "▝" || ch === "▘") return palette.light;
  return undefined;
}

export interface ColorSpan {
  text: string;
  color?: string;
}

/** Group consecutive characters with identical density color for clean Ink rendering. */
export function tokenizeMascotLine(
  line: string,
  palette: MascotPalette,
): ColorSpan[] {
  const spans: ColorSpan[] = [];
  for (const ch of line) {
    const color = colorForMascotChar(ch, palette);
    const last = spans[spans.length - 1];
    if (last && last.color === color) {
      last.text += ch;
    } else {
      spans.push({ text: ch, color });
    }
  }
  return spans;
}

export interface MascotProps {
  state: MascotState;
  columns?: number;
  contractSigned?: boolean;
}

export function Mascot({
  state,
  columns = process.stdout.columns ?? 100,
  contractSigned = false,
}: MascotProps): React.ReactElement {
  const palette = resolveMascotPalette(state, contractSigned);

  if (columns < MASCOT_COLLAPSE_COLUMNS) {
    const spans = tokenizeMascotLine(MASCOT_INLINE_EMBLEM, palette);
    return (
      <Text>
        {spans.map((s, i) =>
          s.color ? (
            <Text key={`mi-${i}`} color={s.color}>
              {s.text}
            </Text>
          ) : (
            <Text key={`mi-${i}`} bold>
              {s.text}
            </Text>
          ),
        )}
      </Text>
    );
  }

  const sprite = selectMascotSprite(state);
  return (
    <Box flexDirection="column" flexShrink={0}>
      {sprite.map((line, rowIdx) => {
        const spans = tokenizeMascotLine(line, palette);
        return (
          <Text key={`mr-${rowIdx}`}>
            {spans.map((s, colIdx) =>
              s.color ? (
                <Text key={`mc-${rowIdx}-${colIdx}`} color={s.color}>
                  {s.text}
                </Text>
              ) : (
                <Text key={`mc-${rowIdx}-${colIdx}`}>{s.text}</Text>
              ),
            )}
          </Text>
        );
      })}
    </Box>
  );
}
