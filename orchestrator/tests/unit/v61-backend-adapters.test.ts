/**
 * EvolveLoop V6.1 — Adapter tests for Cursor, Antigravity (agy), OpenRouter (local HTTP server),
 * and OrchestratorBackendRegistry (no paid API calls; fail-closed; zero silent fallback).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ExecutionRunner,
  ExecutionRunnerRequest,
  ExecutionRunnerResult,
} from "../../src/v3/execution-runner/types.js";
import {
  AntigravityOrchestratorBackend,
  buildAntigravityInvokeArgv,
  buildCursorInvokeArgv,
  CursorOrchestratorBackend,
  OpenRouterOrchestratorBackend,
  OrchestratorBackendRegistry,
  parseAntigravityHelpFlags,
  parseAntigravityModelsOutput,
  parseCursorHelpFlags,
  parseCursorModelsOutput,
  type OrchestratorBackend,
} from "../../src/v3/backends/index.js";

function makeFakeRunner(
  handler: (req: ExecutionRunnerRequest) => ExecutionRunnerResult | Promise<ExecutionRunnerResult>,
): { runner: ExecutionRunner; calls: ExecutionRunnerRequest[] } {
  const calls: ExecutionRunnerRequest[] = [];
  const runner: ExecutionRunner = {
    async run(req) {
      calls.push(req);
      return await handler(req);
    },
    runSync(req) {
      calls.push(req);
      return {
        kind: "ExecutionRunnerResult",
        status: "ok",
        code: "OK",
        exit_code: 0,
        signal: null,
        stdout: "",
        stderr: "",
        duration_ms: 1,
        argv: req.argv,
        cwd: req.cwd,
        limitations: [],
      };
    },
    cancel(pid) {
      return { signalled: true, reason: `cancelled:${pid}` };
    },
  };
  return { runner, calls };
}

const SAMPLE_CURSOR_HELP = `
Usage: agent [OPTIONS] [PROMPT]... [COMMAND]
Options:
      --always-approve
      --cwd <CWD>
  -m, --model <MODEL>
      --output-format <OUTPUT_FORMAT>  [possible values: plain, json]
  -p, --single [<PROMPT>]
      --permission-mode <MODE>
Commands:
  models         List available models and exit
`;

const SAMPLE_AGY_HELP = `
Usage of agy:
  --add-dir       Add a directory to the workspace
  --mode          Set the agent execution mode (accept-edits, auto, plan)
  --model         Model for the current CLI session
  --output-format Output format for print mode (text, json, stream-json)
  -p              Short alias for --print
  --print-timeout Optional time limit for print mode
  --sandbox       Run in a sandbox
Available subcommands:
  models          List available models
`;

describe("V6.1 CursorOrchestratorBackend", () => {
  let ws: string;

  beforeEach(() => {
    ws = mkdtempSync(join(tmpdir(), "v61-cursor-"));
  });

  afterEach(() => {
    rmSync(ws, { recursive: true, force: true });
  });

  it("reports unavailable honestly when cursor binary is absent", async () => {
    const backend = new CursorOrchestratorBackend({
      probeCli: () => ({ available: false, prefix_args: [], error: "not found" }),
      hasConsent: () => true,
    });
    const health = await backend.healthCheck();
    expect(health.ok).toBe(false);
    expect(health.code).toBe("CLI_NOT_AVAILABLE");
    expect(health.category).toBe("unavailable");
    expect(health.remediation).toMatch(/Cursor CLI/i);

    const exec = await backend.execute({
      work_id: "w1",
      task_id: "t1",
      prompt: "hello",
      workspace_path: ws,
    });
    expect(exec.status).toBe("blocked");
    expect(exec.error_category).toBe("unavailable");
  });

  it("parses real --help flags, validates models, and builds accurate argv", async () => {
    const flags = parseCursorHelpFlags(SAMPLE_CURSOR_HELP);
    expect(flags.supports_model).toBe(true);
    expect(flags.supports_cwd).toBe(true);
    expect(flags.supports_always_approve).toBe(true);
    expect(flags.output_format_value).toBe("plain");

    const parsedModels = parseCursorModelsOutput(
      "Default model: default\n\nAvailable models:\n  * default (default)\n  - claude-sonnet-4\n",
    );
    expect(parsedModels.authenticated).toBe(true);
    expect(parsedModels.models.map((m) => m.id)).toEqual(["default", "claude-sonnet-4"]);

    const { runner, calls } = makeFakeRunner((req) => ({
      kind: "ExecutionRunnerResult",
      status: "ok",
      code: "OK",
      exit_code: 0,
      signal: null,
      stdout: "Task done",
      stderr: "",
      duration_ms: 42,
      pid: 12345,
      argv: req.argv,
      cwd: req.cwd,
      limitations: [],
    }));

    const backend = new CursorOrchestratorBackend({
      runner,
      probeCli: () => ({
        available: true,
        bin: "/usr/local/bin/cursor-agent",
        prefix_args: [],
        version_hint: "3.24.18",
      }),
      inspectHelp: () => SAMPLE_CURSOR_HELP,
      runModelsCmd: () => ({
        ok: true,
        stdout: "Available models:\n  * default (default)\n  - claude-sonnet-4\n",
        stderr: "",
      }),
      hasConsent: () => true,
    });

    expect((await backend.validateModel("claude-sonnet-4")).valid).toBe(true);
    expect((await backend.validateModel("non-existent-model")).valid).toBe(false);

    const res = await backend.execute({
      work_id: "w1",
      task_id: "t1",
      prompt: "implement feature",
      workspace_path: ws,
      model: "claude-sonnet-4",
      force_tools: true,
    });
    expect(res.status).toBe("ok");
    expect(res.text).toBe("Task done");
    expect(res.cost_provenance).toBe("UNAVAILABLE");
    expect(res.tokens_in).toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.argv).toContain("--model");
    expect(calls[0]!.argv).toContain("claude-sonnet-4");
    expect(calls[0]!.argv).toContain("--cwd");
    expect(calls[0]!.argv).toContain("--always-approve");
    expect(calls[0]!.argv).toContain("plain");
  });

  it("blocks when --model is requested on a Cursor CLI without --model support", async () => {
    const backend = new CursorOrchestratorBackend({
      probeCli: () => ({ available: true, bin: "/bin/cursor-old", prefix_args: [] }),
      inspectHelp: () => "Usage: cursor-old -p --workspace <DIR> --trust --force",
      hasConsent: () => true,
    });
    expect(backend.getCapabilities().model_selection.support).toBe("unsupported");
    expect((await backend.validateModel("gpt-5")).valid).toBe(false);

    const res = await backend.execute({
      work_id: "w1",
      task_id: "t1",
      prompt: "hi",
      workspace_path: ws,
      model: "gpt-5",
    });
    expect(res.status).toBe("blocked");
    expect(res.code).toBe("MODEL_SELECTION_UNSUPPORTED");
    expect(res.error_category).toBe("config_error");

    // Also confirm legacy argv builder works when model omitted
    const argv = buildCursorInvokeArgv({
      cli: { available: true, bin: "/bin/cursor-old", prefix_args: [] },
      flags: parseCursorHelpFlags("Usage: cursor-old -p --workspace <DIR> --trust --force"),
      workspacePath: ws,
      promptFilePath: "/tmp/p.md",
      forceTools: true,
    });
    expect(argv).toContain("--workspace");
    expect(argv).toContain("--trust");
    expect(argv).toContain("--force");
  });

  it("enforces EVOLVELOOP_HARNESS_CONSENT=true, handles timeout and execution failures", async () => {
    const noConsent = new CursorOrchestratorBackend({
      probeCli: () => ({ available: true, bin: "/bin/cursor-agent", prefix_args: [] }),
      inspectHelp: () => SAMPLE_CURSOR_HELP,
      hasConsent: () => false,
    });
    const blocked = await noConsent.execute({
      work_id: "w1",
      task_id: "t1",
      prompt: "x",
      workspace_path: ws,
    });
    expect(blocked.status).toBe("blocked");
    expect(blocked.code).toBe("CONSENT_REQUIRED");
    expect(blocked.error_category).toBe("consent_required");

    const { runner: timeoutRunner } = makeFakeRunner((req) => ({
      kind: "ExecutionRunnerResult",
      status: "timeout",
      code: "TIMEOUT",
      exit_code: null,
      signal: "SIGKILL",
      stdout: "",
      stderr: "timed out",
      duration_ms: 500,
      argv: req.argv,
      cwd: req.cwd,
      limitations: [],
    }));
    const timeoutBackend = new CursorOrchestratorBackend({
      runner: timeoutRunner,
      probeCli: () => ({ available: true, bin: "/bin/cursor-agent", prefix_args: [] }),
      inspectHelp: () => SAMPLE_CURSOR_HELP,
      hasConsent: () => true,
    });
    const tRes = await timeoutBackend.execute({
      work_id: "w1",
      task_id: "t1",
      prompt: "x",
      workspace_path: ws,
      timeout_ms: 500,
    });
    expect(tRes.status).toBe("timeout");
    expect(tRes.error_category).toBe("timeout");

    const { runner: failRunner } = makeFakeRunner((req) => ({
      kind: "ExecutionRunnerResult",
      status: "failed",
      code: "EXIT_NONZERO",
      exit_code: 1,
      signal: null,
      stdout: "",
      stderr: "crash error",
      duration_ms: 20,
      argv: req.argv,
      cwd: req.cwd,
      limitations: [],
    }));
    const failBackend = new CursorOrchestratorBackend({
      runner: failRunner,
      probeCli: () => ({ available: true, bin: "/bin/cursor-agent", prefix_args: [] }),
      inspectHelp: () => SAMPLE_CURSOR_HELP,
      hasConsent: () => true,
    });
    const fRes = await failBackend.execute({
      work_id: "w1",
      task_id: "t1",
      prompt: "x",
      workspace_path: ws,
    });
    expect(fRes.status).toBe("failed");
    expect(fRes.error_category).toBe("execution_error");
  });
});

describe("V6.1 AntigravityOrchestratorBackend", () => {
  let ws: string;

  beforeEach(() => {
    ws = mkdtempSync(join(tmpdir(), "v61-agy-"));
  });

  afterEach(() => {
    rmSync(ws, { recursive: true, force: true });
  });

  it("never silently falls back to Cursor when agy is absent", async () => {
    const backend = new AntigravityOrchestratorBackend({
      probeCli: () => ({ available: false, error: "agy not on PATH" }),
      hasConsent: () => true,
    });
    const health = await backend.healthCheck();
    expect(health.ok).toBe(false);
    expect(health.code).toBe("CLI_NOT_AVAILABLE");
    expect(health.category).toBe("unavailable");
    expect(health.cli_path).toBeUndefined();

    const exec = await backend.execute({
      work_id: "w1",
      task_id: "t1",
      prompt: "hello",
      workspace_path: ws,
    });
    expect(exec.status).toBe("blocked");
    expect(exec.backend_id).toBe("antigravity");
    expect(exec.error_category).toBe("unavailable");
  });

  it("parses agy models TSV, validates models, builds exact agy argv, and handles timeout/failure", async () => {
    const flags = parseAntigravityHelpFlags(SAMPLE_AGY_HELP);
    expect(flags.supports_model).toBe(true);
    expect(flags.supports_mode).toBe(true);
    expect(flags.supports_add_dir).toBe(true);
    expect(flags.supports_print_timeout).toBe(true);

    const models = parseAntigravityModelsOutput(
      "Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\nclaude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)\n",
    );
    expect(models).toHaveLength(2);
    expect(models[0]).toEqual({ id: "gemini-4-neon-high", display_name: "Gemini 4 Neon (High)" });

    const { runner, calls } = makeFakeRunner((req) => ({
      kind: "ExecutionRunnerResult",
      status: "ok",
      code: "OK",
      exit_code: 0,
      signal: null,
      stdout: "AGY completed",
      stderr: "",
      duration_ms: 33,
      pid: 22222,
      argv: req.argv,
      cwd: req.cwd,
      limitations: [],
    }));

    const backend = new AntigravityOrchestratorBackend({
      runner,
      probeCli: () => ({ available: true, bin: "/home/u/.local/bin/agy", version_hint: "1.5.27" }),
      inspectHelp: () => SAMPLE_AGY_HELP,
      runModelsCmd: () => ({
        ok: true,
        stdout: "Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\n",
        stderr: "",
      }),
      hasConsent: () => true,
    });

    expect((await backend.validateModel("gemini-4-neon-high")).valid).toBe(true);
    expect((await backend.validateModel("unknown-model")).valid).toBe(false);

    const res = await backend.execute({
      work_id: "w1",
      task_id: "t1",
      prompt: "build module",
      workspace_path: ws,
      model: "gemini-4-neon-high",
      mode: "accept-edits",
      timeout_ms: 45_000,
    });
    expect(res.status).toBe("ok");
    expect(res.text).toBe("AGY completed");
    expect(calls[0]!.argv[0]).toBe("/home/u/.local/bin/agy");
    expect(calls[0]!.argv).toContain("--model");
    expect(calls[0]!.argv).toContain("gemini-4-neon-high");
    expect(calls[0]!.argv).toContain("--mode");
    expect(calls[0]!.argv).toContain("accept-edits");
    expect(calls[0]!.argv).toContain("--add-dir");
    expect(calls[0]!.argv).toContain("--print-timeout");
    expect(calls[0]!.argv).toContain("45s");

    const argvCheck = buildAntigravityInvokeArgv({
      cli: { available: true, bin: "/usr/bin/agy" },
      flags,
      workspacePath: ws,
      promptFilePath: "/tmp/p.md",
      model: "gemini-4-neon-high",
      sandbox: true,
    });
    expect(argvCheck).toContain("--sandbox");

    // Timeout & failure
    const { runner: toRunner } = makeFakeRunner((req) => ({
      kind: "ExecutionRunnerResult",
      status: "timeout",
      code: "TIMEOUT",
      exit_code: null,
      signal: "SIGKILL",
      stdout: "",
      stderr: "timeout",
      duration_ms: 100,
      argv: req.argv,
      cwd: req.cwd,
      limitations: [],
    }));
    const agyTimeout = new AntigravityOrchestratorBackend({
      runner: toRunner,
      probeCli: () => ({ available: true, bin: "/usr/bin/agy" }),
      inspectHelp: () => SAMPLE_AGY_HELP,
      hasConsent: () => true,
    });
    expect(
      (await agyTimeout.execute({ work_id: "w", task_id: "t", prompt: "x", workspace_path: ws }))
        .status,
    ).toBe("timeout");
  });
});

describe("V6.1 OpenRouterOrchestratorBackend (Local HTTP Server)", () => {
  let server: Server;
  let baseUrl: string;
  let scenario:
    | "ok"
    | "auth_401"
    | "rate_limit_429"
    | "invalid_json"
    | "missing_choices"
    | "slow_timeout"
    | "tool_call" = "ok";
  let lastAuthHeader = "";
  let lastBody: Record<string, unknown> | null = null;

  beforeEach(async () => {
    scenario = "ok";
    lastAuthHeader = "";
    lastBody = null;
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      lastAuthHeader = String(req.headers.authorization ?? "");
      if (req.url === "/models") {
        if (scenario === "auth_401") {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "Unauthorized" }));
          return;
        }
        if (scenario === "rate_limit_429") {
          res.writeHead(429, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "Rate limited" }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            data: [
              { id: "openai/gpt-4o-mini", name: "GPT-4o Mini", context_length: 128000 },
              { id: "anthropic/claude-3.5-sonnet", name: "Claude 3.5 Sonnet", context_length: 200000 },
            ],
          }),
        );
        return;
      }

      if (req.url === "/chat/completions" && req.method === "POST") {
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          lastBody = JSON.parse(Buffer.concat(chunks).toString("utf-8")) as Record<string, unknown>;
          if (scenario === "auth_401") {
            res.writeHead(401, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: "Invalid key sk-or-test-secret-12345" }));
            return;
          }
          if (scenario === "rate_limit_429") {
            res.writeHead(429, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: "Too many requests" }));
            return;
          }
          if (scenario === "invalid_json") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end("<<<not-json>>>");
            return;
          }
          if (scenario === "missing_choices") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify({ id: "resp-1" }));
            return;
          }
          if (scenario === "slow_timeout") {
            setTimeout(() => {
              if (!res.writableEnded) {
                res.writeHead(200, { "content-type": "application/json" });
                res.end(JSON.stringify({ choices: [{ message: { content: "late" } }] }));
              }
            }, 600);
            return;
          }
          if (scenario === "tool_call") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                model: lastBody.model,
                choices: [
                  {
                    message: {
                      content: "",
                      tool_calls: [
                        {
                          id: "call_1",
                          type: "function",
                          function: { name: "read_file", arguments: '{"path":"README.md"}' },
                        },
                      ],
                    },
                  },
                ],
                usage: { prompt_tokens: 45, completion_tokens: 18 },
              }),
            );
            return;
          }
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              model: lastBody.model,
              choices: [{ message: { content: "Core-controlled OpenRouter response" } }],
              usage: { prompt_tokens: 120, completion_tokens: 55 },
            }),
          );
        });
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("failed to bind local server");
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("handles missing credentials, auth 401, model discovery, validation, inference, and tool calling", async () => {
    const noKey = new OpenRouterOrchestratorBackend({
      baseUrl,
      env: {},
      secretsPath: "/tmp/nonexistent-v61-secrets.env",
    });
    const hMissing = await noKey.healthCheck();
    expect(hMissing.ok).toBe(false);
    expect(hMissing.code).toBe("MISSING_CREDENTIALS");
    expect(hMissing.category).toBe("auth_error");

    const backend = new OpenRouterOrchestratorBackend({
      baseUrl,
      apiKey: "sk-or-test-secret-12345",
      defaultModel: "openai/gpt-4o-mini",
    });

    const hOk = await backend.healthCheck();
    expect(hOk.ok).toBe(true);
    expect(lastAuthHeader).toBe("Bearer sk-or-test-secret-12345");

    const disc = await backend.discoverModels();
    expect(disc.ok).toBe(true);
    expect(disc.models.map((m) => m.id)).toEqual([
      "openai/gpt-4o-mini",
      "anthropic/claude-3.5-sonnet",
    ]);

    expect((await backend.validateModel("openai/gpt-4o-mini")).valid).toBe(true);
    expect((await backend.validateModel("bad/model")).valid).toBe(false);

    const exec = await backend.execute({
      work_id: "w1",
      task_id: "t1",
      prompt: "Plan architecture",
      workspace_path: "/tmp",
      model: "anthropic/claude-3.5-sonnet",
    });
    expect(exec.status).toBe("ok");
    expect(exec.text).toBe("Core-controlled OpenRouter response");
    expect(exec.model_requested).toBe("anthropic/claude-3.5-sonnet");
    expect(exec.model_served).toBe("anthropic/claude-3.5-sonnet");
    expect(exec.tokens_in).toBe(120);
    expect(exec.tokens_out).toBe(55);
    expect(exec.cost_usd).toBeNull();
    expect(exec.cost_provenance).toBe("reported");

    // Tool calling governed by Core
    scenario = "tool_call";
    const toolRes = await backend.execute({
      work_id: "w1",
      task_id: "t2",
      prompt: "Inspect README",
      workspace_path: "/tmp",
      tools: [
        {
          name: "read_file",
          description: "Read file in workspace",
          parameters: { type: "object", properties: { path: { type: "string" } } },
        },
      ],
    });
    expect(toolRes.status).toBe("ok");
    expect(toolRes.tool_calls).toHaveLength(1);
    expect(toolRes.tool_calls?.[0]?.name).toBe("read_file");
    expect(Array.isArray(lastBody?.tools)).toBe(true);

    // Auth 401 with redaction check
    scenario = "auth_401";
    const authFail = await backend.execute({
      work_id: "w1",
      task_id: "t3",
      prompt: "x",
      workspace_path: "/tmp",
    });
    expect(authFail.status).toBe("failed");
    expect(authFail.error_category).toBe("auth_error");
    expect(authFail.message).not.toContain("sk-or-test-secret-12345");
    expect(authFail.stderr).not.toContain("sk-or-test-secret-12345");
  });

  it("handles rate limit (429), invalid responses, timeouts, and connection errors", async () => {
    const backend = new OpenRouterOrchestratorBackend({
      baseUrl,
      apiKey: "sk-or-test-key",
      defaultModel: "openai/gpt-4o-mini",
    });

    scenario = "rate_limit_429";
    const rl = await backend.execute({ work_id: "w", task_id: "t", prompt: "x", workspace_path: "/tmp" });
    expect(rl.status).toBe("failed");
    expect(rl.code).toBe("RATE_LIMIT");
    expect(rl.error_category).toBe("rate_limit");

    scenario = "invalid_json";
    const badJson = await backend.execute({ work_id: "w", task_id: "t", prompt: "x", workspace_path: "/tmp" });
    expect(badJson.status).toBe("failed");
    expect(badJson.code).toBe("INVALID_RESPONSE");

    scenario = "missing_choices";
    const noChoices = await backend.execute({ work_id: "w", task_id: "t", prompt: "x", workspace_path: "/tmp" });
    expect(noChoices.status).toBe("failed");
    expect(noChoices.code).toBe("INVALID_RESPONSE");

    scenario = "slow_timeout";
    const timedOut = await backend.execute({
      work_id: "w",
      task_id: "t",
      prompt: "x",
      workspace_path: "/tmp",
      timeout_ms: 80,
    });
    expect(timedOut.status).toBe("timeout");
    expect(timedOut.error_category).toBe("timeout");

    // Connection failure against closed port
    const unreachable = new OpenRouterOrchestratorBackend({
      baseUrl: "http://127.0.0.1:1",
      apiKey: "sk-or-test-key",
      defaultModel: "openai/gpt-4o-mini",
      timeoutMs: 1000,
    });
    const connFail = await unreachable.execute({
      work_id: "w",
      task_id: "t",
      prompt: "x",
      workspace_path: "/tmp",
      timeout_ms: 1000,
    });
    expect(connFail.status).toBe("failed");
    expect(connFail.error_category).toBe("unavailable");
  });
});

describe("V6.1 OrchestratorBackendRegistry", () => {
  it("supports registering future backends without modifying Core and refuses unavailable backends without fallback", async () => {
    const registry = new OrchestratorBackendRegistry();
    const unavailableBackend: OrchestratorBackend = {
      id: "antigravity",
      display_name: "Antigravity",
      execution_kind: "cli_harness",
      getCapabilities: () => new AntigravityOrchestratorBackend({
        probeCli: () => ({ available: false }),
      }).getCapabilities(),
      healthCheck: async () => ({
        kind: "BackendHealthResult",
        backend_id: "antigravity",
        execution_kind: "cli_harness",
        ok: false,
        code: "CLI_NOT_AVAILABLE",
        category: "unavailable",
        message: "agy missing",
        remediation: "Install agy",
        checked_at: new Date().toISOString(),
        limitations: [],
      }),
      discoverModels: async () => ({ ok: false, models: [], source: "test" }),
      validateModel: async () => ({ valid: false, reason: "unavailable" }),
      execute: async () => {
        throw new Error("must not execute");
      },
      cancel: () => ({ signalled: false, reason: "none" }),
    };

    const futureCustomBackend: OrchestratorBackend = {
      ...unavailableBackend,
      id: "claude-code",
      display_name: "Claude Code (Future Adapter)",
      healthCheck: async () => ({
        kind: "BackendHealthResult",
        backend_id: "claude-code",
        execution_kind: "cli_harness",
        ok: true,
        code: "OK",
        category: "ok",
        message: "claude ready",
        checked_at: new Date().toISOString(),
        limitations: [],
      }),
    };

    registry.register(unavailableBackend);
    registry.register(futureCustomBackend);

    expect(registry.listIds()).toEqual(["antigravity", "claude-code"]);
    // Must refuse unavailable antigravity instead of falling back to claude-code
    await expect(registry.resolve("antigravity")).rejects.toThrow(/unavailable/i);
    // Future adapter resolves cleanly
    const resolved = await registry.resolve("claude-code");
    expect(resolved.backend.id).toBe("claude-code");
  });
});
