/**
 * Multiline Ink input (Open Canvas — no borderStyle) with bracketed-paste,
 * session history (↑/↓), Shift+Enter newline, and @file autocomplete.
 */

import React, { useMemo, useRef, useState } from "react";
import { Box, Text, useInput } from "ink";
import {
  applyMultilineInput,
  createMultilineInputState,
  type MultilineInputState,
} from "./multiline-input-logic.js";
import {
  applyAtCompletion,
  extractAtMentionQuery,
  filterAtFiles,
  scanWorkspaceFiles,
} from "./useCommandInput.js";

export interface MultilineInputProps {
  prompt?: string;
  value?: string;
  onChange?: (value: string) => void;
  onSubmit: (value: string) => void;
  /** When false, ignore input and visually recede (Single Action Focus). */
  focus?: boolean;
  mask?: boolean;
  placeholder?: string;
  history?: string[];
  /** Visual block mode (Open Canvas horizontal divider, zero border boxes). */
  block?: boolean;
  /** Workspace root for `@` file autocomplete. */
  workspace?: string;
  /** Called when value looks like `/…` for slash menu. */
  onSlashPrefix?: (value: string) => void;
}

export { pushInputHistory } from "./input-history.js";
export {
  applyMultilineInput,
  createMultilineInputState,
  PASTE_START,
  PASTE_END,
} from "./multiline-input-logic.js";

export function MultilineInput({
  prompt = "→ ",
  value: controlled,
  onChange,
  onSubmit,
  focus = true,
  mask = false,
  placeholder = "",
  history = [],
  block = false,
  workspace,
  onSlashPrefix,
}: MultilineInputProps): React.ReactElement {
  const [internal, setInternal] = useState("");
  const logicRef = useRef<MultilineInputState>(createMultilineInputState(""));
  const value = controlled ?? internal;

  if (logicRef.current.value !== value && controlled !== undefined) {
    logicRef.current = { ...logicRef.current, value };
  }

  const workspaceFiles = useMemo(
    () => (workspace ? scanWorkspaceFiles(workspace) : []),
    [workspace],
  );
  const atQuery = useMemo(
    () => (focus && !mask ? extractAtMentionQuery(value) : null),
    [focus, mask, value],
  );
  const atMatches = useMemo(
    () => (atQuery !== null ? filterAtFiles(workspaceFiles, atQuery, 5) : []),
    [atQuery, workspaceFiles],
  );

  const publish = (next: MultilineInputState) => {
    logicRef.current = next;
    if (controlled === undefined) setInternal(next.value);
    onChange?.(next.value);
    onSlashPrefix?.(next.value);
  };

  useInput(
    (input, key) => {
      if (!focus) return;
      if (key.tab && atMatches.length > 0) {
        const completed = applyAtCompletion(value, atMatches[0]!);
        publish({ ...logicRef.current, value: completed });
        return;
      }
      const base: MultilineInputState = {
        ...logicRef.current,
        value: controlled !== undefined ? value : logicRef.current.value,
      };
      const { state: next, effect } = applyMultilineInput(
        base,
        input,
        key,
        history,
      );
      publish(next);
      if (effect.type === "submit") {
        onSubmit(effect.value);
      }
    },
    { isActive: focus },
  );

  const display = mask ? "*".repeat(value.length) : value;
  const shown = display.length === 0 && placeholder ? placeholder : display;
  const lines = (shown || " ").split("\n");
  const emptyPlaceholder = display.length === 0 && Boolean(placeholder);

  const body = (
    <Box flexDirection="column">
      {atMatches.length > 0 ? (
        <Box flexDirection="column" marginBottom={0}>
          {atMatches.map((f, i) => (
            <Text key={`at-${f}`} color={i === 0 ? "#22C55E" : "#71717A"}>
              {i === 0 ? "  ▸ @" : "    @"}
              {f}
              {i === 0 ? " (Tab)" : ""}
            </Text>
          ))}
        </Box>
      ) : null}
      <Text dimColor={!focus}>
        <Text color={focus ? "#22C55E" : "#71717A"}>{prompt}</Text>
        {emptyPlaceholder ? (
          <Text dimColor>{placeholder}</Text>
        ) : (
          <Text>{lines[0]}</Text>
        )}
        {focus ? <Text inverse> </Text> : null}
      </Text>
      {lines.slice(1).map((line, i) => (
        <Text key={`ml-${i}`} dimColor={!focus}>
          {line || " "}
        </Text>
      ))}
    </Box>
  );

  if (!block) return body;

  return (
    <Box flexDirection="column" marginTop={0} paddingX={1}>
      <Text color="#27272A">{"─".repeat(48)}</Text>
      {body}
    </Box>
  );
}
