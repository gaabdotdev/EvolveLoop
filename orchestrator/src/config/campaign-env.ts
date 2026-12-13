/**
 * Env for this worktree's campaign tests. Callers apply it themselves.
 * This module does not write the user profile or the host environment.
 */

import { join } from "node:path";

export function campaignIsolationEnv(repoRoot: string): Record<string, string> {
  return {
    AGENTS_ROOT: repoRoot,
    EVOLVELOOP_PROFILE_PATH: join(repoRoot, "profiles", "default.yaml"),
    EVOLVELOOP_AGENT_HANDLES: "false",
  };
}
