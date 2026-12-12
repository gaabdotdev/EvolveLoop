/**
 * Minimal repair package. Does not include the repository or the full transcript.
 */

import type { ClassifiedFailure } from "./classify.js";

export interface RepairContext {
  contract_id: string;
  contract_version: number;
  objective: string;
  criteria: string[];
  affected: string[];
  diff_excerpt: string;
  validation_command: string;
  exit_code: number | null;
  output_excerpt: string;
  validator_findings: string[];
  prior_attempts: string[];
  hypothesis: string;
  constraints: string[];
  continuation: "logical_resume";
  text: string;
}

const EXCERPT = 1200;

function clip(value: string, max = EXCERPT): string {
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max)}…`;
}

export function buildRepairContext(input: {
  contract_id: string;
  contract_version: number;
  objective: string;
  criteria: string[];
  failure: ClassifiedFailure;
  diff_excerpt?: string;
  validation_command?: string;
  exit_code?: number | null;
  output_excerpt?: string;
  prior_attempts: string[];
  constraints?: string[];
}): RepairContext {
  const findings = input.failure.evidence.slice(0, 6);
  const diff = clip(input.diff_excerpt ?? "");
  const output = clip(input.output_excerpt ?? "");
  const command = input.validation_command ?? "(none recorded)";
  const lines = [
    "Repair instruction for the same EvolveLoop session. The previous prompt is unchanged.",
    `Continuation: logical_resume. This is a new invocation, not a native provider resume.`,
    `Contract: ${input.contract_id} version ${input.contract_version}`,
    `Objective: ${clip(input.objective, 500)}`,
    `Failure class: ${input.failure.class}`,
    `Symptom: ${input.failure.symptom}`,
    `Hypothesis (unconfirmed): ${input.failure.hypothesis}`,
    `Validation command: ${command}`,
    `Exit code: ${input.exit_code ?? "null"}`,
    `Findings:`,
    ...findings.map((f) => `- ${f}`),
    diff ? `Diff excerpt: ${diff}` : "Diff excerpt: (none collected)",
    output ? `Output excerpt: ${output}` : "Output excerpt: (none collected)",
    input.prior_attempts.length
      ? `Prior attempt signatures: ${input.prior_attempts.join(", ")}`
      : "Prior attempt signatures: (none)",
    "Change only what the finding requires. Do not rewrite unrelated files.",
  ];
  return {
    contract_id: input.contract_id,
    contract_version: input.contract_version,
    objective: input.objective,
    criteria: input.criteria.slice(0, 12),
    affected: [],
    diff_excerpt: diff,
    validation_command: command,
    exit_code: input.exit_code ?? null,
    output_excerpt: output,
    validator_findings: findings,
    prior_attempts: input.prior_attempts,
    hypothesis: input.failure.hypothesis,
    constraints: input.constraints ?? [],
    continuation: "logical_resume",
    text: lines.join("\n"),
  };
}
