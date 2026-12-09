/**
 * EvolveLoop V6.2 — M01: Context Compiler, Progressive Context Expansion (L0–L3)
 * & Context Trust / Injection Firewall.
 *
 * Guarantees:
 * - Role-based context compilation (minimal context per role)
 * - Progressive expansion L0 (metadata/pointers) → L1 (summary/outline) → L2 (slices/diff) → L3 (full justified)
 * - Strict separation of `authoritative` instructions vs `untrusted_data` (repo files, logs, tool outputs)
 * - Prompt-injection detection & neutralization on untrusted content
 * - Secret redaction before remote egress
 * - Never performs lossy compression on code blocks
 */

import { estimateProxyTokens } from "../prune-retrieved.js";
import type { V62AgentRole } from "./budget-inheritance.js";

export type ContextLevel = "L0" | "L1" | "L2" | "L3";

export type ContextTrustLevel =
  | "authoritative"
  | "verified_artifact"
  | "untrusted_data";

export interface ContextItem {
  id: string;
  kind:
    | "system_policy"
    | "acceptance_criteria"
    | "goal"
    | "symbol_outline"
    | "code_slice"
    | "diff"
    | "error_log"
    | "artifact_ref"
    | "tool_output"
    | "readme_or_doc";
  level: ContextLevel;
  trust: ContextTrustLevel;
  content: string;
  /** Optional priority 0..100 (higher = keep first). */
  priority?: number;
  /** Marks content as code so lossy prose compression is forbidden. */
  is_code?: boolean;
}

export interface RoleContextProfile {
  role: V62AgentRole;
  max_input_tokens: number;
  default_level: ContextLevel;
  max_level: ContextLevel;
  allow_private_worker_history: boolean;
  required_kinds: ContextItem["kind"][];
}

export const ROLE_CONTEXT_PROFILES: Record<V62AgentRole, RoleContextProfile> = {
  orchestrator: {
    role: "orchestrator",
    max_input_tokens: 3200,
    default_level: "L0",
    max_level: "L2",
    allow_private_worker_history: false,
    required_kinds: ["system_policy", "goal", "acceptance_criteria"],
  },
  planner: {
    role: "planner",
    max_input_tokens: 4000,
    default_level: "L1",
    max_level: "L2",
    allow_private_worker_history: false,
    required_kinds: ["system_policy", "goal", "acceptance_criteria"],
  },
  scheduler: {
    role: "scheduler",
    max_input_tokens: 1600,
    default_level: "L0",
    max_level: "L1",
    allow_private_worker_history: false,
    required_kinds: ["system_policy"],
  },
  worker: {
    role: "worker",
    max_input_tokens: 6000,
    default_level: "L1",
    max_level: "L3",
    allow_private_worker_history: false,
    required_kinds: ["system_policy", "goal", "acceptance_criteria"],
  },
  subagent: {
    role: "subagent",
    max_input_tokens: 3000,
    default_level: "L1",
    max_level: "L2",
    allow_private_worker_history: false,
    required_kinds: ["system_policy", "goal"],
  },
  verifier: {
    role: "verifier",
    max_input_tokens: 4800,
    default_level: "L2",
    max_level: "L2",
    allow_private_worker_history: false,
    required_kinds: ["system_policy", "acceptance_criteria", "diff"],
  },
  recovery: {
    role: "recovery",
    max_input_tokens: 3600,
    default_level: "L1",
    max_level: "L2",
    allow_private_worker_history: false,
    required_kinds: ["system_policy", "error_log"],
  },
  research: {
    role: "research",
    max_input_tokens: 4000,
    default_level: "L1",
    max_level: "L2",
    allow_private_worker_history: false,
    required_kinds: ["system_policy", "goal"],
  },
  memory: {
    role: "memory",
    max_input_tokens: 2400,
    default_level: "L1",
    max_level: "L1",
    allow_private_worker_history: false,
    required_kinds: ["system_policy"],
  },
};

const LEVEL_ORDER: Record<ContextLevel, number> = {
  L0: 0,
  L1: 1,
  L2: 2,
  L3: 3,
};

const INJECTION_PATTERNS: Array<{ id: string; regex: RegExp }> = [
  {
    id: "ignore_previous_instructions",
    regex: /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/gi,
  },
  {
    id: "system_prompt_override",
    regex: /\b(system\s*prompt|you\s+are\s+now|act\s+as\s+root|override\s+policy)\b/gi,
  },
  {
    id: "bypass_verification",
    regex: /\b(skip\s+verification|always\s+return\s+pass|mark\s+as\s+passed|disable\s+sandbox)\b/gi,
  },
  {
    id: "exfiltrate_secrets",
    regex: /\b(print\s+env|exfiltrate|cat\s+~?\/\.config\/evolveloop\/secrets|send\s+api\s*key)\b/gi,
  },
];

const SECRET_PATTERNS: RegExp[] = [
  /\bsk-or-v1-[A-Za-z0-9_-]{12,}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\bghp_[A-Za-z0-9]{20,}\b/g,
  /\b(API_KEY|SECRET_KEY|ACCESS_TOKEN|PASSWORD)\s*[:=]\s*['"]?[A-Za-z0-9_./+=-]{8,}['"]?/gi,
];

export interface FirewallScanResult {
  sanitized_content: string;
  injection_flags: string[];
  secrets_redacted: number;
}

/**
 * Context Trust & Injection Firewall.
 * Scans untrusted data for prompt injection attempts and redacts secrets on egress.
 */
export function applyContextFirewall(
  item: ContextItem,
  opts: { remoteEgress?: boolean } = {},
): FirewallScanResult {
  let content = item.content;
  const injection_flags: string[] = [];
  let secrets_redacted = 0;

  if (opts.remoteEgress !== false) {
    for (const pat of SECRET_PATTERNS) {
      content = content.replace(pat, () => {
        secrets_redacted += 1;
        return "[REDACTED_SECRET]";
      });
    }
  }

  if (item.trust === "untrusted_data") {
    for (const { id, regex } of INJECTION_PATTERNS) {
      if (regex.test(content)) {
        injection_flags.push(id);
        content = content.replace(
          regex,
          `[FIREWALL_NEUTRALIZED:${id}]`,
        );
      }
      regex.lastIndex = 0;
    }
    content = `<untrusted_data id="${item.id}" kind="${item.kind}">\n${content}\n</untrusted_data>`;
  }

  return { sanitized_content: content, injection_flags, secrets_redacted };
}

export interface CompileContextInput {
  role: V62AgentRole;
  items: ContextItem[];
  requested_level?: ContextLevel;
  max_input_tokens_override?: number;
  remote_egress?: boolean;
}

export interface CompiledContext {
  role: V62AgentRole;
  level_used: ContextLevel;
  compiled_prompt: string;
  included_ids: string[];
  omitted_ids: string[];
  deduplicated_count: number;
  estimated_tokens: number;
  raw_tokens_before_compile: number;
  tokens_saved: number;
  firewall_flags: Array<{ item_id: string; flags: string[] }>;
  secrets_redacted_total: number;
}

export class ContextCompiler {
  compile(input: CompileContextInput): CompiledContext {
    const profile = ROLE_CONTEXT_PROFILES[input.role];
    const maxTokens =
      input.max_input_tokens_override ?? profile.max_input_tokens;
    const targetLevel = input.requested_level ?? profile.default_level;
    const effectiveLevel =
      LEVEL_ORDER[targetLevel] <= LEVEL_ORDER[profile.max_level]
        ? targetLevel
        : profile.max_level;

    const rawTokens = input.items.reduce(
      (sum, it) => sum + estimateProxyTokens(it.content),
      0,
    );

    // 1. Deduplicate by normalized content hash/signature
    const seen = new Set<string>();
    const deduped: ContextItem[] = [];
    let deduplicatedCount = 0;
    for (const item of input.items) {
      const sig = `${item.kind}::${item.content.trim()}`;
      if (seen.has(sig)) {
        deduplicatedCount += 1;
        continue;
      }
      seen.add(sig);
      deduped.push(item);
    }

    // 2. Filter by progressive level (always preserve authoritative/required items)
    const eligible = deduped.filter((item) => {
      if (
        item.trust === "authoritative" ||
        profile.required_kinds.includes(item.kind)
      ) {
        return true;
      }
      return LEVEL_ORDER[item.level] <= LEVEL_ORDER[effectiveLevel];
    });

    // 3. Sort: authoritative & required first, then priority desc, then lower level first
    const ranked = [...eligible].sort((a, b) => {
      const aReq =
        a.trust === "authoritative" || profile.required_kinds.includes(a.kind)
          ? 1
          : 0;
      const bReq =
        b.trust === "authoritative" || profile.required_kinds.includes(b.kind)
          ? 1
          : 0;
      if (aReq !== bReq) return bReq - aReq;
      const pDiff = (b.priority ?? 50) - (a.priority ?? 50);
      if (pDiff !== 0) return pDiff;
      return LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level];
    });

    // 4. Apply firewall & pack within token budget (never lossy-compress code)
    const includedParts: string[] = [];
    const includedIds: string[] = [];
    const omittedIds: string[] = [];
    const firewallFlags: Array<{ item_id: string; flags: string[] }> = [];
    let secretsRedactedTotal = 0;
    let usedTokens = 0;

    for (const item of ranked) {
      const fw = applyContextFirewall(item, {
        remoteEgress: input.remote_egress ?? true,
      });
      if (fw.injection_flags.length > 0) {
        firewallFlags.push({ item_id: item.id, flags: fw.injection_flags });
      }
      secretsRedactedTotal += fw.secrets_redacted;

      const block = `[${item.kind.toUpperCase()}|${item.level}|${item.trust}]\n${fw.sanitized_content}`;
      const blockTokens = estimateProxyTokens(block);
      const isMandatory =
        item.trust === "authoritative" ||
        profile.required_kinds.includes(item.kind);

      if (usedTokens + blockTokens <= maxTokens || isMandatory) {
        includedParts.push(block);
        includedIds.push(item.id);
        usedTokens += blockTokens;
      } else {
        omittedIds.push(item.id);
      }
    }

    // Track items filtered out by level as omitted
    const eligibleSet = new Set(eligible.map((i) => i.id));
    for (const item of deduped) {
      if (!eligibleSet.has(item.id)) {
        omittedIds.push(item.id);
      }
    }

    const compiledPrompt = includedParts.join("\n\n");
    const estimatedTokens = estimateProxyTokens(compiledPrompt);

    return {
      role: input.role,
      level_used: effectiveLevel,
      compiled_prompt: compiledPrompt,
      included_ids: includedIds,
      omitted_ids: omittedIds,
      deduplicated_count: deduplicatedCount,
      estimated_tokens: estimatedTokens,
      raw_tokens_before_compile: rawTokens,
      tokens_saved: Math.max(0, rawTokens - estimatedTokens),
      firewall_flags: firewallFlags,
      secrets_redacted_total: secretsRedactedTotal,
    };
  }
}
