/**
 * Failure classification for the repair loop.
 * A hypothesis is not a confirmed root cause.
 */

export type FailureClass =
  | "build"
  | "typecheck"
  | "lint"
  | "test"
  | "acceptance"
  | "missing_artifact"
  | "invalid_diff"
  | "provider"
  | "tool"
  | "sandbox"
  | "permission"
  | "timeout"
  | "verifier"
  | "workspace_conflict";

export interface ClassifiedFailure {
  class: FailureClass;
  symptom: string;
  evidence: string[];
  hypothesis: string;
  confirmed_cause: string | null;
  recoverable: boolean;
  signature: string;
}

export function classifyFailure(input: {
  backend_status?: string;
  backend_code?: string;
  error_category?: string;
  validator_status?: string;
  validator_code?: string;
  reasons?: string[];
  exit_code?: number | null;
}): ClassifiedFailure {
  const reasons = input.reasons ?? [];
  const blob = [
    input.backend_code ?? "",
    input.error_category ?? "",
    input.validator_code ?? "",
    ...reasons,
  ]
    .join(" ")
    .toLowerCase();

  let failureClass: FailureClass = "acceptance";
  if (input.error_category === "timeout" || blob.includes("timeout")) failureClass = "timeout";
  else if (blob.includes("rate_limit") || blob.includes("unavailable") || input.backend_status === "failed")
    failureClass = "provider";
  else if (blob.includes("consent") || blob.includes("denied") || blob.includes("permission"))
    failureClass = "permission";
  else if (blob.includes("sensitive_diff") || blob.includes("invalid_diff") || blob.includes("test_adulteration"))
    failureClass = "invalid_diff";
  else if (blob.includes("independent_review")) failureClass = "verifier";
  else if (blob.includes("command_failed") || blob.includes("exit_nonzero")) failureClass = "test";
  else if (blob.includes("missing")) failureClass = "missing_artifact";
  else if (blob.includes("typecheck") || blob.includes("tsc")) failureClass = "typecheck";
  else if (blob.includes("lint")) failureClass = "lint";
  else if (blob.includes("build")) failureClass = "build";
  else if (blob.includes("command_failed") || blob.includes("test")) failureClass = "test";
  else if (blob.includes("sandbox") || blob.includes("container")) failureClass = "sandbox";
  else if (blob.includes("tool")) failureClass = "tool";
  else if (input.validator_status === "NOT_PASS" || blob.includes("inconclusive")) failureClass = "verifier";

  const recoverable =
    !blob.includes("independent_review") &&
    failureClass !== "permission" &&
    failureClass !== "invalid_diff" &&
    input.backend_code !== "MISSING_CREDENTIALS" &&
    input.backend_code !== "AUTH_ERROR" &&
    input.backend_code !== "GATEWAY_BLOCKED" &&
    input.backend_status !== "blocked" &&
    input.error_category !== "auth_error" &&
    input.error_category !== "consent_required";

  const evidence = reasons.length > 0 ? reasons.slice(0, 8) : [input.backend_code ?? input.validator_code ?? "no_evidence_line"];
  const signature = `${failureClass}:${input.validator_code ?? input.backend_code ?? "none"}:${evidence[0]}`;

  return {
    class: failureClass,
    symptom: evidence[0] ?? failureClass,
    evidence,
    hypothesis: `The observed ${failureClass} failure may be addressed by a targeted repair. This is not a confirmed root cause.`,
    confirmed_cause: null,
    recoverable,
    signature,
  };
}
