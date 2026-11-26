/**
 * Opinionative Grill-Me question selector (Open Canvas — no borderStyle).
 * Supports up to 3 opinionative choices + fixed 4th option: [✎] Outro (digitar resposta customizada...).
 * Navigation: ↑/↓ or 1-4 + Enter; pressing 4 or selecting [✎] opens inline text input immediately.
 */

import React, { useEffect, useMemo, useState } from "react";
import { Box, Text, useInput } from "ink";
import { MultilineInput } from "./MultilineInput.js";
import type { GrillMeQuestion } from "../../v3/grill-me/session.js";

export const CUSTOM_CHOICE_LABEL =
  "[✎] Outro (digitar resposta customizada...)";

export function normalizeGrillChoices(question: GrillMeQuestion): string[] {
  const raw = question.choices?.length
    ? question.choices
    : [question.default_answer];
  const opinionative = raw
    .filter((c) => !/^(\[✎\]\s*)?outro/i.test(c.trim()))
    .slice(0, 3);
  if (opinionative.length === 0) {
    opinionative.push(question.default_answer);
  }
  return [...opinionative, CUSTOM_CHOICE_LABEL];
}

export interface GrillQuestionSelectProps {
  question: GrillMeQuestion;
  index: number;
  total: number;
  onAnswer: (value: string) => void;
}

export function GrillQuestionSelect({
  question,
  index,
  total,
  onAnswer,
}: GrillQuestionSelectProps): React.ReactElement {
  const choices = useMemo(() => normalizeGrillChoices(question), [question]);
  const customIndex = choices.length - 1;
  const [idx, setIdx] = useState(0);
  const [custom, setCustom] = useState(false);
  const [customVal, setCustomVal] = useState("");

  useEffect(() => {
    setIdx(0);
    setCustom(false);
    setCustomVal("");
  }, [question.id, index]);

  useInput(
    (input, key) => {
      if (custom) return;
      if (key.upArrow) {
        setIdx((i) => (i <= 0 ? choices.length - 1 : i - 1));
        return;
      }
      if (key.downArrow) {
        setIdx((i) => (i + 1) % choices.length);
        return;
      }
      if (input === "1" || input === "2" || input === "3" || input === "4") {
        const numIdx = Number(input) - 1;
        if (numIdx < choices.length) {
          setIdx(numIdx);
          if (numIdx === customIndex) {
            setCustom(true);
          }
        }
        return;
      }
      if (key.return || input === " ") {
        if (idx === customIndex) {
          setCustom(true);
          return;
        }
        onAnswer(choices[idx]!);
      }
    },
    { isActive: !custom },
  );

  return (
    <Box flexDirection="column" marginBottom={1} paddingLeft={1}>
      <Text>
        <Text color="#FAFAFA" bold>
          ├─ Grill-Me [{index}/{total}]
        </Text>{" "}
        <Text color="#71717A">· ↑↓ ou 1–{choices.length} + Enter</Text>
      </Text>
      <Text>
        <Text color="#3F3F46">│ </Text>
        <Text bold color="#FAFAFA">
          {question.prompt_pt}
        </Text>
      </Text>
      {choices.map((c, i) => {
        const isLast = i === choices.length - 1;
        const branch = isLast ? "└─" : "├─";
        const selected = i === idx;
        if (isLast && custom) {
          return (
            <Box key={`ch-${i}`} flexDirection="row">
              <Text color="#3F3F46">{branch} </Text>
              <Text color="#22C55E" bold>
                [{i + 1}]{" "}
              </Text>
              <MultilineInput
                prompt="✎ "
                value={customVal}
                onChange={setCustomVal}
                onSubmit={(v) => onAnswer(v.trim() || question.default_answer)}
                placeholder="digite sua resposta e pressione Enter..."
              />
            </Box>
          );
        }
        return (
          <Text key={`ch-${i}`}>
            <Text color="#3F3F46">{branch} </Text>
            <Text color={selected ? "#22C55E" : "#71717A"} bold={selected}>
              {selected ? "❯ " : "  "}
              [{i + 1}] {c}
            </Text>
          </Text>
        );
      })}
    </Box>
  );
}
