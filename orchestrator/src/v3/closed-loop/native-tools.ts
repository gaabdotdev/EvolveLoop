/**
 * Workspace tools for the native tool loop.
 * Filesystem calls stay inside the workspace. shell.exec and test.run go
 * through DockerSandboxBackend. Nothing here uses a host shell.
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { pathEscapesWorkspace } from "../../authority/capability-authority.js";
import { DockerSandboxBackend } from "../sandbox/backends/docker.js";
import { agentWorkspaceProfile } from "../security/profiles.js";
import type { NativeTool } from "./tool-loop.js";

const OUTPUT_CAP = 8000;
const SECRET_PATH = /(^|\/)(\.env|secrets\.env|id_rsa|credentials\.json)(\.|$)|(\.pem$)/i;
const BANNED_BINARIES = new Set(["sh", "bash", "zsh", "dash", "docker", "sudo", "su"]);

function cap(text: string): string {
  if (text.length <= OUTPUT_CAP) return text;
  return `${text.slice(0, OUTPUT_CAP)}\n…[truncated]`;
}

function inside(workspace: string, input: string): string | null {
  if (!input || pathEscapesWorkspace(input, workspace)) return null;
  const root = resolve(workspace);
  const abs = resolve(root, input);
  const rel = relative(root, abs);
  if (rel.startsWith("..") || SECRET_PATH.test(rel) || SECRET_PATH.test(input)) return null;
  return abs;
}

function argvOf(args: Record<string, unknown>): string[] | null {
  if (!Array.isArray(args.argv) || args.argv.length === 0 || args.argv.length > 16) return null;
  const argv: string[] = [];
  for (const item of args.argv) {
    if (typeof item !== "string" || item.length === 0 || item.length > 400) return null;
    if (/[\0\n\r]/.test(item)) return null;
    argv.push(item);
  }
  const binary = argv[0]!.split("/").pop() ?? argv[0]!;
  if (BANNED_BINARIES.has(binary)) return null;
  return argv;
}

async function runInDocker(workspace: string, argv: string[], timeoutMs: number): Promise<string> {
  const sandbox = new DockerSandboxBackend({
    timeoutMs: Math.min(30_000, Math.max(1, timeoutMs)),
  });
  const result = await sandbox.exec({
    argv,
    cwd: workspace,
    profile: agentWorkspaceProfile(workspace),
  });
  return cap(
    JSON.stringify({
      exit_code: result.exit_code,
      timed_out: result.timed_out,
      blocked: result.blocked === true,
      block_reason: result.block_reason ?? null,
      stdout: result.stdout,
      stderr: result.stderr,
    }),
  );
}

function gitTool(name: "git.status" | "git.diff", capability: string): NativeTool {
  return {
    name,
    description:
      name === "git.status"
        ? "Porcelain git status for this workspace."
        : "Unified diff of tracked files against HEAD. Untracked bodies are not included.",
    parameters: {
      type: "object",
      properties: { path: { type: "string" } },
      additionalProperties: false,
    },
    capability,
    permissions: { filesystem: "read", network: false, shell: false },
    execute: async (args, ctx) => {
      const pathArg = typeof args.path === "string" ? args.path : "";
      if (pathArg && !inside(ctx.workspace, pathArg)) return "rejected: path escapes the workspace or is secret";
      const gitArgs =
        name === "git.status"
          ? ["status", "--porcelain"]
          : ["diff", "--no-ext-diff", "--unified=3", "HEAD", ...(pathArg ? ["--", pathArg] : [])];
      const run = spawnSync("git", gitArgs, {
        cwd: ctx.workspace,
        encoding: "utf8",
        timeout: 10_000,
        shell: false,
      });
      return cap(
        JSON.stringify({
          exit_code: run.status,
          stdout: run.stdout ?? "",
          stderr: run.stderr ?? "",
        }),
      );
    },
  };
}

export function workspaceNativeTools(): NativeTool[] {
  const read: NativeTool = {
    name: "fs.read",
    description: "Read a UTF-8 text file inside the workspace.",
    parameters: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
      additionalProperties: false,
    },
    capability: "filesystem.read",
    permissions: { filesystem: "read", network: false, shell: false },
    execute: async (args, ctx) => {
      const path = typeof args.path === "string" ? inside(ctx.workspace, args.path) : null;
      if (!path) return "rejected: path escapes the workspace or is secret";
      try {
        return cap(readFileSync(path, "utf8"));
      } catch (err) {
        return `error: ${err instanceof Error ? err.message : String(err)}`;
      }
    },
  };

  const list: NativeTool = {
    name: "fs.list",
    description: "List one directory inside the workspace.",
    parameters: {
      type: "object",
      properties: { path: { type: "string" } },
      additionalProperties: false,
    },
    capability: "filesystem.list",
    permissions: { filesystem: "read", network: false, shell: false },
    execute: async (args, ctx) => {
      const requested = typeof args.path === "string" && args.path ? args.path : ".";
      const path = inside(ctx.workspace, requested);
      if (!path) return "rejected: path escapes the workspace or is secret";
      try {
        const names = readdirSync(path)
          .filter((name) => !SECRET_PATH.test(name))
          .slice(0, 200);
        return cap(names.join("\n"));
      } catch (err) {
        return `error: ${err instanceof Error ? err.message : String(err)}`;
      }
    },
  };

  const search: NativeTool = {
    name: "fs.search",
    description: "Find files whose path contains the query. Skips .git, node_modules, and .evolveloop.",
    parameters: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
      additionalProperties: false,
    },
    capability: "filesystem.search",
    permissions: { filesystem: "read", network: false, shell: false },
    execute: async (args, ctx) => {
      const query = typeof args.query === "string" ? args.query.trim() : "";
      if (!query || query.length > 200) return "rejected: query is missing";
      const hits: string[] = [];
      const walk = (dir: string, depth: number) => {
        if (depth > 4 || hits.length >= 50) return;
        let entries: string[] = [];
        try {
          entries = readdirSync(dir);
        } catch {
          return;
        }
        for (const name of entries) {
          if (name === ".git" || name === "node_modules" || name === ".evolveloop") continue;
          if (SECRET_PATH.test(name)) continue;
          const abs = join(dir, name);
          const rel = relative(ctx.workspace, abs);
          if (rel.toLowerCase().includes(query.toLowerCase())) hits.push(rel);
          try {
            if (statSync(abs).isDirectory()) walk(abs, depth + 1);
          } catch {
            // Unreadable entries are skipped.
          }
        }
      };
      walk(resolve(ctx.workspace), 0);
      return cap(hits.join("\n") || "(no matches)");
    },
  };

  const write: NativeTool = {
    name: "fs.write",
    description: "Create or replace a text file inside the workspace.",
    parameters: {
      type: "object",
      properties: { path: { type: "string" }, content: { type: "string" } },
      required: ["path", "content"],
      additionalProperties: false,
    },
    capability: "filesystem.write",
    permissions: { filesystem: "write", network: false, shell: false },
    execute: async (args, ctx) => {
      const path = typeof args.path === "string" ? inside(ctx.workspace, args.path) : null;
      if (!path || typeof args.content !== "string") return "rejected: path or content is invalid";
      if (args.content.length > 200_000) return "rejected: content exceeds 200000 characters";
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, args.content, "utf8");
      return `wrote ${relative(resolve(ctx.workspace), path)} (${args.content.length} chars)`;
    },
  };

  const patch: NativeTool = {
    name: "fs.patch",
    description: "Replace one exact occurrence of old_text with new_text in a workspace file.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        old_text: { type: "string" },
        new_text: { type: "string" },
      },
      required: ["path", "old_text", "new_text"],
      additionalProperties: false,
    },
    capability: "filesystem.write",
    permissions: { filesystem: "write", network: false, shell: false },
    execute: async (args, ctx) => {
      const path = typeof args.path === "string" ? inside(ctx.workspace, args.path) : null;
      if (!path || typeof args.old_text !== "string" || typeof args.new_text !== "string") {
        return "rejected: path or patch text is invalid";
      }
      if (!args.old_text) return "rejected: old_text is empty";
      let text = "";
      try {
        text = readFileSync(path, "utf8");
      } catch (err) {
        return `error: ${err instanceof Error ? err.message : String(err)}`;
      }
      const hits = text.split(args.old_text).length - 1;
      if (hits !== 1) return `rejected: old_text matched ${hits} times`;
      const next = text.replace(args.old_text, args.new_text);
      writeFileSync(path, next, "utf8");
      return `patched ${relative(resolve(ctx.workspace), path)}`;
    },
  };

  const shell: NativeTool = {
    name: "shell.exec",
    description: "Run an argv array inside the Docker sandbox. A shell binary is rejected.",
    parameters: {
      type: "object",
      properties: {
        argv: { type: "array", items: { type: "string" } },
        timeout_ms: { type: "number" },
      },
      required: ["argv"],
      additionalProperties: false,
    },
    capability: "shell.execute",
    permissions: { filesystem: "none", network: false, shell: true },
    execute: async (args, ctx) => {
      const argv = argvOf(args);
      if (!argv) return "rejected: argv is missing, too large, or uses a shell binary";
      const timeout = typeof args.timeout_ms === "number" ? args.timeout_ms : 30_000;
      return runInDocker(ctx.workspace, argv, timeout);
    },
  };

  const test: NativeTool = {
    name: "test.run",
    description: "Run a test argv inside the Docker sandbox. A shell binary is rejected.",
    parameters: shell.parameters,
    capability: "shell.execute",
    permissions: { filesystem: "none", network: false, shell: true },
    execute: shell.execute,
  };

  return [read, list, search, write, patch, shell, gitTool("git.diff", "git.diff"), gitTool("git.status", "git.status"), test];
}
