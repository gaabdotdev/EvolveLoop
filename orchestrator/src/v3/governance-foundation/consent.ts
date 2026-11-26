/**
 * V5.1 M09A — Adapter + MCP consent (fail-closed; boolean flags only, no secrets).
 */

import { harnessConsentGranted } from "../security/harness-consent.js";

const MCP_ENV_KEY = "EVOLVELOOP_MCP_CONSENT";

/** True when env grants MCP server invoke. Default false. */
export function mcpConsentGranted(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env[MCP_ENV_KEY] === "true") return true;
  if (env[MCP_ENV_KEY] === "false") return false;
  return false;
}

/** Adapter (harness) consent — reuses harness consent contract. */
export function adapterConsentGranted(env: NodeJS.ProcessEnv = process.env): boolean {
  return harnessConsentGranted(env);
}

export interface ConsentCheckInput {
  subject_kind: "adapter" | "mcp" | string;
  /** Explicit evidence from the caller (takes precedence when boolean). */
  explicit?: { adapter?: boolean; mcp?: boolean };
  env?: NodeJS.ProcessEnv;
  dry_run?: boolean;
}

export interface ConsentCheckResult {
  granted: boolean;
  reason: string;
}

/**
 * Consent gate for adapter/MCP subjects.
 * Dry-run may skip (prepare path); real invoke fails closed without consent.
 */
export function checkSubjectConsent(input: ConsentCheckInput): ConsentCheckResult {
  if (input.dry_run === true) {
    return { granted: true, reason: "dry_run_skips_consent" };
  }

  if (input.subject_kind === "adapter") {
    if (input.explicit?.adapter === true) {
      return { granted: true, reason: "explicit_adapter_consent" };
    }
    if (input.explicit?.adapter === false) {
      return { granted: false, reason: "explicit_adapter_consent_denied" };
    }
    if (adapterConsentGranted(input.env)) {
      return { granted: true, reason: "harness_consent_env_or_config" };
    }
    return { granted: false, reason: "adapter_consent_required" };
  }

  if (input.subject_kind === "mcp") {
    if (input.explicit?.mcp === true) {
      return { granted: true, reason: "explicit_mcp_consent" };
    }
    if (input.explicit?.mcp === false) {
      return { granted: false, reason: "explicit_mcp_consent_denied" };
    }
    if (mcpConsentGranted(input.env)) {
      return { granted: true, reason: "mcp_consent_env" };
    }
    return { granted: false, reason: "mcp_consent_required" };
  }

  return { granted: true, reason: "subject_not_consent_gated" };
}
