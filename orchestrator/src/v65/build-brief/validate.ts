import type { BuildBrief } from "../types.js";
import { BUILD_BRIEF_API_VERSION } from "./schema.js";

export interface BriefValidationIssue {
  code: string;
  path: string;
  message: string;
  severity: "error" | "warning";
}

export interface BriefValidationResult {
  ok: boolean;
  ready_for_build: boolean;
  issues: BriefValidationIssue[];
  critical_questions: string[];
}

const CRITICAL_QUESTION_HINTS =
  /arquitectura|architecture|base\s*de\s*dados|database|auth|autentica|stack|linguagem|framework|deploy|docker/i;

export function validateBuildBrief(brief: unknown): BriefValidationResult {
  const issues: BriefValidationIssue[] = [];

  if (!brief || typeof brief !== "object") {
    return {
      ok: false,
      ready_for_build: false,
      issues: [
        {
          code: "not_object",
          path: "$",
          message: "Build Brief deve ser um objecto",
          severity: "error",
        },
      ],
      critical_questions: [],
    };
  }

  const b = brief as BuildBrief;

  if (b.apiVersion !== BUILD_BRIEF_API_VERSION) {
    issues.push({
      code: "api_version",
      path: "apiVersion",
      message: `apiVersion esperada ${BUILD_BRIEF_API_VERSION}`,
      severity: "error",
    });
  }
  if (b.kind !== "BuildBrief") {
    issues.push({
      code: "kind",
      path: "kind",
      message: "kind deve ser BuildBrief",
      severity: "error",
    });
  }
  if (!b.brief_id || typeof b.brief_id !== "string") {
    issues.push({
      code: "brief_id",
      path: "brief_id",
      message: "brief_id obrigatório",
      severity: "error",
    });
  }
  if (!Number.isInteger(b.version) || b.version < 1) {
    issues.push({
      code: "version",
      path: "version",
      message: "version deve ser inteiro ≥ 1",
      severity: "error",
    });
  }
  if (!b.project?.objective?.trim()) {
    issues.push({
      code: "missing_objective",
      path: "project.objective",
      message: "Objectivo em falta",
      severity: "error",
    });
  }
  if (!b.project?.name?.trim()) {
    issues.push({
      code: "missing_name",
      path: "project.name",
      message: "Nome do projecto em falta",
      severity: "warning",
    });
  }
  if (!Array.isArray(b.acceptance_criteria) || b.acceptance_criteria.length === 0) {
    issues.push({
      code: "no_acceptance",
      path: "acceptance_criteria",
      message: "Sem critérios de aceitação",
      severity: "warning",
    });
  }

  const confirmedDecisions = (b.decisions ?? []).filter((d) => d.status === "confirmed");
  if (confirmedDecisions.length === 0 && Object.keys(b.architecture ?? {}).length === 0) {
    issues.push({
      code: "no_architecture",
      path: "architecture",
      message: "Sem arquitectura nem decisões confirmadas",
      severity: "warning",
    });
  }

  const questions = Array.isArray(b.outstanding_questions)
    ? b.outstanding_questions.map((q) => String(q).trim()).filter(Boolean)
    : [];
  const critical_questions = questions.filter((q) => CRITICAL_QUESTION_HINTS.test(q));

  if (critical_questions.length > 0) {
    issues.push({
      code: "outstanding_critical",
      path: "outstanding_questions",
      message: `${critical_questions.length} pergunta(s) crítica(s) em aberto`,
      severity: "error",
    });
  }

  const errors = issues.filter((i) => i.severity === "error");
  const structuralOk =
    Boolean(b.project?.objective?.trim()) &&
    b.apiVersion === BUILD_BRIEF_API_VERSION &&
    b.kind === "BuildBrief" &&
    Number.isInteger(b.version) &&
    b.version >= 1 &&
    Boolean(b.brief_id);

  const ok = structuralOk && errors.length === 0;

  // ready_for_build: structural + no critical questions + some acceptance/architecture signal
  const ready_for_build =
    structuralOk &&
    critical_questions.length === 0 &&
    ((b.acceptance_criteria?.length ?? 0) > 0 ||
      confirmedDecisions.length > 0 ||
      Object.keys(b.architecture ?? {}).length > 0);

  return { ok, ready_for_build, issues, critical_questions };
}

/** Simpler structural check used by Mode Controller. */
export function isBriefStructurallyValid(brief: BuildBrief): boolean {
  return (
    brief.apiVersion === BUILD_BRIEF_API_VERSION &&
    brief.kind === "BuildBrief" &&
    Boolean(brief.project?.objective?.trim()) &&
    Number.isInteger(brief.version) &&
    brief.version >= 1
  );
}
