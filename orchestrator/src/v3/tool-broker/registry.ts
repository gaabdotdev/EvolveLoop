/**
 * V5.1 M06 — Tool Registry: catálogo de ferramentas determinísticas e MCP.
 */

import {
  readFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
} from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ToolDefinition } from "./types.js";

const execFileAsync = promisify(execFile);

function resolveWorkspacePath(workspaceRoot: string, relOrAbs: string): string {
  const root = resolve(workspaceRoot);
  const trimmed = relOrAbs.trim();
  if (!trimmed || trimmed === "." || trimmed === "./" || trimmed === "/") {
    return root;
  }
  const target = resolve(root, trimmed);
  if (target !== root && !target.startsWith(root + sep)) {
    throw new Error(
      `Access denied: path '${relOrAbs}' escapes workspace root. Use a path relative to the workspace (e.g. '.' or 'api').`,
    );
  }
  return target;
}

function walkWorkspaceFallback(root: string, maxFiles = 200): string[] {
  const ignore = new Set([".git", "node_modules", ".evolveloop", "dist"]);
  const out: string[] = [];
  const visit = (dir: string): void => {
    if (out.length >= maxFiles) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= maxFiles) return;
      if (ignore.has(entry.name)) continue;
      const full = resolve(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (entry.isFile()) {
        out.push(relative(root, full));
      }
    }
  };
  visit(root);
  return out;
}

export class ToolRegistry {
  private tools: Map<string, ToolDefinition> = new Map();

  constructor() {
    this.registerDeterministicDefaults();
  }

  registerTool(tool: ToolDefinition): void {
    this.tools.set(tool.id, tool);
  }

  getTool(toolId: string): ToolDefinition | undefined {
    return this.tools.get(toolId);
  }

  listTools(): ToolDefinition[] {
    return Array.from(this.tools.values());
  }

  hasTool(toolId: string): boolean {
    return this.tools.has(toolId);
  }

  private registerDeterministicDefaults(): void {
    // 1. filesystem.read
    this.registerTool({
      id: "filesystem.read",
      source_kind: "deterministic",
      action_id: "filesystem.read",
      description: "Reads file content from workspace (supports optional start_line and end_line)",
      parameters_schema: { path: "string", start_line: "number", end_line: "number" },
      execute: async (params, ctx) => {
        const filePath = resolveWorkspacePath(ctx.workspace_root, String(params.path || ""));
        if (!existsSync(filePath)) {
          throw new Error(`File not found: ${params.path}`);
        }
        const raw = readFileSync(filePath, "utf-8");
        const startLine = params.start_line != null ? Number(params.start_line) : undefined;
        const endLine = params.end_line != null ? Number(params.end_line) : undefined;
        if (
          (startLine != null && Number.isFinite(startLine)) ||
          (endLine != null && Number.isFinite(endLine))
        ) {
          const allLines = raw.split(/\r?\n/);
          const from = Math.max(1, startLine ?? 1);
          const to = Math.min(allLines.length, endLine ?? allLines.length);
          const slice = allLines.slice(from - 1, to).join("\n");
          return {
            path: params.path,
            start_line: from,
            end_line: to,
            total_lines: allLines.length,
            content: slice,
          };
        }
        return { path: params.path, content: raw };
      },
    });

    // 2. filesystem.write
    this.registerTool({
      id: "filesystem.write",
      source_kind: "deterministic",
      action_id: "filesystem.write",
      description: "Writes content to file in workspace",
      parameters_schema: { path: "string", content: "string" },
      execute: async (params, ctx) => {
        const filePath = resolveWorkspacePath(ctx.workspace_root, String(params.path || ""));
        mkdirSync(dirname(filePath), { recursive: true });
        const content = String(params.content ?? "");
        writeFileSync(filePath, content, "utf-8");
        return { path: params.path, bytesWritten: content.length };
      },
    });

    // 2b. filesystem.edit
    this.registerTool({
      id: "filesystem.edit",
      source_kind: "deterministic",
      action_id: "filesystem.write",
      description: "Replaces exact target text in an existing workspace file",
      parameters_schema: { path: "string", target: "string", replacement: "string" },
      execute: async (params, ctx) => {
        const filePath = resolveWorkspacePath(ctx.workspace_root, String(params.path || ""));
        if (!existsSync(filePath)) {
          throw new Error(`File not found: ${params.path}`);
        }
        const target = String(params.target ?? "");
        const replacement = String(params.replacement ?? "");
        if (!target) {
          throw new Error("target must be a non-empty string");
        }
        const current = readFileSync(filePath, "utf-8");
        if (!current.includes(target)) {
          throw new Error(`Target text not found in ${params.path}`);
        }
        const updated = current.replace(target, replacement);
        writeFileSync(filePath, updated, "utf-8");
        return { path: params.path, replaced: true, bytesWritten: updated.length };
      },
    });

    // 2c. filesystem.list
    this.registerTool({
      id: "filesystem.list",
      source_kind: "deterministic",
      action_id: "filesystem.read",
      description: "Lists files in workspace respecting .gitignore and ignoring .git/node_modules",
      parameters_schema: { subdir: "string", max_files: "number" },
      execute: async (params, ctx) => {
        const root = resolve(ctx.workspace_root);
        const rawDir = params.subdir ?? params.path;
        const subdir = rawDir != null ? resolveWorkspacePath(root, String(rawDir)) : root;
        const maxFiles = Math.min(Math.max(1, Number(params.max_files || 200)), 500);
        let files: string[] = [];
        if (existsSync(resolve(root, ".git"))) {
          try {
            const { stdout } = await execFileAsync(
              "git",
              ["ls-files", "--cached", "--others", "--exclude-standard"],
              { cwd: subdir, timeout: 5_000 },
            );
            files = stdout
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter(
                (l) =>
                  l.length > 0 &&
                  !l.startsWith(".git/") &&
                  !l.includes("/node_modules/") &&
                  !l.startsWith("node_modules/"),
              )
              .slice(0, maxFiles);
          } catch {
            files = walkWorkspaceFallback(subdir, maxFiles);
          }
        } else {
          files = walkWorkspaceFallback(subdir, maxFiles);
        }
        return { root: params.subdir || ".", count: files.length, files };
      },
    });

    // 3. shell.exec
    this.registerTool({
      id: "shell.exec",
      source_kind: "deterministic",
      action_id: "shell.execute",
      description: "Executes command in workspace directory",
      parameters_schema: { command: "string", timeout_ms: "number" },
      execute: async (params, ctx) => {
        const cmd = String(params.command || "");
        const timeout = Math.min(Math.max(1_000, Number(params.timeout_ms || 30_000)), 60_000);
        try {
          const { stdout, stderr } = await execFileAsync("bash", ["-c", cmd], {
            cwd: ctx.workspace_root,
            timeout,
          });
          return { stdout, stderr, exitCode: 0 };
        } catch (err: unknown) {
          const e = err as { stdout?: string; stderr?: string; code?: number | string; message?: string };
          return {
            stdout: e.stdout ?? "",
            stderr: e.stderr ?? e.message ?? String(err),
            exitCode: typeof e.code === "number" ? e.code : 1,
          };
        }
      },
    });

    // 4. git.status
    this.registerTool({
      id: "git.status",
      source_kind: "deterministic",
      action_id: "git.read",
      description: "Gets git status of current repository",
      parameters_schema: {},
      execute: async (_params, ctx) => {
        const { stdout } = await execFileAsync("git", ["status", "-s"], {
          cwd: ctx.workspace_root,
        });
        return { status: stdout.trim() };
      },
    });

    // 5. system.info
    this.registerTool({
      id: "system.info",
      source_kind: "deterministic",
      action_id: "system.inspect",
      description: "Inspects host platform and Node version",
      parameters_schema: {},
      execute: async () => {
        return {
          platform: process.platform,
          arch: process.arch,
          node_version: process.version,
        };
      },
    });
  }
}
