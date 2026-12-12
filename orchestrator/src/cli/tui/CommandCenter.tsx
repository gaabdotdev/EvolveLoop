/**
 * Ink surface for the V6.3 Command Center.
 * Renders the text projection. It does not invent rows.
 */

import React from "react";
import { Box, Text } from "ink";
import type { CenterLine } from "../../v3/command-center/view.js";

const TONE: Record<CenterLine["tone"], string> = {
  text: "white",
  muted: "gray",
  accent: "green",
  warn: "yellow",
  danger: "red",
};

export function CommandCenter({ lines }: { lines: CenterLine[] }): React.ReactElement {
  return (
    <Box flexDirection="column" marginBottom={1}>
      {lines.map((row, index) => (
        <Text key={`${index}-${row.text}`} color={TONE[row.tone]}>
          {row.text}
        </Text>
      ))}
    </Box>
  );
}
