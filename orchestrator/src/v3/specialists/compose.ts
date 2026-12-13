import type { RunbookPreset, SpecialistL0 } from "./catalog.js";

export interface TeamMember {
  role: "implementation" | "review" | "research";
  profile_id: string;
  profile_name: string;
  reason: string;
  score: number;
}

export interface TeamPlan {
  members: TeamMember[];
  preset_slug?: string;
  rejected: Array<{ profile_id: string; reason: string }>;
  justification: string;
  estimated_profile_tokens: number;
  full_catalog_tokens_avoided: number;
}

/** Callers cannot raise this. A preset's always-on group stops at three. */
export const ALWAYS_ON_CAP = 3;

const STOP = new Set([
  "the", "and", "for", "with", "para", "com", "uma", "que", "dos", "das", "from", "this", "that",
  "implement", "create", "add", "build", "fix",
]);

/** Role nouns and instruction words. They match too many profiles to rank a specialist. */
const GENERIC = new Set([
  "developer", "developers", "engineer", "engineers", "engineering",
  "editor", "tool", "tools", "test", "tests", "testing",
  "edit", "only", "must", "returns", "return", "plus", "passes", "pass",
  "code", "file", "files", "using", "should", "make", "change",
  "npm", "node", "function", "module", "project",
]);

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 3 && !STOP.has(token) && !GENERIC.has(token));
}

export function scoreProfile(profile: SpecialistL0, objective: string): number {
  const wanted = tokens(objective);
  const hayName = profile.name.toLowerCase();
  const hayDesc = profile.description.toLowerCase();
  let score = 0;
  for (const token of wanted) {
    if (hayName.includes(token)) score += 3;
    if (profile.id.includes(token)) score += 3;
    if (profile.division.includes(token)) score += 2;
    if (hayDesc.includes(token)) score += 1;
    if (profile.tags.some((tag) => tag.includes(token))) score += 1;
  }
  return score;
}

export function composeTeam(input: {
  objective: string;
  catalog: SpecialistL0[];
  preset?: RunbookPreset;
  max_members?: number;
}): TeamPlan {
  const active = input.catalog.filter((row) => row.status === "active");
  const fullTokens = active.reduce((sum, row) => sum + Math.ceil(row.description.length / 4) + 40, 0);
  const requested = input.max_members ?? ALWAYS_ON_CAP;
  const maxMembers = Math.min(
    ALWAYS_ON_CAP,
    Math.max(1, Number.isFinite(requested) ? Math.trunc(requested) : 1),
  );
  const rejected: TeamPlan["rejected"] = [];

  if (input.preset) {
    const always = input.preset.groups.filter((group) => group.activation === "always");
    const later = input.preset.groups.filter((group) => group.activation !== "always");
    for (const group of later) {
      for (const id of group.agents) {
        rejected.push({ profile_id: id, reason: `preset group '${group.group}' activation '${group.activation}' not started` });
      }
    }
    const members: TeamMember[] = [];
    for (const id of always.flatMap((group) => group.agents)) {
      const profile = active.find((row) => row.id === id);
      if (!profile) {
        rejected.push({ profile_id: id, reason: "slug missing from catalog" });
        continue;
      }
      if (members.length >= maxMembers) {
        rejected.push({ profile_id: id, reason: "over_agentization_cap" });
        continue;
      }
      members.push({
        role: profile.division === "testing" ? "review" : "implementation",
        profile_id: profile.id,
        profile_name: profile.name,
        reason: `preset ${input.preset.slug} always-on group`,
        score: scoreProfile(profile, input.objective),
      });
    }
    const estimated = members.reduce((sum, member) => {
      const profile = active.find((row) => row.id === member.profile_id);
      return sum + Math.ceil((profile?.description.length ?? 0) / 4) + 40;
    }, 0);
    return {
      members,
      preset_slug: input.preset.slug,
      rejected,
      justification: members.length
        ? `Preset ${input.preset.slug} contributes only the always-on group, capped at ${maxMembers}.`
        : `Preset ${input.preset.slug} has no resolvable always-on profile.`,
      estimated_profile_tokens: estimated,
      full_catalog_tokens_avoided: Math.max(0, fullTokens - estimated),
    };
  }

  const ranked = active
    .map((profile) => ({ profile, score: scoreProfile(profile, input.objective) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score);
  if (ranked.length === 0 || ranked[0]!.score < 3) {
    return {
      members: [],
      rejected: ranked.slice(0, 5).map((row) => ({
        profile_id: row.profile.id,
        reason: "below_relevance_threshold",
      })),
      justification: "No specialist cleared the relevance threshold. A generalist worker is enough.",
      estimated_profile_tokens: 0,
      full_catalog_tokens_avoided: fullTokens,
    };
  }
  const picked = ranked.slice(0, input.objective.split(/\s+/).length < 8 ? 1 : maxMembers);
  for (const row of ranked.slice(picked.length)) {
    rejected.push({ profile_id: row.profile.id, reason: "lower_score_not_needed" });
  }
  const members: TeamMember[] = picked.map((row, index) => ({
    role: index === 0 ? "implementation" : row.profile.division === "testing" ? "review" : "research",
    profile_id: row.profile.id,
    profile_name: row.profile.name,
    reason: `score ${row.score} on objective tokens`,
    score: row.score,
  }));
  const estimated = picked.reduce(
    (sum, row) => sum + Math.ceil(row.profile.description.length / 4) + 40,
    0,
  );
  return {
    members,
    rejected,
    justification:
      members.length === 1
        ? "One profile covers the objective. Extra specialists were not activated."
        : `${members.length} profiles cover distinct tokens. The rest of the catalog stays unloaded.`,
    estimated_profile_tokens: estimated,
    full_catalog_tokens_avoided: Math.max(0, fullTokens - estimated),
  };
}
