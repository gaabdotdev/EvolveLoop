import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EXECUTION_DIAGNOSTIC_CODES,
  classifyExecutionDiagnostic,
  diagnoseProcessLiveness,
  redactArgv,
  DefaultExecutionRunner,
} from "../../src/v3/execution-runner/index.js";
import {
  EXECUTOR_CAPABILITY_MATRIX,
  resolveExecutionRuntime,
} from "../../src/v3/runtime-resolver/index.js";
import { CursorCircuitAdapter } from "../../src/v3/circuit/cursor-adapter.js";
import { AntigravityCircuitAdapter } from "../../src/v3/circuit/antigravity-adapter.js";
import type { ModelProvider } from "../../src/v3/model-providers/types.js";
import type { CircuitAgentAdapter, AdapterHealth, NormalizedAdapterResult } from "../../src/v3/circuit/adapter-types.js";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "evolveloop-m01-unit-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try {
      rmSync(d, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
});

function makeMockProvider(ok = true, code = "OK"): ModelProvider {
  return {
    provider_id: "mock-ollama",
    locality: "local",
    async healthCheck() {
      return {
        kind: "ModelHealth",
        provider_id: "mock-ollama",
        ok,
        code,
        message: ok ? "healthy" : `unhealthy:${code}`,
        checked_at: new Date().toISOString(),
        limitations: [],
      };
    },
    async invoke() {
      return {
        kind: "ModelInvokeResult",
        provider_id: "mock-ollama",
        status: "ok",
        code: "OK",
        message: "ok",
        text: JSON.stringify({ type: "final_answer", answer: "done" }),
        tokens_in: 10,
        tokens_out: 5,
        cost_provenance: "UNAVAILABLE",
        limitations: [],
      };
    },
  };
}

function makeMockAdapter(id: string, available = true): CircuitAgentAdapter {
  return {
    adapter_id: id,
    async healthCheck(): Promise<AdapterHealth> {
      return {
        kind: "AdapterHealth",
        adapter_id: id,
        ok: available,
        code: available ? "OK" : "CLI_NOT_AVAILABLE",
        message: available ? `${id} available` : `${id} missing`,
        cli_path: available ? `/usr/bin/${id}` : undefined,
        checked_at: new Date().toISOString(),
        limitations: [],
      };
    },
    async invoke(): Promise<NormalizedAdapterResult> {
      throw new Error("should_not_be_called_in_resolver_test");
    },
    cancel() {
      return { signalled: false, reason: "mock" };
    },
    normalizeResult(r) {
      return {
        kind: "NormalizedAdapterResult",
        adapter_id: id,
        status: r.status === "ok" ? "ok" : "failed",
        code: r.code,
        message: r.stderr || r.stdout,
        exit_code: r.exit_code,
        stdout: r.stdout,
        stderr: r.stderr,
        duration_ms: r.duration_ms,
        tokens_in: null,
        tokens_out: null,
        cost_usd: null,
        cost_provenance: "UNAVAILABLE",
        limitations: [],
      };
    },
  };
}

describe("M01 — Structured Diagnostics & Process Liveness", () => {
  it("exposes all 14 mandatory diagnostic codes", () => {
    const required = [
      "SPAWN_FAILED",
      "EXIT_NONZERO",
      "TIMEOUT",
      "AUTH_FAILED",
      "PROVIDER_UNAVAILABLE",
      "RATE_LIMITED",
      "SANDBOX_DENIED",
      "PERMISSION_DENIED",
      "PROCESS_ORPHANED",
      "OUTPUT_CAPTURE_FAILED",
      "CANCEL_FAILED",
      "CAPABILITY_UNSUPPORTED",
      "VERSION_INCOMPATIBLE",
      "UNKNOWN_FAILURE",
    ];
    for (const c of required) {
      expect(EXECUTION_DIAGNOSTIC_CODES).toContain(c);
    }
  });

  it("treats EXIT_NONZERO as symptom with root_cause_code, never automatic root cause, and never terminates Master Work", () => {
    const quota = classifyExecutionDiagnostic({
      status: "failed",
      exit_code: 1,
      stderr: "ActionRequiredError: You've hit your usage limit",
    });
    expect(quota.symptom_code).toBe("EXIT_NONZERO");
    expect(quota.root_cause_code).toBe("RATE_LIMITED");
    expect(quota.work_terminated).toBe(false);
    expect(quota.recoverable).toBe(true);

    const auth = classifyExecutionDiagnostic({
      status: "failed",
      exit_code: 1,
      stderr: "401 Unauthorized: invalid_api_key",
    });
    expect(auth.symptom_code).toBe("EXIT_NONZERO");
    expect(auth.root_cause_code).toBe("AUTH_FAILED");
    expect(auth.work_terminated).toBe(false);

    const net = classifyExecutionDiagnostic({
      status: "failed",
      exit_code: 1,
      stderr: "connect ECONNREFUSED 127.0.0.1:11434",
    });
    expect(net.symptom_code).toBe("EXIT_NONZERO");
    expect(net.root_cause_code).toBe("PROVIDER_UNAVAILABLE");

    const unknown = classifyExecutionDiagnostic({
      status: "failed",
      exit_code: 2,
      stderr: "some opaque failure",
    });
    expect(unknown.symptom_code).toBe("EXIT_NONZERO");
    expect(unknown.root_cause_code).toBe("UNKNOWN_FAILURE");
    expect(unknown.work_terminated).toBe(false);
  });

  it("classifies operational failures: SPAWN_FAILED, TIMEOUT, SANDBOX_DENIED, PERMISSION_DENIED, PROCESS_ORPHANED, OUTPUT_CAPTURE_FAILED, CANCEL_FAILED, CAPABILITY_UNSUPPORTED, VERSION_INCOMPATIBLE", () => {
    expect(classifyExecutionDiagnostic({ spawn_error: "ENOENT" }).root_cause_code).toBe("SPAWN_FAILED");
    expect(classifyExecutionDiagnostic({ status: "timeout", code: "TIMEOUT" }).root_cause_code).toBe("TIMEOUT");
    expect(classifyExecutionDiagnostic({ sandbox_error: "bwrap missing" }).root_cause_code).toBe("SANDBOX_DENIED");
    expect(classifyExecutionDiagnostic({ stderr: "EACCES: permission denied" }).root_cause_code).toBe("PERMISSION_DENIED");
    expect(classifyExecutionDiagnostic({ orphaned_pids: [1234] }).root_cause_code).toBe("PROCESS_ORPHANED");
    expect(classifyExecutionDiagnostic({ output_capture_error: "disk full" }).root_cause_code).toBe("OUTPUT_CAPTURE_FAILED");
    expect(classifyExecutionDiagnostic({ cancel_error: "still_alive" }).root_cause_code).toBe("CANCEL_FAILED");
    expect(classifyExecutionDiagnostic({ stderr: "CAPABILITY_UNSUPPORTED: pause" }).root_cause_code).toBe("CAPABILITY_UNSUPPORTED");
    expect(classifyExecutionDiagnostic({ stderr: "version incompatible: requires >=2.0" }).root_cause_code).toBe("VERSION_INCOMPATIBLE");
  });

  it("distinguishes process_alive, heartbeat_received, and useful_progress", () => {
    const now = 10_000;
    const heartbeatOnly = diagnoseProcessLiveness({
      process_alive: true,
      heartbeat_received: true,
      last_output_at: null,
      now_ms: now,
      spawned_at_ms: 5_000,
      progress_idle_ms: 30_000,
    });
    expect(heartbeatOnly.process_alive).toBe(true);
    expect(heartbeatOnly.heartbeat_received).toBe(true);
    expect(heartbeatOnly.useful_progress).toBe(false);
    expect(heartbeatOnly.diagnosis).toBe("heartbeat_only_no_output");

    const silentWithinBudget = diagnoseProcessLiveness({
      process_alive: true,
      heartbeat_received: false,
      last_output_at: null,
      now_ms: now,
      spawned_at_ms: 5_000,
      progress_idle_ms: 30_000,
    });
    expect(silentWithinBudget.diagnosis).toBe("alive_silent_within_budget");
  });

  it("redacts secrets in argv", () => {
    const redacted = redactArgv(
      [
        "node",
        "--api-key",
        "sk-1234567890abcdef123456",
        "--token=MY_SECRET_TOKEN",
        "Bearer abcdef123456",
        "SUPERSECRETO_NAO_LOGAR",
      ],
    );
    const joined = redacted.join(" ");
    expect(joined).not.toContain("sk-1234567890abcdef123456");
    expect(joined).not.toContain("MY_SECRET_TOKEN");
    expect(joined).not.toContain("abcdef123456");
    expect(joined).not.toContain("SUPERSECRETO_NAO_LOGAR");
  });
});

describe("M01 — ExecutionRunner Invocation Metadata, Incremental Capture & Dry-Run", () => {
  it("records full invocation metadata, incremental logs on disk, and redacts secrets", async () => {
    const ws = makeTempDir();
    const logDir = join(ws, ".evolveloop", "logs");
    const runner = new DefaultExecutionRunner();
    const chunks: string[] = [];

    const res = await runner.run({
      argv: [
        process.execPath,
        "-e",
        "console.log('hello-m01'); console.error('warn-m01');",
        "--",
        "--api-key",
        "sk-secretvalue1234567890",
      ],
      cwd: ws,
      workspace_root: ws,
      log_dir: logDir,
      run_id: "m01-test-run",
      on_stdout_chunk: (c) => chunks.push(c),
      skip_version_probe: true,
    });

    expect(res.status).toBe("ok");
    expect(res.stdout).toContain("hello-m01");
    expect(res.stderr).toContain("warn-m01");
    expect(chunks.join("")).toContain("hello-m01");
    expect(res.invocation).toBeDefined();
    expect(res.invocation!.executable).toBeTruthy();
    expect(res.invocation!.argv_redacted.join(" ")).not.toContain("sk-secretvalue1234567890");
    expect(res.invocation!.pid).toBeTypeOf("number");
    expect(res.invocation!.pgid).toBeTypeOf("number");
    expect(res.invocation!.timestamps.spawned_at).toBeTruthy();
    expect(res.invocation!.timestamps.first_output_at).toBeTruthy();
    expect(res.invocation!.timestamps.exited_at).toBeTruthy();
    expect(res.invocation!.timestamps.collected_at).toBeTruthy();
    expect(res.invocation!.output_capture.incremental).toBe(true);
    expect(res.invocation!.output_capture.storage_ref).toBe(join(logDir, "m01-test-run"));
    expect(existsSync(join(logDir, "m01-test-run.stdout.log"))).toBe(true);
    expect(readFileSync(join(logDir, "m01-test-run.stdout.log"), "utf-8")).toContain("hello-m01");
    expect(res.invocation!.missing_fields.executable_version).toBe("version_probe_skipped");
  });

  it("explicitly represents missing fields when process produces no output", async () => {
    const ws = makeTempDir();
    const runner = new DefaultExecutionRunner();
    const res = await runner.run({
      argv: [process.execPath, "-e", "process.exit(0)"],
      cwd: ws,
      workspace_root: ws,
      skip_version_probe: true,
    });
    expect(res.status).toBe("ok");
    expect(res.invocation!.timestamps.first_output_at).toBeNull();
    expect(res.invocation!.missing_fields.first_output_at).toBe("process_produced_no_output");
  });

  it("supports dry_run without requiring external executable", async () => {
    const ws = makeTempDir();
    const runner = new DefaultExecutionRunner();
    const res = await runner.run({
      argv: ["nonexistent-external-cli-xyz", "--workspace", ws],
      cwd: ws,
      workspace_root: ws,
      dry_run: true,
    });
    expect(res.status).toBe("ok");
    expect(res.code).toBe("DRY_RUN_OK");
    expect(res.invocation!.termination_reason).toBe("dry_run");
    expect(res.invocation!.missing_fields.pid).toBe("dry_run_no_spawn");
  });
});

describe("M01 — Canonical Runtime/Executor Resolver & Adapter Contracts", () => {
  it("selects NativeAgentRuntime without requiring external CLI", async () => {
    const ws = makeTempDir();
    const res = await resolveExecutionRuntime({
      workspace_root: ws,
      native: { provider: makeMockProvider(true) },
      external_adapters: [{ adapter: makeMockAdapter("cursor", false), consented: false }],
    });
    expect(res.resolved).toBe(true);
    expect(res.selected?.executor_id).toBe("native_agent_runtime");
    expect(res.selected?.kind).toBe("native_runtime");
    expect(res.discarded_alternatives).toHaveLength(1);
    expect(res.discarded_alternatives[0]!.executor_id).toBe("cursor");
  });

  it("never selects detected external adapter without consent", async () => {
    const ws = makeTempDir();
    const res = await resolveExecutionRuntime({
      workspace_root: ws,
      external_adapters: [
        { adapter: makeMockAdapter("cursor", true), binary_available: true, consented: false },
      ],
    });
    expect(res.resolved).toBe(false);
    expect(res.selected).toBeNull();
    expect(res.code).toBe("CONSENT_REQUIRED");
    const cursorEval = res.evaluations.find((e) => e.executor_id === "cursor")!;
    expect(cursorEval.detected).toBe(true);
    expect(cursorEval.consented).toBe(false);
    expect(cursorEval.stage_failed).toBe("consent");
  });

  it("forbids silent fallback when preferred_executor fails", async () => {
    const ws = makeTempDir();
    const res = await resolveExecutionRuntime({
      workspace_root: ws,
      preferred_executor: "cursor",
      native: { provider: makeMockProvider(true) },
      external_adapters: [
        { adapter: makeMockAdapter("cursor", true), binary_available: true, consented: false },
      ],
    });
    expect(res.resolved).toBe(false);
    expect(res.fallback_used).toBe(false);
    expect(res.selection_reason).toContain("Silent fallback is forbidden");
  });

  it("allows explicit opt-in fallback and records it transparently", async () => {
    const ws = makeTempDir();
    const res = await resolveExecutionRuntime({
      workspace_root: ws,
      preferred_executor: "cursor",
      allow_explicit_fallback: true,
      native: { provider: makeMockProvider(true) },
      external_adapters: [
        { adapter: makeMockAdapter("cursor", true), binary_available: true, consented: false },
      ],
    });
    expect(res.resolved).toBe(true);
    expect(res.selected?.executor_id).toBe("native_agent_runtime");
    expect(res.fallback_used).toBe(true);
    expect(res.fallback_reason).toContain("cursor failed at consent");
  });

  it("enforces honest capability matrix and adapter dryRun without external binary", async () => {
    expect(EXECUTOR_CAPABILITY_MATRIX.native_agent_runtime!.pause).toBe(false);
    expect(EXECUTOR_CAPABILITY_MATRIX.native_agent_runtime!.resume).toBe(false);
    expect(EXECUTOR_CAPABILITY_MATRIX.cursor!.pause).toBe(false);
    expect(EXECUTOR_CAPABILITY_MATRIX.cursor!.resume).toBe(false);
    expect(EXECUTOR_CAPABILITY_MATRIX.cursor!.streaming).toBe(false);

    const ws = makeTempDir();
    const cursor = new CursorCircuitAdapter();
    const agy = new AntigravityCircuitAdapter();
    const dryCursor = await cursor.dryRun({
      work_id: "w1",
      task_id: "t1",
      prompt: "test",
      workspace_path: ws,
    });
    const dryAgy = await agy.dryRun({
      work_id: "w1",
      task_id: "t1",
      prompt: "test",
      workspace_path: ws,
    });
    expect(dryCursor.status).toBe("ok");
    expect(dryCursor.code).toBe("DRY_RUN_OK");
    expect(dryAgy.status).toBe("ok");
    expect(dryAgy.code).toBe("DRY_RUN_OK");
  });
});
