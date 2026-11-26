/**
 * V5.1 M09A — Critical policy bundle helpers (fail-closed).
 */

import type { PolicyBundle } from "./types.js";

/** Actions that always require approval under the default critical policy. */
export const DEFAULT_APPROVAL_REQUIRED_ACTIONS: readonly string[] = [
  "filesystem.delete",
  "deploy.publish",
  "secrets.read",
  "secrets.inject",
  "sandbox.disable",
  "workspace.outside",
  "git.mutate",
  "package.install",
  "network.egress",
  "mcp.invoke",
  "process.spawn",
  "shell.execute",
] as const;

/**
 * Build a restrictive default PolicyBundle for a workspace.
 * Callers may narrow further; widening require_consent / deny defaults is rejected by validate.
 */
export function createDefaultPolicyBundle(workspaceRoot: string): PolicyBundle {
  return {
    kind: "PolicyBundle",
    version: 1,
    workspace_root: workspaceRoot,
    filesystem: {
      deny_outside_workspace: true,
      default_write: "deny",
    },
    shell: { default: "deny" },
    network: { default: "deny" },
    secrets: { default: "deny" },
    adapters: { require_consent: true },
    mcp: { require_consent: true },
    approval_required_actions: [...DEFAULT_APPROVAL_REQUIRED_ACTIONS],
  };
}

export type PolicyValidation =
  | { ok: true; policy: PolicyBundle }
  | { ok: false; reason: string };

/**
 * Validate critical policy presence. Missing or incomplete ⇒ fail-closed.
 */
export function validateCriticalPolicy(
  policy: PolicyBundle | undefined | null,
): PolicyValidation {
  if (!policy) {
    return { ok: false, reason: "critical_policy_absent" };
  }
  if (policy.kind !== "PolicyBundle" || policy.version !== 1) {
    return { ok: false, reason: "critical_policy_invalid_kind_or_version" };
  }
  if (!policy.workspace_root || typeof policy.workspace_root !== "string") {
    return { ok: false, reason: "critical_policy_missing_workspace_root" };
  }
  if (policy.filesystem?.deny_outside_workspace !== true) {
    return { ok: false, reason: "critical_policy_filesystem_must_deny_outside" };
  }
  if (policy.secrets?.default !== "deny") {
    return { ok: false, reason: "critical_policy_secrets_must_deny_default" };
  }
  if (policy.adapters?.require_consent !== true) {
    return { ok: false, reason: "critical_policy_adapters_must_require_consent" };
  }
  if (policy.mcp?.require_consent !== true) {
    return { ok: false, reason: "critical_policy_mcp_must_require_consent" };
  }
  if (!Array.isArray(policy.approval_required_actions)) {
    return { ok: false, reason: "critical_policy_missing_approval_required_actions" };
  }
  if (!policy.shell?.default || !policy.network?.default) {
    return { ok: false, reason: "critical_policy_missing_shell_or_network_default" };
  }
  return { ok: true, policy };
}

/** Read-only inspect actions that may proceed without a full policy (still logged). */
export const BASELINE_READ_ACTIONS: ReadonlySet<string> = new Set([
  "filesystem.read",
  "git.read",
  "git.status",
  "git.diff",
  "git.log",
  "git.inspect",
  "repository.inspect",
  "project.inspect",
]);
