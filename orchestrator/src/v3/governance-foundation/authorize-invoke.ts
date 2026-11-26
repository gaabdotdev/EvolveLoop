/**
 * V5.1 M09A — Canonical authorizeInvoke gate for tool/agent/adapter/MCP execution.
 *
 * Rules:
 * - Requester declares needs; Authority decides.
 * - Skills/Agents/Models/Tools/Adapters cannot self-grant.
 * - Fail-closed when critical policy is absent.
 * - Adapter/MCP require consent on real invoke.
 * - Dangerous actions require approval.
 * - Every decision is recorded allow/deny.
 */

import { capabilityGate } from "../security/capability-gate.js";
import type { CapabilityAction } from "../security/types.js";
import { agentWorkspaceProfile } from "../security/profiles.js";
import { checkSubjectConsent } from "./consent.js";
import {
  allocateDecisionId,
  getDefaultDecisionLog,
  type InvokeDecisionLog,
} from "./decision-log.js";
import {
  BASELINE_READ_ACTIONS,
  validateCriticalPolicy,
} from "./policy.js";
import {
  NON_GRANTING_SOURCES,
  type InvokeAuthorityDecision,
  type InvokeAuthorityRequest,
} from "./types.js";

const KNOWN_CAPABILITY_ACTIONS: ReadonlySet<string> = new Set([
  "filesystem.read",
  "filesystem.write",
  "filesystem.delete",
  "shell.execute",
  "process.spawn",
  "network.egress",
  "package.install",
  "mcp.invoke",
  "secrets.read",
  "secrets.inject",
  "git.read",
  "git.mutate",
  "deploy.publish",
  "workspace.outside",
  "sandbox.disable",
]);

/** High-risk actions that always need approval (consent alone is insufficient). */
const HARD_APPROVAL_ACTIONS: ReadonlySet<string> = new Set([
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
]);

function isCapabilityAction(action: string): action is CapabilityAction {
  return KNOWN_CAPABILITY_ACTIONS.has(action);
}

export interface AuthorizeInvokeOptions {
  /** Override process-wide decision log (tests). */
  decision_log?: InvokeDecisionLog;
  env?: NodeJS.ProcessEnv;
}

function finish(
  partial: Omit<InvokeAuthorityDecision, "kind" | "decision_id" | "checked_at"> & {
    decision_id?: string;
  },
  log: InvokeDecisionLog,
): InvokeAuthorityDecision {
  const decision: InvokeAuthorityDecision = {
    kind: "InvokeAuthorityDecision",
    decision_id: partial.decision_id ?? allocateDecisionId(),
    verdict: partial.verdict,
    reason: partial.reason,
    action: partial.action,
    checked_at: new Date().toISOString(),
    identity: partial.identity,
    work: partial.work,
    subject: partial.subject,
    grant_source: partial.grant_source,
    underlying: partial.underlying,
    policy_absent: partial.policy_absent,
  };
  log.record(decision);
  return decision;
}

function missingContext(req: InvokeAuthorityRequest): string | null {
  if (!req.identity?.principal_id?.trim()) {
    return "identity_principal_required";
  }
  if (!req.identity?.principal_kind) {
    return "identity_kind_required";
  }
  if (!req.work?.work_id?.trim()) {
    return "work_id_required";
  }
  if (!req.work?.task_id?.trim()) {
    return "task_id_required";
  }
  if (!req.subject?.kind || !req.subject?.id?.trim()) {
    return "subject_required";
  }
  if (!req.action || typeof req.action !== "string") {
    return "action_required";
  }
  if (!req.grant_source) {
    return "grant_source_required";
  }
  return null;
}

function approvalCovers(
  req: InvokeAuthorityRequest,
): { ok: boolean; reason: string } {
  if (req.approved === true) {
    return { ok: true, reason: "approved_flag" };
  }
  if (!req.approval_id || !req.approval_store) {
    return { ok: false, reason: "approval_required" };
  }
  const rec = req.approval_store.get(req.approval_id);
  if (!rec) {
    return { ok: false, reason: "approval_not_found" };
  }
  if (rec.state !== "APPROVED") {
    return { ok: false, reason: `approval_state_${rec.state}` };
  }
  if (Date.parse(rec.expires_at) <= Date.now()) {
    return { ok: false, reason: "approval_expired" };
  }
  if (rec.work_id !== req.work.work_id) {
    return { ok: false, reason: "approval_work_mismatch" };
  }
  if (String(rec.operation) !== String(req.action)) {
    return { ok: false, reason: "approval_operation_mismatch" };
  }
  if (req.resource && rec.resource !== req.resource) {
    return { ok: false, reason: "approval_resource_mismatch" };
  }
  if (rec.uses_remaining <= 0) {
    return { ok: false, reason: "approval_uses_exhausted" };
  }
  return { ok: true, reason: `approval:${rec.approval_id}` };
}

/**
 * Canonical invoke authority. Call this before any new tool/agent/adapter/MCP execution.
 */
export function authorizeInvoke(
  req: InvokeAuthorityRequest,
  opts?: AuthorizeInvokeOptions,
): InvokeAuthorityDecision {
  const log = opts?.decision_log ?? getDefaultDecisionLog();
  const base = {
    action: String(req.action ?? ""),
    identity: req.identity ?? { principal_id: "", principal_kind: "system" as const },
    work: req.work ?? { work_id: "", task_id: "" },
    subject: req.subject ?? { kind: "tool" as const, id: "" },
    grant_source: req.grant_source ?? ("tool" as const),
  };

  const ctxErr = missingContext(req);
  if (ctxErr) {
    return finish({ ...base, verdict: "deny", reason: ctxErr }, log);
  }

  // Skills/Agents/Models/Tools/Adapters cannot grant permissions by themselves.
  if (NON_GRANTING_SOURCES.has(req.grant_source)) {
    return finish(
      {
        ...base,
        verdict: "deny",
        reason: `subject_cannot_self_grant:${req.grant_source}`,
      },
      log,
    );
  }

  const policyCheck = validateCriticalPolicy(req.policy);
  const isBaselineRead = BASELINE_READ_ACTIONS.has(String(req.action));

  if (!policyCheck.ok) {
    if (!isBaselineRead) {
      return finish(
        {
          ...base,
          verdict: "deny",
          reason: policyCheck.reason,
          policy_absent: true,
        },
        log,
      );
    }
  }

  const policy = policyCheck.ok ? policyCheck.policy : undefined;

  // Adapter / MCP consent (real invoke).
  if (req.subject.kind === "adapter" || req.subject.kind === "mcp") {
    const consent = checkSubjectConsent({
      subject_kind: req.subject.kind,
      explicit: req.consent,
      env: opts?.env,
      dry_run: req.dry_run,
    });
    if (!consent.granted) {
      return finish(
        {
          ...base,
          verdict: "deny",
          reason: consent.reason,
        },
        log,
      );
    }
  }

  // Hard approval gate for destructive/sensitive actions.
  if (HARD_APPROVAL_ACTIONS.has(String(req.action))) {
    const appr = approvalCovers(req);
    if (!appr.ok) {
      return finish(
        {
          ...base,
          verdict: "deny",
          reason: `approval_gate:${appr.reason}`,
        },
        log,
      );
    }
  }

  // Filesystem write default deny unless authority.allowWrite or approval.
  if (policy && req.action === "filesystem.write" && policy.filesystem.default_write === "deny") {
    if (req.authority?.allowWrite !== true && !approvalCovers(req).ok) {
      return finish(
        {
          ...base,
          verdict: "deny",
          reason: "filesystem_write_denied_default",
        },
        log,
      );
    }
  }

  // Shell/process default deny: consented adapter spawn is exempt; else need approval or allowShell.
  if (
    policy &&
    (req.action === "shell.execute" || req.action === "process.spawn") &&
    policy.shell.default === "deny"
  ) {
    const consentedAdapterSpawn =
      req.subject.kind === "adapter" &&
      (req.grant_source === "operator" || req.grant_source === "authority") &&
      req.action === "process.spawn";

    if (!consentedAdapterSpawn) {
      const appr = approvalCovers(req);
      if (!appr.ok && req.authority?.allowShell !== true) {
        return finish(
          {
            ...base,
            verdict: "deny",
            reason: `shell_denied_default:${appr.reason}`,
          },
          log,
        );
      }
    }
  }

  // Capability gate for known FS/shell/network/secrets actions.
  if (isCapabilityAction(String(req.action))) {
    const workspace =
      req.workspace_root ??
      policy?.workspace_root ??
      req.authority?.workspaceRoot ??
      "/tmp";
    const profile = req.profile ?? agentWorkspaceProfile(workspace);
    const approvedForGate = req.approved === true || approvalCovers(req).ok;
    const gate = capabilityGate({
      action: req.action as CapabilityAction,
      workspace_root: workspace,
      profile,
      authority: req.authority,
      resource: req.resource,
      targetPath: req.target_path,
      approved: approvedForGate,
      principal: req.principal ?? req.identity.principal_id,
      delegation_registry: req.delegation_registry,
    });

    if (gate.verdict === "BLOCKED") {
      return finish(
        {
          ...base,
          verdict: "deny",
          reason: gate.reason,
          underlying: gate.underlying,
        },
        log,
      );
    }

    return finish(
      {
        ...base,
        verdict: "allow",
        reason: gate.reason,
        underlying: gate.underlying,
      },
      log,
    );
  }

  // Unknown action → fail-closed.
  return finish(
    {
      ...base,
      verdict: "deny",
      reason: `unknown_action_fail_closed:${req.action}`,
    },
    log,
  );
}

/**
 * Assert allow or throw — for callers that prefer exceptions.
 */
export class InvokeAuthorityError extends Error {
  constructor(
    readonly code: "DENIED",
    message: string,
    readonly decision: InvokeAuthorityDecision,
  ) {
    super(message);
    this.name = "InvokeAuthorityError";
  }
}

export function assertInvokeAllowed(
  req: InvokeAuthorityRequest,
  opts?: AuthorizeInvokeOptions,
): InvokeAuthorityDecision {
  const d = authorizeInvoke(req, opts);
  if (d.verdict === "deny") {
    throw new InvokeAuthorityError("DENIED", d.reason, d);
  }
  return d;
}
