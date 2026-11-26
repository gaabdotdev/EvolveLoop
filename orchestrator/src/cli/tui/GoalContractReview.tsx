/**
 * Goal Contract Review Card — formal review with subtle border.
 * Signing Ritual: double Enter in < 1.5s ([██░░] -> [████]) OR Shift+Enter.
 * Inline shortcuts before signing: [a] add invariant · [g] force Grill-Me · [Esc] cancel.
 */

import React, { useEffect, useRef, useState } from "react";
import { Box, Text, useInput } from "ink";
import type { GoalDisplayFields } from "./goal-display.js";
import {
  buildPlanCardView,
  buildPlanDisplay,
  type PlanDisplayFields,
} from "./plan-display.js";
import { narrowCardPadding } from "./layout-narrow.js";
import { MultilineInput } from "./MultilineInput.js";

export type GoalReviewAction = "confirm_execute" | "edit" | "cancel";

export const SIGNING_WINDOW_MS = 1500;

export function signingProgressBar(armed: boolean, signed = false): string {
  if (signed) return "[████]";
  return armed ? "[██░░]" : "[░░░░]";
}

export interface GoalContractReviewProps {
  /** Preferred structured fields (no objective/scope echo). */
  display?: GoalDisplayFields | PlanDisplayFields;
  /** Legacy plain lines fallback. */
  cardLines?: string[];
  onAction: (action: GoalReviewAction) => void;
  onAddInvariant?: (invariant: string) => void;
  invariants?: string[];
  clarityPct?: number;
  focus?: boolean;
  narrow?: boolean;
}

function toPlanFields(
  display: GoalDisplayFields | PlanDisplayFields,
): PlanDisplayFields {
  if ("steps" in display && "agents" in display && "autonomy" in display) {
    return display as PlanDisplayFields;
  }
  return buildPlanDisplay({
    objective: display.objective_title,
    scope: display.scope_items,
    criteria: display.criteria,
    risks: display.risks,
    version: display.version,
    approval_needed: true,
  });
}

export function GoalContractReview({
  display,
  cardLines,
  onAction,
  onAddInvariant,
  invariants = [],
  clarityPct,
  focus = true,
  narrow = false,
}: GoalContractReviewProps): React.ReactElement {
  const [armedAt, setArmedAt] = useState<number | null>(null);
  const [addingInvariant, setAddingInvariant] = useState(false);
  const [invariantDraft, setInvariantDraft] = useState("");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pad = narrowCardPadding(narrow);

  const clearArm = () => {
    setArmedAt(null);
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  useInput(
    (input, key) => {
      if (!focus || addingInvariant) return;
      if (key.escape) {
        clearArm();
        onAction("cancel");
        return;
      }
      if (input.toLowerCase() === "a") {
        clearArm();
        setAddingInvariant(true);
        setInvariantDraft("");
        return;
      }
      if (input.toLowerCase() === "g" || input.toLowerCase() === "e") {
        clearArm();
        onAction("edit");
        return;
      }
      if (key.return) {
        if (key.shift) {
          clearArm();
          onAction("confirm_execute");
          return;
        }
        const now = Date.now();
        if (armedAt !== null && now - armedAt < SIGNING_WINDOW_MS) {
          clearArm();
          onAction("confirm_execute");
        } else {
          clearArm();
          setArmedAt(now);
          timerRef.current = setTimeout(() => {
            setArmedAt(null);
          }, SIGNING_WINDOW_MS);
        }
      }
    },
    { isActive: focus && !addingInvariant },
  );

  const plan = display ? toPlanFields(display) : null;
  const view = plan ? buildPlanCardView(plan) : null;
  const armed = armedAt !== null;

  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor="#3F3F46"
      paddingX={pad.paddingX}
      paddingY={pad.paddingY}
      marginBottom={1}
    >
      <Text>
        <Text bold color="#FAFAFA">
          Goal Contract
        </Text>
        <Text color="#71717A">
          {" "}
          · revisão formal{clarityPct !== undefined ? ` · clarity ${clarityPct}%` : ""}
        </Text>
      </Text>
      {view ? (
        <Box flexDirection="column" marginTop={1}>
          {view.sections.map((sec) => (
            <Text key={sec.label}>
              <Text bold color="#FAFAFA">
                {sec.label}:{" "}
              </Text>
              <Text color="#71717A">{sec.body}</Text>
            </Text>
          ))}
        </Box>
      ) : (
        (cardLines ?? []).map((l, i) => <Text key={`gc-${i}`}>{l}</Text>)
      )}
      {invariants.length > 0 ? (
        <Box flexDirection="column" marginTop={1}>
          <Text bold color="#FAFAFA">
            Invariantes verificáveis:
          </Text>
          {invariants.map((inv, i) => (
            <Text key={`inv-${i}`} color="#71717A">
              {"  "}□ {inv}
            </Text>
          ))}
        </Box>
      ) : null}

      {addingInvariant ? (
        <Box flexDirection="column" marginTop={1}>
          <Text color="#F59E0B">Nova invariante (Enter salva · Esc cancela):</Text>
          <MultilineInput
            prompt="+ "
            value={invariantDraft}
            onChange={setInvariantDraft}
            onSubmit={(val) => {
              const trimmed = val.trim();
              if (trimmed) onAddInvariant?.(trimmed);
              setAddingInvariant(false);
              setInvariantDraft("");
            }}
            placeholder="ex: npx tsc --noEmit sem erros"
          />
        </Box>
      ) : (
        <Box flexDirection="column" marginTop={1}>
          <Text>
            <Text color={armed ? "#22C55E" : "#FAFAFA"} bold>
              {signingProgressBar(armed)}{" "}
            </Text>
            <Text color={armed ? "#22C55E" : "#FAFAFA"}>
              {armed
                ? "Pressione Enter novamente (<1.5s) para assinar e executar!"
                : "Assinar: Enter×2 (<1.5s) ou Shift+Enter"}
            </Text>
          </Text>
          <Text color="#71717A">
            [a] adicionar invariante · [g] nova rodada Grill-Me · [Esc] cancelar
          </Text>
        </Box>
      )}
    </Box>
  );
}
