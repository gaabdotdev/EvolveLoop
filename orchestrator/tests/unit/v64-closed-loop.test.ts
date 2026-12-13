/**
 * V6.4 — delivery is accepted only after deterministic validation.
 * Repair keeps the MSO session and writes a new prompt. No paid provider calls.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { OpenRouterOrchestratorBackend, OrchestratorBackendRegistry } from "../../src/v3/backends/index.js";
import type { EvidenceValidatorResult } from "../../src/v3/circuit/evidence-validator.js";
import { classifyFailure } from "../../src/v3/closed-loop/classify.js";
import { settleAuthorizedDelivery } from "../../src/v3/closed-loop/settle.js";
import { writeImmutablePrompt } from "../../src/v3/closed-loop/history.js";
import { applyScopeIntervention } from "../../src/v3/closed-loop/intervention.js";
import { observeExecution } from "../../src/v3/closed-loop/observe.js";
import { listVerificationCommands } from "../../src/v3/closed-loop/verify-commands.js";
import { sessionCapabilities } from "../../src/v3/closed-loop/capabilities.js";
import { saveUserConfig } from "../../src/v3/evolve-shell/user-config.js";
import { startAuthorizedExecution } from "../../src/v3/evolve-shell/shell-start-execution.js";
import type { GoalContract } from "../../src/v3/goal-contract/types.js";
import { runIntentFlow } from "../../src/v3/intake/intent-flow.js";
import { defaultStateDbPath, StateDb } from "../../src/v3/state-db/index.js";
import type { MsoState } from "../../src/v3/mso/states.js";
import type { BackendExecutionResult } from "../../src/v3/backends/types.js";
import { writeFileSync } from "node:fs";

function contract(id = "gc-v64"): GoalContract {
  const ts = new Date().toISOString();
  return {
    kind: "GoalContract",
    goal_contract_id: id,
    version: 1,
    created_at: ts,
    updated_at: ts,
    objective: "fixture",
    scope: ["src/"],
    out_of_scope: [],
    functional_requirements: ["keep the public function"],
    non_functional_requirements: [],
    constraints: ["stay in the workspace"],
    dependencies: [],
    risks: [],
    criteria: [
      {
        id: "c-accept",
        description: "commands green",
        mandatory: true,
        verification: [{ id: "v1", kind: "command", description: "validator" }],
        evidence_required: ["acceptance-evidence"],
        state: "NOT_STARTED",
        evidence_ids: [],
        updated_at: ts,
      },
    ],
  };
}

function validatorResult(pass: boolean): EvidenceValidatorResult {
  return {
    kind: "EvidenceValidatorResult",
    status: pass ? "TRUE_FULL_PASS" : "NOT_PASS",
    code: pass ? "TRUE_FULL_PASS" : "COMMANDS_FAILED",
    reasons: pass ? [] : ["command_failed:test:EXIT"],
    sensitive_diff_blocked: [],
    test_adulterations: [],
    command_results: [
      {
        id: "test",
        argv: ["npm", "test"],
        exit_code: pass ? 0 : 1,
        status: pass ? "ok" : "failed",
        duration_ms: 4,
      },
    ],
    evaluated_at: new Date().toISOString(),
    limitations: [],
  };
}

describe("V6.4 closed loop", () => {
  const dirs: string[] = [];
  const servers: Server[] = [];

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function scratch(): string {
    const dir = mkdtempSync(join(tmpdir(), "v64-loop-"));
    dirs.push(dir);
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "v64", version: "1.0.0" }));
    return dir;
  }

  async function openRouter(ws: string): Promise<{ calls: string[]; registry: OrchestratorBackendRegistry; configPath: string }> {
    const calls: string[] = [];
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      if (req.url === "/models") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "openai/gpt-4o-mini" }] }));
        return;
      }
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf-8")) as {
          messages: Array<{ content: string }>;
        };
        calls.push(body.messages.map((message) => message.content).join("\n"));
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            model: "openai/gpt-4o-mini",
            choices: [{ message: { content: "worker text" } }],
            usage: { prompt_tokens: 11, completion_tokens: 7 },
          }),
        );
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("listen failed");
    const home = mkdtempSync(join(tmpdir(), "v64-home-"));
    dirs.push(home);
    const configPath = join(home, "config.json");
    saveUserConfig(
      { active_backend: "openrouter", execution_kind: "api_runtime", model: "openai/gpt-4o-mini" },
      { configPath },
    );
    const registry = new OrchestratorBackendRegistry();
    registry.register(
      new OpenRouterOrchestratorBackend({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        apiKey: "sk-or-v64-test-key-0001",
        defaultModel: "openai/gpt-4o-mini",
      }),
    );
    return { calls, registry, configPath };
  }

  it("classifies a missing verification command apart from a generic verifier failure", () => {
    const missing = classifyFailure({
      validator_status: "NOT_PASS",
      validator_code: "NO_VERIFICATION_COMMAND",
      reasons: ["missing_verification_command"],
    });
    expect(missing.class).toBe("missing_artifact");
    const review = classifyFailure({
      validator_code: "MISSING_INDEPENDENT_REVIEW",
      reasons: ["missing_independent_review_gate"],
    });
    expect(review.class).toBe("verifier");
    expect(review.recoverable).toBe(false);
    const testFailure = classifyFailure({
      validator_status: "NOT_PASS",
      validator_code: "COMMANDS_FAILED",
      reasons: ["command_failed:test:EXIT"],
    });
    expect(testFailure.class).toBe("test");
    const asserted = classifyFailure({
      validator_status: "NOT_PASS",
      validator_code: "COMMANDS_FAILED",
      reasons: ["command_failed:test:EXIT_NONZERO", "mandatory_missing_evidence:c-accept"],
    });
    expect(asserted.class).toBe("test");
    expect(testFailure.recoverable).toBe(true);
    expect(testFailure.confirmed_cause).toBeNull();
  });

  it("keeps harness tool calls and missing tokens unobserved", () => {
    const observed = observeExecution({
      kind: "BackendExecutionResult",
      backend_id: "cursor",
      execution_kind: "cli_harness",
      status: "ok",
      code: "OK",
      message: "done",
      text: "done",
      stdout: "hello",
      stderr: "",
      exit_code: 0,
      duration_ms: 12,
      tokens_in: null,
      tokens_out: null,
      cost_usd: null,
      cost_provenance: "UNAVAILABLE",
      limitations: ["no internal tools"],
      tool_calls: [{ id: "t1", name: "shell", arguments_raw: "{}" }],
    });
    const usage = observed.facts.find((fact) => fact.kind === "usage.tokens");
    expect(usage?.provenance).toBe("unknown");
    expect(usage?.value).toMatchObject({ tokens_in: null, tokens_out: null });
    const tools = observed.facts.find((fact) => fact.kind === "harness.tool_calls_unobserved");
    expect(tools?.provenance).toBe("unknown");
    expect(JSON.stringify(observed)).not.toContain('"tokens_in":0');
  });

  it("declares logical resume without claiming native resume", () => {
    const caps = sessionCapabilities({
      id: "cursor",
      execution_kind: "cli_harness",
      getCapabilities: () => ({
        streaming: { support: "unsupported", notes: "buffered" },
        tool_calling: { support: "partial", notes: "owned by the harness" },
        cancellation: { support: "partial", notes: "SIGSTOP when the pid is owned" },
        token_accounting: { support: "unsupported", notes: "the CLI does not report usage" },
      }),
    } as never);
    expect(caps.logicalResume.support).toBe("supported");
    expect(caps.nativeResume.support).toBe("unsupported");
    expect(caps.toolCallVisibility.support).toBe("unsupported");
    expect(caps.toolExecutionControl.support).toBe("unsupported");
    expect(caps.usageReporting.support).toBe("unsupported");
  });

  it("returns no verification command when package.json has no build or test script", () => {
    const ws = scratch();
    expect(listVerificationCommands(ws)).toEqual([]);
    writeFileSync(
      join(ws, "package.json"),
      JSON.stringify({ name: "v64", scripts: { test: "node -e process.exit(0)" } }),
    );
    expect(listVerificationCommands(ws).map((command) => command.id)).toEqual(["test"]);
  });

  it("repairs in the same MSO session and accepts only the later validation", async () => {
    const ws = scratch();
    const intent = runIntentFlow({
      workspace: ws,
      intent: "Criar modulo de autenticacao JWT com testes unitarios",
      answers: ["ok", "ok", "ok", "ok", "ok"],
      confirm_mso: true,
      persist: true,
    });
    expect(intent.kind).toBe("goal_contract");
    const { calls, registry, configPath } = await openRouter(ws);
    let validations = 0;
    const exec = await startAuthorizedExecution({
      workspace: ws,
      write: () => {},
      registry,
      configOptions: { configPath, env: {} },
      max_repairs: 2,
      skip_diff_gate: true,
      validator_commands: [{ id: "test", argv: ["npm", "test"], cwd: ws }],
      run_validator: async () => validatorResult(++validations >= 2),
    });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain("logical_resume");
    expect(calls[1]).not.toBe(calls[0]);
    expect(exec.delivery).toBe("DELIVERY_ACCEPTED");
    expect(exec.mso_state).toBe("TRUE-FULL-PASS");
    expect(exec.repair_attempts).toBe(1);
    expect(exec.continuation).toBe("logical_resume");
    const db = new StateDb(defaultStateDbPath(ws));
    try {
      const session = db.getLatestMsoSessionForWorkspace(ws);
      expect(session?.state).toBe("TRUE-FULL-PASS");
      const prompts = [0, 1].map((attempt) =>
        readFileSync(join(ws, ".evolveloop", "harness-prompts", `${session?.session_id}-attempt-${attempt}.md`), "utf-8"),
      );
      expect(prompts[0]).toContain("JWT");
      expect(prompts[0]).not.toContain("logical_resume");
      expect(prompts[1]).toContain("logical_resume");
      expect(prompts[1]).toContain("The previous prompt is unchanged");
      const events = readFileSync(join(ws, ".evolveloop", "execution-events.jsonl"), "utf-8");
      expect(events).toContain("verification.started");
      expect(events).toContain("verification.failed");
      expect(events).toContain("recovery.started");
      expect(events).toContain("verification.completed");
      expect(events).toContain("run.completed");
      expect(events).not.toContain("agent.tool.started");
    } finally {
      db.close();
    }
  });

  it("resumes a VALIDATING session without a new provider call when validation already passes", async () => {
    const ws = scratch();
    runIntentFlow({
      workspace: ws,
      intent: "Adicionar endpoint de healthcheck com testes automatizados",
      answers: ["ok", "ok", "ok", "ok"],
      confirm_mso: true,
      persist: true,
    });
    const first = await startAuthorizedExecution({
      workspace: ws,
      write: () => {},
      dry_run: true,
    });
    expect(first.mso_state).toBe("DELEGATING");
    const holder = `shell-${process.pid}`;
    const db = new StateDb(defaultStateDbPath(ws));
    let sessionId = "";
    try {
      const session = db.getLatestMsoSessionForWorkspace(ws);
      expect(session?.state).toBe("DELEGATING");
      sessionId = session!.session_id;
      db.transitionMso({
        session_id: sessionId,
        to: "WAITING_AGENTS",
        fencing_token: session!.fencing_token,
        holder_id: holder,
        reason: "test",
      });
      db.transitionMso({
        session_id: sessionId,
        to: "VALIDATING",
        fencing_token: session!.fencing_token,
        holder_id: holder,
        reason: "test",
      });
    } finally {
      db.close();
    }
    const { calls, registry, configPath } = await openRouter(ws);
    const exec = await startAuthorizedExecution({
      workspace: ws,
      write: () => {},
      registry,
      configOptions: { configPath, env: {} },
      skip_diff_gate: true,
      validator_commands: [{ id: "test", argv: ["npm", "test"], cwd: ws }],
      run_validator: async () => validatorResult(true),
    });
    expect(calls).toHaveLength(0);
    expect(exec.delivery).toBe("DELIVERY_ACCEPTED");
    expect(exec.mso_state).toBe("TRUE-FULL-PASS");
    const after = new StateDb(defaultStateDbPath(ws));
    try {
      expect(after.getLatestMsoSessionForWorkspace(ws)?.session_id).toBe(sessionId);
    } finally {
      after.close();
    }
  });

  it("versions a scope change and leaves the sent prompt file untouched", () => {
    const ws = scratch();
    const db = new StateDb(defaultStateDbPath(ws));
    try {
      const saved = contract();
      db.saveGoalContract(saved, { validated: true, mso_confirmed: true });
      const promptPath = writeImmutablePrompt(ws, "sess-1", 0, "original prompt body");
      const next = applyScopeIntervention(db, ws, {
        contract_id: saved.goal_contract_id,
        kind: "add_constraint",
        text: "do not change the public API",
        actor: "test",
      });
      expect(next.version).toBe(2);
      expect(next.supersedes_version).toBe(1);
      expect(next.constraints).toContain("do not change the public API");
      expect(readFileSync(promptPath, "utf-8")).toBe("original prompt body");
      const raw = db.loadLatestGoalContract(saved.goal_contract_id);
      expect(raw?.version).toBe(2);
      const versions = (db as unknown as {
        db: { prepare: (sql: string) => { all: (...args: unknown[]) => Array<{ version: number }> } };
      }).db.prepare(
        `SELECT version FROM goal_contracts WHERE goal_contract_id = ? ORDER BY version`,
      ).all(saved.goal_contract_id);
      expect(versions.map((row) => row.version)).toEqual([1, 2]);
    } finally {
      db.close();
    }
  });

  it("blocks a passing validator when the contract requires an independent review that does not exist", async () => {
    const ws = scratch();
    const db = new StateDb(defaultStateDbPath(ws));
    try {
      const holder = "v64-holder";
      const lease = db.acquireWorkspaceLease({ workspace_id: ws, holder_id: holder });
      const session = db.createMsoSession({
        workspace_id: ws,
        fencing_token: lease.fencing_token,
        holder_id: holder,
        goal_contract_id: "gc-review",
        work_id: "work-review",
      });
      for (const to of ["LOADING_GOALS", "ANALYZING", "DECOMPOSING", "DELEGATING", "WAITING_AGENTS", "VALIDATING"] as MsoState[]) {
        db.transitionMso({
          session_id: session.session_id,
          to,
          fencing_token: lease.fencing_token,
          holder_id: holder,
          reason: "test",
        });
      }
      const body: GoalContract = { ...contract("gc-review"), require_independent_review: true };
      const execResult: BackendExecutionResult = {
        kind: "BackendExecutionResult",
        backend_id: "openrouter",
        execution_kind: "api_runtime",
        status: "ok",
        code: "OK",
        message: "done",
        text: "done",
        stdout: "",
        stderr: "",
        exit_code: null,
        duration_ms: 1,
        tokens_in: 3,
        tokens_out: 2,
        cost_usd: null,
        cost_provenance: "reported",
        limitations: [],
      };
      const settled = await settleAuthorizedDelivery({
        db,
        workspace: ws,
        session_id: session.session_id,
        fencing_token: lease.fencing_token,
        holder_id: holder,
        work_id: "work-review",
        contract: body,
        backend_id: "openrouter",
        execution_kind: "api_runtime",
        exec: execResult,
        write: () => {},
        commands: [{ id: "test", argv: ["npm", "test"], cwd: ws }],
        run_validator: async () => validatorResult(true),
        execute_repair: async () => {
          throw new Error("independent review must not be repaired by the same executor");
        },
        record_ledger: () => ({ entry_id: "ledger-1" }),
      });
      expect(settled.delivery).toBe("BLOCKED");
      expect(settled.mso_state).toBe("BLOCKED");
      expect(settled.repair_attempts).toBe(0);
    } finally {
      db.close();
    }
  });
});
