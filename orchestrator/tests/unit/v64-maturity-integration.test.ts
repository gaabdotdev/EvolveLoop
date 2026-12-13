/**
 * Maturity-gate integration checks that do not call a paid provider.
 * Live Ollama and Docker success are recorded outside this file.
 */
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { campaignIsolationEnv } from "../../src/config/campaign-env.js";
import { resolveProfilePath } from "../../src/config/profile.js";
import { resolveAgentHandlesPreference } from "../../src/v3/agent-handles/preference.js";
import type { BackendExecutionResult } from "../../src/v3/backends/types.js";
import { ExecutionEventLog, sharedExecutionEventLog } from "../../src/v3/command-center/execution-events.js";
import { appendLoopEvent } from "../../src/v3/closed-loop/history.js";
import { workspaceNativeTools } from "../../src/v3/closed-loop/native-tools.js";
import { runNativeToolLoop } from "../../src/v3/closed-loop/tool-loop.js";
import { dispatchAiVerifier, parseVerifierVerdict } from "../../src/v3/closed-loop/verifier.js";
import { createEvolveDaemon, createEvolveDaemonClient } from "../../src/v3/daemon/index.js";
import { OllamaModelProvider } from "../../src/v3/model-providers/ollama.js";
import { ALWAYS_ON_CAP, composeTeam, type SpecialistL0 } from "../../src/v3/specialists/index.js";
import { scheduleSpecialistTeam } from "../../src/v3/specialists/bind-team.js";
import {
  GlobalTokenEconomyGateway,
  HierarchicalBudgetPool,
  HybridModelRouter,
  type ModelCandidate,
} from "../../src/v3/token-economy/v62/index.js";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function profile(id: string): SpecialistL0 {
  return {
    id,
    name: id,
    division: "engineering",
    description: "worker",
    tags: [],
    source_path: id,
    content_hash: id,
    origin: "vendored",
    status: "active",
    warnings: [],
  };
}

function result(text: string, toolCalls?: BackendExecutionResult["tool_calls"]): BackendExecutionResult {
  return {
    kind: "BackendExecutionResult",
    backend_id: "openrouter",
    execution_kind: "api_runtime",
    status: "ok",
    code: "OK",
    message: "ok",
    text,
    stdout: "",
    stderr: "",
    exit_code: null,
    duration_ms: 1,
    tokens_in: 8,
    tokens_out: 3,
    cost_usd: null,
    cost_provenance: "reported",
    limitations: [],
    ...(toolCalls ? { tool_calls: toolCalls } : {}),
  };
}

describe("maturity gate pieces", () => {
  it("keeps the always-on cap at three even when the caller asks for nine", () => {
    expect(ALWAYS_ON_CAP).toBe(3);
    const catalog = ["one", "two", "three", "four", "five"].map(profile);
    const plan = composeTeam({
      objective: "ship the feature with extra people",
      catalog,
      max_members: 9,
      preset: {
        slug: "demo",
        title: "Demo",
        summary: "",
        missing_slugs: [],
        groups: [
          { group: "core", activation: "always", agents: ["one", "two", "three", "four", "five"] },
          { group: "later", activation: "on-demand", agents: ["five"] },
        ],
      },
    });
    expect(plan.members).toHaveLength(3);
    expect(plan.rejected.filter((row) => row.reason === "over_agentization_cap")).toHaveLength(2);
    expect(plan.rejected.some((row) => row.reason.includes("on-demand"))).toBe(true);
  });

  it("schedules the composed specialists and leaves on-demand agents out", () => {
    const root = tempDir("v64-team-");
    const catalog = ["one", "two", "three", "four"].map(profile);
    const plan = composeTeam({
      objective: "ship the feature",
      catalog,
      preset: {
        slug: "demo",
        title: "Demo",
        summary: "",
        missing_slugs: [],
        groups: [
          { group: "core", activation: "always", agents: ["one", "two", "three", "four"] },
          { group: "later", activation: "on-demand", agents: ["four"] },
        ],
      },
    });
    const scheduled = scheduleSpecialistTeam({
      dataDir: join(root, "data"),
      workId: "work-team",
      goalContractId: "gc-team",
      goalContractVersion: 1,
      plan,
    });
    expect(plan.members.map((member) => member.profile_id)).toEqual(["one", "two", "three"]);
    expect(scheduled.newly_started).toHaveLength(3);
    expect(scheduled.newly_started.join(" ")).not.toContain("four");
  });

  it("parses verifier verdicts and refuses a shared session", async () => {
    const pass = parseVerifierVerdict(
      '{"task_id":"task-001","verdict":"PASS","findings":[],"acceptance_checks":[{"id":"c1","met":true}],"evidence_refs":["diff"],"unsupported_claims":[]}',
      "task-001",
      "verifier-1",
    );
    expect(pass.verdict).toBe("PASS");
    expect(pass.acceptance_checks[0]?.met).toBe(true);
    expect(parseVerifierVerdict("no json", "task-001", "verifier-1").verdict).toBe("INCONCLUSIVE");
    expect(parseVerifierVerdict('{"verdict":"FAIL","findings":["bug"]}', "task-001", "verifier-1").verdict).toBe(
      "FAIL",
    );
    const blocked = await dispatchAiVerifier({
      pkg: {
        task_id: "task-001",
        objective: "add",
        criteria: ["tests pass"],
        diff_excerpt: "",
        test_results: "",
        evidence_refs: [],
        constraints: [],
        worker_session_id: "same",
        verifier_session_id: "same",
      },
      complete: async () => ({ text: '{"verdict":"PASS"}' }),
    });
    expect(blocked.verdict).toBe("INCONCLUSIVE");
    expect(blocked.limitation).toBe("session_not_independent");
    const failed = await dispatchAiVerifier({
      pkg: {
        task_id: "task-001",
        objective: "add",
        criteria: ["tests pass"],
        diff_excerpt: "diff",
        test_results: "exit=1",
        evidence_refs: ["ref"],
        constraints: ["read-only"],
        worker_session_id: "worker",
        verifier_session_id: "verifier",
      },
      complete: async (prompt) => {
        expect(prompt).toContain("read-only");
        expect(prompt).toContain("Do not modify");
        return { text: '{"verdict":"FAIL","findings":["tests failed"]}', model_id: "qwen3:8b", provider_id: "ollama" };
      },
    });
    expect(failed.verdict).toBe("FAIL");
    expect(failed.session_id).toBe("verifier");
  });

  it("protects verification and recovery reserves and does not price unknown cloud calls at zero", async () => {
    const pool = new HierarchicalBudgetPool("run", {
      max_tokens: 1000,
      verification_reserve_ratio: 0.15,
    });
    expect(pool.canSpend(pool.getRunScopeId(), "worker", 900, 0).reason).toMatch(/verification_reserve_protected/);
    expect(pool.canSpend(pool.getRunScopeId(), "verifier", 900, 0).allowed).toBe(true);

    const held = new HierarchicalBudgetPool("run-held", {
      max_tokens: 1000,
      verification_reserve_ratio: 0.15,
      recovery_reserve_ratio: 0.1,
    });
    expect(held.canSpend(held.getRunScopeId(), "worker", 800, 0).reason).toMatch(/recovery_reserve_protected/);
    expect(held.canSpend(held.getRunScopeId(), "recovery", 800, 0).allowed).toBe(true);

    const cloud: ModelCandidate = {
      model_id: "unknown-price",
      provider_id: "openrouter",
      location: "cloud",
      version: "test",
      cost_per_1k_input_usd: 0,
      cost_per_1k_output_usd: 0,
      max_context_tokens: 100_000,
      supported_roles: ["worker"],
      available: true,
      price_known: false,
    };
    const open = new HierarchicalBudgetPool("run-cost", { max_tokens: 100_000, verification_reserve_ratio: 0 });
    const gateway = new GlobalTokenEconomyGateway({
      run_id: "run-cost",
      budget_pool: open,
      router: new HybridModelRouter([cloud]),
      executor: async () => ({
        output: "ok",
        usage: { input_tokens: 10, output_tokens: 4, provenance: "reported" as const },
      }),
    });
    const invoked = await gateway.invoke({
      scope_id: open.getRunScopeId(),
      role: "worker",
      category: "simple_edit",
      local_first: false,
      bypass_cache: true,
      items: [{ id: "g", kind: "goal", level: "L0", trust: "authoritative", content: "hi" }],
    });
    expect(invoked.ok).toBe(true);
    expect(invoked.ledger_entry?.cost_usd).toBeNull();
    expect(invoked.ledger_entry?.cost_class).toBe("unknown");

    const capped = new HierarchicalBudgetPool("run-cap", {
      max_tokens: 100_000,
      max_cost_usd: 1,
      verification_reserve_ratio: 0,
    });
    const blocked = new GlobalTokenEconomyGateway({
      run_id: "run-cap",
      budget_pool: capped,
      router: new HybridModelRouter([cloud]),
      executor: async () => ({ output: "should-not-run" }),
    });
    const denied = await blocked.invoke({
      scope_id: capped.getRunScopeId(),
      role: "worker",
      category: "simple_edit",
      local_first: false,
      bypass_cache: true,
      items: [{ id: "g", kind: "goal", level: "L0", trust: "authoritative", content: "hi" }],
    });
    expect(denied.ok).toBe(false);
    expect(denied.block_reason).toMatch(/cost_budget_exceeded/);
  });

  it("executes fs tools inside the workspace and rejects shell binaries before Docker", async () => {
    const ws = tempDir("v64-native-");
    writeFileSync(join(ws, "note.txt"), "hello-from-disk\n");
    const tools = workspaceNativeTools();
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    expect(await byName.get("fs.read")!.execute({ path: "note.txt" }, { workspace: ws })).toContain("hello-from-disk");
    expect(await byName.get("fs.read")!.execute({ path: "../note.txt" }, { workspace: ws })).toMatch(/rejected/);
    expect(await byName.get("fs.read")!.execute({ path: ".env" }, { workspace: ws })).toMatch(/rejected/);
    expect(await byName.get("fs.write")!.execute({ path: "out.txt", content: "written\n" }, { workspace: ws })).toMatch(
      /wrote/,
    );
    expect(readFileSync(join(ws, "out.txt"), "utf8")).toBe("written\n");
    expect(
      await byName.get("fs.patch")!.execute(
        { path: "out.txt", old_text: "written", new_text: "patched" },
        { workspace: ws },
      ),
    ).toMatch(/patched/);
    const shell = await byName.get("shell.exec")!.execute({ argv: ["bash", "-c", "touch pwned"] }, { workspace: ws });
    expect(shell).toMatch(/rejected/);
    expect(await byName.get("git.status")!.execute({}, { workspace: ws })).toContain("exit_code");

    let turn = 0;
    const loop = await runNativeToolLoop({
      request: { work_id: "w", task_id: "t", prompt: "edit", workspace_path: ws },
      complete: async () => {
        turn += 1;
        if (turn === 1) {
          return result("calling", [{ id: "c1", name: "fs.write", arguments_raw: '{"path":"secret.txt","content":"no"}' }]);
        }
        return result("done");
      },
      tools,
      workspace: ws,
      model_id: "stub",
      provider_id: "openrouter",
      authority: {
        workspaceRoot: ws,
        allowShell: false,
        allowWrite: false,
        allowNetwork: false,
        confirmed: true,
      },
    });
    expect(loop.tool_trace[0]?.status).toBe("rejected");
    expect(loop.text).toBe("done");
  });

  it("assigns a fresh sequence when two log instances append", () => {
    const root = tempDir("v64-events-");
    const path = join(root, "events.jsonl");
    const first = new ExecutionEventLog(path);
    const second = new ExecutionEventLog(path);
    expect(first.append({ type: "run.started", summary: "one" }).status).toBe("appended");
    expect(second.append({ type: "run.started", summary: "two" }).status).toBe("appended");
    expect(first.append({ type: "run.started", summary: "three" }).status).toBe("appended");
    const sequences = first.replay(0).map((event) => event.sequence);
    expect(sequences).toEqual([1, 2, 3]);
    expect(new Set(sequences).size).toBe(3);
  });

  it("publishes a loop event through the shared log", async () => {
    const root = tempDir("v64-live-");
    const log = sharedExecutionEventLog(join(root, ".evolveloop", "execution-events.jsonl"));
    const seen: string[] = [];
    log.onAppend((event) => seen.push(event.summary));
    const daemon = createEvolveDaemon({
      sock_path: join(root, ".evolveloop", "runtime.sock"),
      event_log: log,
    });
    await daemon.start();
    try {
      appendLoopEvent(root, { type: "task.started", summary: "loop event" });
      expect(seen).toContain("loop event");
      expect(log.replay(0).some((event) => event.summary === "loop event")).toBe(true);
    } finally {
      await daemon.stop();
    }
  });

  it("starts an executor, rejects a duplicate run, and reconciles a dead run as interrupted", async () => {
    const root = tempDir("v64-runtime-");
    const sock = join(root, "runtime.sock");
    const log = new ExecutionEventLog(join(root, "events.jsonl"));
    let release: (value: { status: "completed"; summary: string }) => void = () => {};
    const gate = new Promise<{ status: "completed"; summary: string }>((resolve) => {
      release = resolve;
    });
    const daemon = createEvolveDaemon({
      sock_path: sock,
      event_log: log,
      executor: () => gate,
    });
    await daemon.start();
    const client = createEvolveDaemonClient(sock);
    await client.connect();
    expect((await client.request({ type: "run_start", run_id: "run-a" })).type).toBe("run_started");
    expect((await client.request({ type: "run_start", run_id: "run-a" })).type).toBe("error");
    expect(daemon.activeRuns().map((run) => run.run_id)).toEqual(["run-a"]);
    release({ status: "completed", summary: "executor finished run-a" });
    const deadline = Date.now() + 1000;
    while (daemon.activeRuns().length > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(daemon.activeRuns()).toEqual([]);
    expect(log.replay(0).some((event) => event.type === "run.completed")).toBe(true);
    await client.disconnect();
    await daemon.stop();

    const restarted = createEvolveDaemon({
      sock_path: sock,
      event_log: log,
      executor: async () => ({ status: "completed", summary: "not this one" }),
    });
    writeFileSync(
      join(root, "runtime-runs.json"),
      JSON.stringify({
        runs: [{ run_id: "run-dead", started_at: "2026-01-01T00:00:00.000Z", owner_client_id: null, status: "running" }],
      }),
    );
    await restarted.start();
    try {
      expect(restarted.activeRuns()).toEqual([]);
      expect(log.replay(0).some((event) => event.type === "runtime.recovered" && event.run_id === "run-dead")).toBe(
        true,
      );
      const persisted = JSON.parse(readFileSync(join(root, "runtime-runs.json"), "utf8")) as {
        runs: Array<{ run_id: string; status: string }>;
      };
      expect(persisted.runs.find((run) => run.run_id === "run-dead")?.status).toBe("interrupted");
    } finally {
      await restarted.stop();
    }
  });

  it("sends think:false to Ollama generate", async () => {
    const original = globalThis.fetch;
    const bodies: string[] = [];
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.endsWith("/api/tags")) {
        return new Response(JSON.stringify({ models: [{ name: "qwen3:8b" }] }), { status: 200 });
      }
      bodies.push(String(init?.body ?? ""));
      return new Response(JSON.stringify({ response: "pong", prompt_eval_count: 3, eval_count: 1 }), { status: 200 });
    }) as typeof fetch;
    try {
      const provider = new OllamaModelProvider({ baseUrl: "http://127.0.0.1:9", model: "qwen3:8b" });
      const invoked = await provider.invoke({ prompt: "Reply with the single word pong.", model: "qwen3:8b" });
      expect(invoked.status).toBe("ok");
      expect(invoked.text).toBe("pong");
      expect(invoked.tokens_in).toBe(3);
      expect(JSON.parse(bodies[0] ?? "{}")).toMatchObject({ think: false, model: "qwen3:8b" });
    } finally {
      globalThis.fetch = original;
    }
  });

  it("isolates profile and handles for two roots without writing the host profile", () => {
    const saved = {
      AGENTS_ROOT: process.env.AGENTS_ROOT,
      EVOLVELOOP_PROFILE_PATH: process.env.EVOLVELOOP_PROFILE_PATH,
      MEGABRAIN_PROFILE_PATH: process.env.MEGABRAIN_PROFILE_PATH,
      EVOLVELOOP_AGENT_HANDLES: process.env.EVOLVELOOP_AGENT_HANDLES,
    };
    const restore = (key: keyof typeof saved) => {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    };
    try {
      const left = tempDir("v64-env-a-");
      const right = tempDir("v64-env-b-");
      mkdirSync(join(left, "profiles"), { recursive: true });
      mkdirSync(join(right, "profiles"), { recursive: true });
      writeFileSync(join(left, "profiles", "default.yaml"), "id: left\n");
      writeFileSync(join(right, "profiles", "default.yaml"), "id: right\n");
      delete process.env.EVOLVELOOP_PROFILE_PATH;
      delete process.env.MEGABRAIN_PROFILE_PATH;
      delete process.env.EVOLVELOOP_AGENT_HANDLES;
      process.env.AGENTS_ROOT = left;
      expect(resolveProfilePath()).toBe(join(left, "profiles", "default.yaml"));
      process.env.AGENTS_ROOT = right;
      expect(resolveProfilePath()).toBe(join(right, "profiles", "default.yaml"));

      const repo = fileURLToPath(new URL("../../..", import.meta.url));
      const isolated = campaignIsolationEnv(repo);
      for (const [key, value] of Object.entries(isolated)) process.env[key] = value;
      expect(resolveProfilePath()).toBe(isolated.EVOLVELOOP_PROFILE_PATH);
      expect(resolveAgentHandlesPreference().enabled).toBe(false);
      expect(resolveAgentHandlesPreference().source).toBe("env");
      mkdirSync(join(left, ".evolveloop"), { recursive: true });
      writeFileSync(join(left, ".evolveloop", "config.yaml"), "agent_handles:\n  enabled: true\n");
      delete process.env.EVOLVELOOP_AGENT_HANDLES;
      expect(resolveAgentHandlesPreference({ workspace: left }).enabled).toBe(true);
      expect(resolveAgentHandlesPreference({ workspace: right }).enabled).toBe(false);
    } finally {
      restore("AGENTS_ROOT");
      restore("EVOLVELOOP_PROFILE_PATH");
      restore("MEGABRAIN_PROFILE_PATH");
      restore("EVOLVELOOP_AGENT_HANDLES");
    }
  });
});
