/**
 * V5.1 M07 — External Adapter Manifests.
 * Declarações honestas de capacidades, lifecycle e limitações de cada vendor.
 */

import type { ExternalAdapterManifest } from "./types.js";

export const CANONICAL_ADAPTER_MANIFESTS: Record<string, ExternalAdapterManifest> = {
  cursor: {
    id: "cursor",
    name: "Cursor Agent",
    version_tested: "2026.11",
    discovery_binary: "cursor-agent",
    auth_mode: "cli_login",
    capabilities: ["code.edit", "shell.exec", "worktree.inspect"],
    supported_lifecycle: ["spawn", "cancel", "status"],
    limitations: [
      "Does not support true native pause/resume (pause simulates cancel/SIGSTOP)",
      "Subject to external monthly spend and request limits",
    ],
    requires_consent: true,
  },

  claude_code: {
    id: "claude_code",
    name: "Claude Code",
    version_tested: "1.0.0",
    discovery_binary: "claude",
    auth_mode: "oauth",
    capabilities: ["code.edit", "shell.exec", "git.commit"],
    supported_lifecycle: ["spawn", "cancel", "status"],
    limitations: [
      "Requires TTY terminal or print mode flag",
      "No direct attempt checkpoint inspection",
    ],
    requires_consent: true,
  },

  codex: {
    id: "codex",
    name: "Codex Agent CLI",
    version_tested: "1.0.0",
    discovery_binary: "codex",
    auth_mode: "env_key",
    capabilities: ["code.edit", "shell.exec"],
    supported_lifecycle: ["spawn", "cancel", "status"],
    limitations: [
      "Synchronous execution block risk",
    ],
    requires_consent: true,
  },

  antigravity: {
    id: "antigravity",
    name: "Antigravity CLI (agy)",
    version_tested: "2.0.0",
    discovery_binary: "agy",
    auth_mode: "cli_login",
    capabilities: ["code.edit", "shell.exec", "tool.mcp", "subagent.invoke"],
    supported_lifecycle: ["spawn", "cancel", "status"],
    limitations: [
      "Interactive permission prompts require --dangerously-skip-permissions for headless runs",
    ],
    requires_consent: true,
  },
};
