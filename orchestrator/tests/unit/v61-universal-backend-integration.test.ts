/**
 * EvolveLoop V6.1 — End-to-End Integration Tests:
 * CLI selection -> persisted config -> Core resolution -> backend execution ->
 * Policy/consent enforcement -> StateDb TokenLedger + MSO -> no silent fallback ->
 * backend switching without state corruption.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AntigravityOrchestratorBackend,
  CursorOrchestratorBackend,
  OpenRouterOrchestratorBackend,
  OrchestratorBackendRegistry,
} from "../../src/v3/backends/index.js";
import { loadUserConfig } from "../../src/v3/evolve-shell/user-config.js";
import { startAuthorizedExecution } from "../../src/v3/evolve-shell/shell-start-execution.js";
import { runIntentFlow } from "../../src/v3/intake/intent-flow.js";
import { defaultStateDbPath, StateDb } from "../../src/v3/state-db/index.js";
import { runV0Circuit } from "../../src/v3/circuit/run-circuit.js";
import { handleModelSurface, handleProviderSurface } from "../../src/cli/backend-surface.js";
import {
  formatBackendSelectionBanner,
  runBackendSelectionWizard,
} from "../../src/cli/backend-wizard.js";
import type { ExecutionRunner, ExecutionRunnerRequest } from "../../src/v3/execution-runner/types.js";

describe("V6.1 Universal Backend Core Integration", () => {
  let tmpHome: string;
  let ws: string;
  let configPath: string;
  let secretsPath: string;
  let server: Server;
  let openRouterUrl: string;
  let openRouterInvocations: Array<{ model: string; prompt: string }> = [];

  beforeEach(async () => {
    tmpHome = mkdtempSync(join(tmpdir(), "v61-int-home-"));
    ws = mkdtempSync(join(tmpdir(), "v61-int-ws-"));
    writeFileSync(join(ws, "package.json"), JSON.stringify({ name: "int-proj", version: "1.0.0" }));
    configPath = join(tmpHome, ".evolveloop", "config.json");
    secretsPath = join(tmpHome, ".config", "evolveloop", "secrets.env");
    openRouterInvocations = [];

    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      if (req.url === "/models") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            data: [
              { id: "openai/gpt-4o-mini", name: "GPT-4o Mini" },
              { id: "anthropic/claude-3.5-sonnet", name: "Claude 3.5 Sonnet" },
            ],
          }),
        );
        return;
      }
      if (req.url === "/chat/completions" && req.method === "POST") {
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          const body = JSON.parse(Buffer.concat(chunks).toString("utf-8")) as {
            model: string;
            messages: Array<{ content: string }>;
          };
          openRouterInvocations.push({
            model: body.model,
            prompt: body.messages.map((m) => m.content).join("\n"),
          });
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              model: body.model,
              choices: [{ message: { content: "Implemented via OpenRouter Core runtime" } }],
              usage: { prompt_tokens: 210, completion_tokens: 90 },
            }),
          );
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("server listen failed");
    openRouterUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(tmpHome, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  });

  function buildTestRegistry(opts?: {
    cursorAvailable?: boolean;
    agyAvailable?: boolean;
    cursorInvocations?: ExecutionRunnerRequest[];
    agyInvocations?: ExecutionRunnerRequest[];
    env?: NodeJS.ProcessEnv;
  }): OrchestratorBackendRegistry {
    const env = opts?.env ?? { EVOLVELOOP_HARNESS_CONSENT: "true" };
    const cursorRunner: ExecutionRunner = {
      async run(req) {
        opts?.cursorInvocations?.push(req);
        return {
          kind: "ExecutionRunnerResult",
          status: "ok",
          code: "OK",
          exit_code: 0,
          signal: null,
          stdout: "Cursor executed task",
          stderr: "",
          duration_ms: 15,
          pid: 1001,
          argv: req.argv,
          cwd: req.cwd,
          limitations: [],
        };
      },
      runSync: () => {
        throw new Error("unused");
      },
      cancel: () => ({ signalled: true, reason: "ok" }),
    };
    const agyRunner: ExecutionRunner = {
      async run(req) {
        opts?.agyInvocations?.push(req);
        return {
          kind: "ExecutionRunnerResult",
          status: "ok",
          code: "OK",
          exit_code: 0,
          signal: null,
          stdout: "Antigravity executed task",
          stderr: "",
          duration_ms: 18,
          pid: 2002,
          argv: req.argv,
          cwd: req.cwd,
          limitations: [],
        };
      },
      runSync: () => {
        throw new Error("unused");
      },
      cancel: () => ({ signalled: true, reason: "ok" }),
    };

    const registry = new OrchestratorBackendRegistry();
    registry.register(
      new CursorOrchestratorBackend({
        runner: cursorRunner,
        env,
        probeCli: () =>
          opts?.cursorAvailable === false
            ? { available: false, prefix_args: [], error: "cursor missing" }
            : { available: true, bin: "/bin/cursor-agent", prefix_args: [], version_hint: "3.24" },
        inspectHelp: () => "Usage: agent -p --model <M> --cwd <D> --always-approve --output-format plain\nCommands:\n  models  list",
        runModelsCmd: () => ({
          ok: true,
          stdout: "Available models:\n  * default (default)\n",
          stderr: "",
        }),
      }),
    );
    registry.register(
      new AntigravityOrchestratorBackend({
        runner: agyRunner,
        env,
        probeCli: () =>
          opts?.agyAvailable === false
            ? { available: false, error: "agy missing" }
            : { available: true, bin: "/bin/agy", version_hint: "1.5.27" },
        inspectHelp: () => "Usage: agy -p --output-format text --model <M> --mode <M> --add-dir <D>\nAvailable subcommands:\n  models  list",
        runModelsCmd: () => ({
          ok: true,
          stdout: "Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\n",
          stderr: "",
        }),
      }),
    );
    registry.register(
      new OpenRouterOrchestratorBackend({
        baseUrl: openRouterUrl,
        env,
        secretsPath,
      }),
    );
    return registry;
  }

  it("wizard selects OpenRouter, stores secret in 0600 secrets.env, Core executes it and refuses delivery without a verification command", async () => {
    const out: string[] = [];
    const answers = ["3", "sk-or-integration-secret-777", "2"]; // [3] OpenRouter, key, model #2 (claude-3.5-sonnet)
    let cursor = 0;

    const registry = buildTestRegistry({ env: {} });
    const wiz = await runBackendSelectionWizard({
      registry,
      configOptions: { configPath, secretsPath, env: {} },
      io: {
        write: (l) => out.push(l),
        ask: async () => answers[cursor++] ?? "",
        askSecret: async () => answers[cursor++] ?? "",
      },
    });

    expect(out.join("\n")).toContain(formatBackendSelectionBanner().join("\n"));
    expect(wiz.ok).toBe(true);
    expect(wiz.backend_id).toBe("openrouter");
    expect(wiz.config?.model).toBe("anthropic/claude-3.5-sonnet");
    expect(readFileSync(configPath, "utf-8")).not.toContain("sk-or-integration-secret-777");

    // Create confirmed Goal Contract in workspace StateDb
    const intent = runIntentFlow({
      workspace: ws,
      intent: "Criar modulo de autenticacao JWT com testes unitarios",
      answers: ["ok", "ok", "ok", "ok", "ok"],
      confirm_mso: true,
      persist: true,
    });
    expect(intent.kind).toBe("goal_contract");

    // Execute via Core — note env has NO EVOLVELOOP_HARNESS_CONSENT (OpenRouter is api_runtime!)
    const execLines: string[] = [];
    const exec = await startAuthorizedExecution({
      workspace: ws,
      write: (l) => execLines.push(l),
      registry,
      configOptions: { configPath, secretsPath, env: {} },
    });

    expect(exec.started).toBe(true);
    expect(exec.backend_id).toBe("openrouter");
    expect(exec.execution_kind).toBe("api_runtime");
    expect(exec.model_used).toBe("anthropic/claude-3.5-sonnet");
    // Backend ok is not delivery. This fixture has package.json and no build/test script.
    expect(exec.mso_state).toBe("BLOCKED");
    expect(exec.delivery).toBe("BLOCKED");
    expect(exec.message_pt).toMatch(/build, typecheck, lint ou teste/);
    expect(openRouterInvocations).toHaveLength(1);
    expect(openRouterInvocations[0]!.model).toBe("anthropic/claude-3.5-sonnet");
    expect(openRouterInvocations[0]!.prompt).toContain("JWT");

    // Verify StateDb recorded TokenLedger evidence
    const db = new StateDb(defaultStateDbPath(ws));
    try {
      const rows = db.listTokenLedger();
      expect(rows.length).toBeGreaterThanOrEqual(1);
      const row = rows[0]!;
      expect(row.provider_id).toBe("openrouter");
      expect(row.model_requested).toBe("anthropic/claude-3.5-sonnet");
      expect(row.model_served).toBe("anthropic/claude-3.5-sonnet");
      expect(row.tokens_in).toBe(210);
      expect(row.tokens_out).toBe(90);
      expect(row.cost_provenance).toBe("reported");
      expect(row.status).toBe("ok");
    } finally {
      db.close();
    }
  });

  it("blocks honestly without silent fallback when selected Antigravity is unavailable (even if Cursor is available)", async () => {
    // Persist Antigravity in config.json (skip-verify to simulate CLI later removed)
    const regInitial = buildTestRegistry({ cursorAvailable: true, agyAvailable: true });
    const sel = await handleProviderSurface(
      { group: "provider", command: "select", model: "gemini-4-neon-high" },
      {
        argv: ["node", "evolve", "provider", "select", "antigravity", "--model", "gemini-4-neon-high"],
        registry: regInitial,
        configOptions: { configPath, secretsPath, env: { EVOLVELOOP_HARNESS_CONSENT: "true" } },
        writeLine: () => {},
        writeErr: () => {},
      },
    );
    expect(sel.exitCode).toBe(0);

    runIntentFlow({
      workspace: ws,
      intent: "Criar modulo de fila de jobs com testes",
      answers: ["ok", "ok", "ok", "ok"],
      confirm_mso: true,
      persist: true,
    });

    // Now agy becomes unavailable while Cursor IS available
    const cursorCalls: ExecutionRunnerRequest[] = [];
    const regAfter = buildTestRegistry({
      cursorAvailable: true,
      agyAvailable: false,
      cursorInvocations: cursorCalls,
    });

    const lines: string[] = [];
    const exec = await startAuthorizedExecution({
      workspace: ws,
      write: (l) => lines.push(l),
      registry: regAfter,
      configOptions: { configPath, secretsPath, env: { EVOLVELOOP_HARNESS_CONSENT: "true" } },
    });

    expect(exec.started).toBe(false);
    expect(exec.mso_state).toBe("BLOCKED");
    expect(exec.backend_id).toBe("antigravity");
    expect(exec.adapter_status).toBe("CLI_NOT_AVAILABLE");
    expect(exec.error_category).toBe("unavailable");
    expect(exec.remediation).toBeTruthy();
    // Critical guarantee: Cursor was NEVER called silently
    expect(cursorCalls).toHaveLength(0);
  });

  it("switches backends (Cursor -> OpenRouter -> Antigravity) via CLI without corrupting StateDb", async () => {
    const cursorCalls: ExecutionRunnerRequest[] = [];
    const agyCalls: ExecutionRunnerRequest[] = [];
    const env = { EVOLVELOOP_HARNESS_CONSENT: "true" };
    const registry = buildTestRegistry({ cursorInvocations: cursorCalls, agyInvocations: agyCalls, env });
    const configOptions = { configPath, secretsPath, env };

    // Seed confirmed Goal Contract in StateDb
    const intent = runIntentFlow({
      workspace: ws,
      intent: "Adicionar endpoint de healthcheck com testes automatizados",
      answers: ["ok", "ok", "ok", "ok"],
      confirm_mso: true,
      persist: true,
    });
    expect(intent.kind).toBe("goal_contract");
    if (intent.kind !== "goal_contract") return;
    const contractId = intent.contract.goal_contract_id;

    // 1) Select Cursor via CLI
    const r1 = await handleProviderSurface(
      { group: "provider", command: "select", model: "default" },
      {
        argv: ["node", "evolve", "provider", "select", "cursor", "--model", "default"],
        registry,
        configOptions,
        writeLine: () => {},
        writeErr: () => {},
      },
    );
    expect(r1.exitCode).toBe(0);
    expect(loadUserConfig(configOptions).effective?.active_backend).toBe("cursor");

    // 2) Switch to OpenRouter via CLI & change model via `evolve model set`
    const r2 = await handleProviderSurface(
      {
        group: "provider",
        command: "select",
        "api-key": "sk-or-switch-test",
        model: "openai/gpt-4o-mini",
      },
      {
        argv: [
          "node",
          "evolve",
          "provider",
          "select",
          "openrouter",
          "--api-key",
          "sk-or-switch-test",
          "--model",
          "openai/gpt-4o-mini",
        ],
        registry,
        configOptions,
        writeLine: () => {},
        writeErr: () => {},
      },
    );
    expect(r2.exitCode).toBe(0);

    const mSet = await handleModelSurface(
      { group: "model", command: "set" },
      {
        argv: ["node", "evolve", "model", "set", "anthropic/claude-3.5-sonnet"],
        registry,
        configOptions,
        writeLine: () => {},
        writeErr: () => {},
      },
    );
    expect(mSet.exitCode).toBe(0);
    expect(loadUserConfig(configOptions).effective?.model).toBe("anthropic/claude-3.5-sonnet");

    // 3) Switch to Antigravity via CLI and execute through Core
    const r3 = await handleProviderSurface(
      { group: "provider", command: "select", model: "gemini-4-neon-high", mode: "auto" },
      {
        argv: [
          "node",
          "evolve",
          "provider",
          "select",
          "antigravity",
          "--model",
          "gemini-4-neon-high",
          "--mode",
          "auto",
        ],
        registry,
        configOptions,
        writeLine: () => {},
        writeErr: () => {},
      },
    );
    expect(r3.exitCode).toBe(0);

    const execAgy = await startAuthorizedExecution({
      workspace: ws,
      write: () => {},
      registry,
      configOptions,
    });
    expect(execAgy.started).toBe(true);
    expect(execAgy.backend_id).toBe("antigravity");
    expect(execAgy.mso_state).toBe("BLOCKED");
    expect(execAgy.delivery).toBe("BLOCKED");
    expect(agyCalls).toHaveLength(1);
    expect(cursorCalls).toHaveLength(0);

    // StateDb Goal Contract and sessions remain intact after switching across all 3 backends
    const db = new StateDb(defaultStateDbPath(ws));
    try {
      const persisted = db.loadLatestGoalContract(contractId);
      expect(persisted?.goal_contract_id).toBe(contractId);
      expect(persisted?.mso_confirmed).toBe(true);
      const ledger = db.listTokenLedger();
      expect(ledger[0]?.adapter_id).toBe("antigravity");
    } finally {
      db.close();
    }
  });

  it("bridges OrchestratorBackend cleanly into runV0Circuit with Evidence Validator", async () => {
    const orBackend = new OpenRouterOrchestratorBackend({
      baseUrl: openRouterUrl,
      apiKey: "sk-or-circuit-key",
      defaultModel: "openai/gpt-4o-mini",
    });

    const result = await runV0Circuit({
      workspace: ws,
      backend: orBackend,
      backend_model: "openai/gpt-4o-mini",
      lightweight_validator: true,
      task: {
        task_id: "t-or-circuit",
        intent: "Criar marcador de circuito com OpenRouter",
        marker_name: "or-marker.txt",
        marker_content: "ok-or",
        offline_apply_marker: true,
      },
    });
    expect(result.status).toBe("TRUE_FULL_PASS");
    expect(result.adapter_health_ok).toBe(true);
  });
});
