/**
 * V5.1 M09A — Governance foundation types.
 * Skills/Agents/Models/Tools/Adapters declare needs; Authority decides.
 */

import type { AuthorityContext } from "../../authority/capability-authority.js";
import type { ApprovalStore } from "../approvals/store.js";
export type {
  CapabilityAction,
  SandboxProfile,
} from "../security/types.js";
import type {
  CapabilityAction,
  SandboxProfile,
} from "../security/types.js";
import type { DelegationRegistry } from "../security/delegation.js";

/** Who may claim to be the source of a permission grant. */
export type GrantSource =
  | "operator"
  | "authority"
  | "approval"
  | "skill"
  | "agent"
  | "model"
  | "tool"
  | "adapter";

/** Subjects that never grant permissions by themselves. */
export const NON_GRANTING_SOURCES: ReadonlySet<GrantSource> = new Set([
  "skill",
  "agent",
  "model",
  "tool",
  "adapter",
]);

export type InvokeSubjectKind =
  | "tool"
  | "agent"
  | "adapter"
  | "mcp"
  | "model"
  | "skill"
  | "shell"
  | "filesystem"
  | "network"
  | "secrets";

export interface InvokeIdentity {
  /** Stable requester id (operator, agent_id, system). */
  principal_id: string;
  principal_kind: "operator" | "agent" | "system";
}

export interface InvokeWorkContext {
  work_id: string;
  task_id: string;
  /** Optional but recommended for Attempt-scoped audits. */
  attempt_id?: string;
}

/**
 * Critical policy bundle — absence of required fields ⇒ fail-closed.
 * Defaults are restrictive; never infer allow from missing keys.
 */
export interface PolicyBundle {
  kind: "PolicyBundle";
  version: 1;
  workspace_root: string;
  filesystem: {
    deny_outside_workspace: true;
    default_write: "deny" | "allow";
  };
  shell: {
    default: "deny" | "allow";
  };
  network: {
    default: "deny" | "allowlist" | "allow";
  };
  secrets: {
    default: "deny";
  };
  adapters: {
    require_consent: true;
  };
  mcp: {
    require_consent: true;
  };
  /** Actions that require an explicit approval record or approved flag. */
  approval_required_actions: readonly string[];
}

export interface InvokeSubject {
  kind: InvokeSubjectKind;
  id: string;
}

export interface InvokeAuthorityRequest {
  identity: InvokeIdentity;
  work: InvokeWorkContext;
  action: CapabilityAction | string;
  subject: InvokeSubject;
  resource?: string;
  target_path?: string;
  /**
   * Who claims to authorize this invoke.
   * skill|agent|model|tool|adapter → always deny (cannot self-grant).
   */
  grant_source: GrantSource;
  /** Critical policy — missing/invalid ⇒ deny for non-read baseline. */
  policy?: PolicyBundle;
  /** Explicit consent evidence for adapter/MCP subjects. */
  consent?: {
    adapter?: boolean;
    mcp?: boolean;
  };
  /** Caller already obtained human approval (or approval_id covers op). */
  approved?: boolean;
  approval_id?: string;
  approval_store?: ApprovalStore;
  authority?: AuthorityContext;
  profile?: SandboxProfile;
  workspace_root?: string;
  principal?: string;
  delegation_registry?: DelegationRegistry;
  /** When true, dry-run / prepare paths may skip adapter consent. */
  dry_run?: boolean;
}

export type InvokeVerdict = "allow" | "deny";

export interface InvokeAuthorityDecision {
  kind: "InvokeAuthorityDecision";
  decision_id: string;
  verdict: InvokeVerdict;
  reason: string;
  action: string;
  checked_at: string;
  identity: InvokeIdentity;
  work: InvokeWorkContext;
  subject: InvokeSubject;
  grant_source: GrantSource;
  /** Underlying capability-gate decision when consulted. */
  underlying?: string;
  /** True when critical policy was missing/invalid. */
  policy_absent?: boolean;
}

export interface DecisionLogEntry extends InvokeAuthorityDecision {
  logged_at: string;
}
