/**
 * V6.5 — CHAT | BUILD selector strip for Ink home.
 */

import React from "react";
import { Box, Text } from "ink";
import type { ExecutionState, InteractionMode } from "../../v65/types.js";

export interface InteractionModeBarProps {
  mode: InteractionMode;
  executionState: ExecutionState;
  projectName?: string;
  autonomy?: string;
}

export function InteractionModeBar(props: InteractionModeBarProps): React.ReactElement {
  const chatOn = props.mode === "CHAT";
  const buildOn = props.mode === "BUILD";
  return (
    <Box flexDirection="column" marginBottom={1}>
      <Box>
        <Text bold color="cyan">
          EVOLVELOOP
        </Text>
        <Text dimColor>  v6.5</Text>
      </Box>
      <Box>
        <Text color={chatOn ? "green" : "gray"}>
          {chatOn ? "[ CHAT ]" : "  CHAT  "}
        </Text>
        <Text>  </Text>
        <Text color={buildOn ? "yellow" : "gray"}>
          {buildOn ? "[ BUILD ]" : "  BUILD  "}
        </Text>
      </Box>
      <Box>
        <Text dimColor>
          Project: {props.projectName ?? "—"} · Mode: {props.mode} · Exec:{" "}
          {props.executionState}
          {props.autonomy ? ` · Autonomy: ${props.autonomy}` : ""}
        </Text>
      </Box>
    </Box>
  );
}
