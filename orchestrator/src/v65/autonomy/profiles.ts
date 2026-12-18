/**
 * Autonomy profiles — policy ceilings over CapabilityAuthority.
 * Profiles never grant permissions the operator/system did not configure.
 */

import {
  effectiveAuthority,
  type AuthorityContext,
} from "../../authority/capability-authority.js";
import type { AutonomyProfile } from "../types.js";

export interface AutonomyPolicy {
  profile: AutonomyProfile;
  /** Require human confirm before CHAT→BUILD handoff. */
  require_handoff_confirm: boolean;
  /** Require confirm before mutable build operations. */
  require_mutation_confirm: boolean;
  /** Allow model-initiated mode transition without extra confirm. */
  allow_model_handoff: boolean;
  /** Max automatic repair attempts before BLOCKED escalation. */
  max_auto_repairs: number;
  /** Allow adaptive provider/strategy choice within registry. */
  allow_adaptive_routing: boolean;
  /** Authority ceiling applied to Chat (read-only by default). */
  chat_authority: AuthorityContext;
  /** Authority ceiling applied to Build (still bounded by operator grants). */
  build_authority: AuthorityContext;
}

const BASE_CHAT: AuthorityContext = {
  allowWrite: false,
  allowShell: false,
  allowNetwork: false,
  allowHostInspect: true,
  confirmed: false,
};

const BASE_BUILD: AuthorityContext = {
  allowWrite: true,
  allowShell: true,
  allowNetwork: false,
  allowHostInspect: true,
  confirmed: true,
};

export function resolveAutonomyPolicy(
  profile: AutonomyProfile,
  operatorCeiling?: AuthorityContext,
): AutonomyPolicy {
  const chat = effectiveAuthority(operatorCeiling ?? BASE_CHAT, BASE_CHAT);
  // Build may use operator ceiling but never exceeds what operator granted.
  const buildCeiling = operatorCeiling
    ? effectiveAuthority(operatorCeiling, BASE_BUILD)
    : BASE_BUILD;

  switch (profile) {
    case "SUPERVISED":
      return {
        profile,
        require_handoff_confirm: true,
        require_mutation_confirm: true,
        allow_model_handoff: false,
        max_auto_repairs: 1,
        allow_adaptive_routing: false,
        chat_authority: { ...chat, confirmed: false },
        build_authority: { ...buildCeiling, confirmed: false },
      };
    case "UNRESTRICTED":
      return {
        profile,
        require_handoff_confirm: false,
        require_mutation_confirm: false,
        allow_model_handoff: true,
        max_auto_repairs: 5,
        allow_adaptive_routing: true,
        chat_authority: chat,
        build_authority: { ...buildCeiling, confirmed: true },
      };
    case "AUTONOMOUS":
    default:
      return {
        profile: "AUTONOMOUS",
        require_handoff_confirm: false,
        require_mutation_confirm: false,
        allow_model_handoff: true,
        max_auto_repairs: 2,
        allow_adaptive_routing: true,
        chat_authority: chat,
        build_authority: { ...buildCeiling, confirmed: true },
      };
  }
}

/**
 * Model cannot escalate its own profile. Only operator/system may change it.
 */
export function assertProfileChangeAllowed(actor: "user" | "model" | "system"): void {
  if (actor === "model") {
    throw new Error(
      "AUTONOMY_ESCALATION_DENIED: o modelo não pode alterar o perfil de autonomia",
    );
  }
}

export function canModelRequestHandoff(policy: AutonomyPolicy): boolean {
  return policy.allow_model_handoff;
}

export function chatMayMutate(policy: AutonomyPolicy): boolean {
  return policy.chat_authority.allowWrite === true;
}
