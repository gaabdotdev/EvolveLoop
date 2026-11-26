import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StateDb, defaultStateDbPath } from "../../src/v3/state-db/store.js";
import { startAuthorizedExecution } from "../../src/v3/evolve-shell/shell-start-execution.js";
import {
  deriveDeliveryStatus,
  deliveryStatusColor,
} from "../../src/cli/tui/delivery-status.js";
import { buildDeliveryCardView } from "../../src/cli/tui/delivery-card-view.js";
import type { ModelProvider } from "../../src/v3/model-providers/types.js";
import type {
  AdapterHealth,
  AdapterInvokeRequest,
  CircuitAgentAdapter,
  NormalizedAdapterResult,
} from "../../src/v3/circuit/adapter-types.js";

const tempDirs: string[] = [];
function makeWorkspaceWithConfirmedContract(): string {
  const ws = mkdtempSync(join(tmpdir(), "evolveloop-m01-int-"));
  tempDirs.push(ws);
  const db = new StateDb(defaultStateDbPath(ws));
  try {
    db.saveGoalContract(
      {
        kind: "GoalContract",
        goal_contract_id: "gc-m01-test",
        version: 1,
        objective: "Execute M01 vertical slice verification",
        scope: ["orchestrator/src/"],
        constraints: ["Stay in workspace"],
        criteria: [{ id: "c1", description: "All checks pass", mandatory: true, verification: { kind: "manual" } }],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any,
      {
        validated: true,
        mso_confirmed: true,
        skip_structural: true,
      },
    );
  } finally {
    db.close();
  }
  return ws;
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

describe("M01 Integration — Shell Routing, Work Isolation & Consent", () => {
  it("executes via NativeAgentRuntime without any external CLI when native_provider is configured", async () => {
    const ws = makeWorkspaceWithConfirmedContract();
    const provider: ModelProvider = {
      provider_id: "native-test-provider",
      locality: "local",
      async healthCheck() {
        return {
          kind: "ModelHealth",
          provider_id: "native-test-provider",
          ok: true,
          code: "OK",
          message: "ready",
          checked_at: new Date().toISOString(),
          limitations: [],
        };
      },
      async invoke() {
        return {
          kind: "ModelInvokeResult",
          provider_id: "native-test-provider",
          status: "ok",
          code: "OK",
          message: "ok",
          text: JSON.stringify({
            type: "final_answer",
            thought: "Complete",
            answer: "Objective implemented natively",
          }),
          tokens_in: 42,
          tokens_out: 18,
          cost_provenance: "UNAVAILABLE",
          limitations: [],
        };
      },
    };

    const logs: string[] = [];
    const res = await startAuthorizedExecution({
      workspace: ws,
      write: (l) => logs.push(l),
      native_provider: provider,
      external_adapters: [],
    });

    expect(res.started).toBe(true);
    expect(res.executor_id).toBe("native_agent_runtime");
    expect(res.executor_kind).toBe("native_runtime");
    expect(res.adapter_status).toBe("ok");
    expect(res.mso_state).toBe("BLOCKED");
    expect(res.work_terminated).toBe(false);
  });

  it("never invokes detected external adapter without consent", async () => {
    const ws = makeWorkspaceWithConfirmedContract();
    let invokeCount = 0;
    const unconsentedAdapter: CircuitAgentAdapter = {
      adapter_id: "cursor",
      async healthCheck(): Promise<AdapterHealth> {
        return {
          kind: "AdapterHealth",
          adapter_id: "cursor",
          ok: true,
          code: "OK_NEEDS_CONSENT",
          message: "detected on PATH",
          cli_path: "/usr/bin/cursor-agent",
          checked_at: new Date().toISOString(),
          limitations: [],
        };
      },
      async invoke(): Promise<NormalizedAdapterResult> {
        invokeCount++;
        throw new Error("MUST_NOT_INVOKE_WITHOUT_CONSENT");
      },
      cancel() {
        return { signalled: false, reason: "n/a" };
      },
      normalizeResult(r) {
        return {
          kind: "NormalizedAdapterResult",
          adapter_id: "cursor",
          status: "failed",
          code: r.code,
          message: r.stderr,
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

    const res = await startAuthorizedExecution({
      workspace: ws,
      write: () => {},
      external_adapters: [{ adapter: unconsentedAdapter, consented: false, binary_available: true }],
    });

    expect(invokeCount).toBe(0);
    expect(res.started).toBe(false);
    expect(res.adapter_status).toBe("CONSENT_REQUIRED");
    expect(res.mso_state).toBe("BLOCKED");
    expect(res.work_terminated).toBe(false);
  });

  it("does not terminate Master Work when adapter returns EXIT_NONZERO (e.g. quota ActionRequiredError)", async () => {
    const ws = makeWorkspaceWithConfirmedContract();
    const failingAdapter: CircuitAgentAdapter = {
      adapter_id: "cursor",
      async healthCheck(): Promise<AdapterHealth> {
        return {
          kind: "AdapterHealth",
          adapter_id: "cursor",
          ok: true,
          code: "OK",
          message: "ready",
          cli_path: "/usr/bin/cursor-agent",
          checked_at: new Date().toISOString(),
          limitations: [],
        };
      },
      async invoke(_req: AdapterInvokeRequest): Promise<NormalizedAdapterResult> {
        return {
          kind: "NormalizedAdapterResult",
          adapter_id: "cursor",
          status: "failed",
          code: "EXIT_NONZERO",
          message: "ActionRequiredError: You've hit your usage limit",
          exit_code: 1,
          stdout: "",
          stderr: "ActionRequiredError: You've hit your usage limit",
          duration_ms: 1200,
          tokens_in: null,
          tokens_out: null,
          cost_usd: null,
          cost_provenance: "UNAVAILABLE",
          limitations: [],
        };
      },
      cancel() {
        return { signalled: false, reason: "n/a" };
      },
      normalizeResult(r) {
        return {
          kind: "NormalizedAdapterResult",
          adapter_id: "cursor",
          status: "failed",
          code: r.code,
          message: r.stderr,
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

    const res = await startAuthorizedExecution({
      workspace: ws,
      write: () => {},
      external_adapters: [{ adapter: failingAdapter, consented: true, binary_available: true }],
    });

    expect(res.started).toBe(true);
    expect(res.adapter_status).toBe("failed");
    expect(res.diagnostic?.symptom_code).toBe("EXIT_NONZERO");
    expect(res.diagnostic?.root_cause_code).toBe("RATE_LIMITED");
    expect(res.diagnostic?.work_terminated).toBe(false);
    expect(res.work_terminated).toBe(false);
    expect(res.recoverable).toBe(true);
    expect(res.mso_state).toBe("BLOCKED");
  });

  it("does not convert process timeout into global Work termination", async () => {
    const ws = makeWorkspaceWithConfirmedContract();
    const timingOutAdapter: CircuitAgentAdapter = {
      adapter_id: "cursor",
      async healthCheck(): Promise<AdapterHealth> {
        return {
          kind: "AdapterHealth",
          adapter_id: "cursor",
          ok: true,
          code: "OK",
          message: "ready",
          cli_path: "/usr/bin/cursor-agent",
          checked_at: new Date().toISOString(),
          limitations: [],
        };
      },
      async invoke(): Promise<NormalizedAdapterResult> {
        return {
          kind: "NormalizedAdapterResult",
          adapter_id: "cursor",
          status: "timeout",
          code: "TIMEOUT",
          message: "Attempt timed out after 5000ms",
          exit_code: null,
          stdout: "",
          stderr: "Attempt timed out",
          duration_ms: 5000,
          tokens_in: null,
          tokens_out: null,
          cost_usd: null,
          cost_provenance: "UNAVAILABLE",
          limitations: [],
        };
      },
      cancel() {
        return { signalled: false, reason: "n/a" };
      },
      normalizeResult(r) {
        return {
          kind: "NormalizedAdapterResult",
          adapter_id: "cursor",
          status: "timeout",
          code: r.code,
          message: r.stderr,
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

    const res = await startAuthorizedExecution({
      workspace: ws,
      write: () => {},
      external_adapters: [{ adapter: timingOutAdapter, consented: true, binary_available: true }],
    });

    expect(res.diagnostic?.root_cause_code).toBe("TIMEOUT");
    expect(res.work_terminated).toBe(false);
    expect(res.recoverable).toBe(true);
    expect(res.mso_state).toBe("BLOCKED");
  });

  it("forbids silent fallback from unconsented preferred external adapter to native_provider", async () => {
    const ws = makeWorkspaceWithConfirmedContract();
    const provider: ModelProvider = {
      provider_id: "native-test-provider",
      locality: "local",
      async healthCheck() {
        return {
          kind: "ModelHealth",
          provider_id: "native-test-provider",
          ok: true,
          code: "OK",
          message: "ready",
          checked_at: new Date().toISOString(),
          limitations: [],
        };
      },
      async invoke() {
        throw new Error("MUST_NOT_SILENTLY_FALLBACK");
      },
    };
    const unconsentedCursor: CircuitAgentAdapter = {
      adapter_id: "cursor",
      async healthCheck(): Promise<AdapterHealth> {
        return {
          kind: "AdapterHealth",
          adapter_id: "cursor",
          ok: true,
          code: "OK_NEEDS_CONSENT",
          message: "detected",
          cli_path: "/usr/bin/cursor-agent",
          checked_at: new Date().toISOString(),
          limitations: [],
        };
      },
      async invoke(): Promise<NormalizedAdapterResult> {
        throw new Error("MUST_NOT_INVOKE");
      },
      cancel() {
        return { signalled: false, reason: "n/a" };
      },
      normalizeResult(r) {
        return {
          kind: "NormalizedAdapterResult",
          adapter_id: "cursor",
          status: "failed",
          code: r.code,
          message: r.stderr,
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

    const res = await startAuthorizedExecution({
      workspace: ws,
      write: () => {},
      preferred_executor: "cursor",
      native_provider: provider,
      external_adapters: [{ adapter: unconsentedCursor, consented: false, binary_available: true }],
    });

    expect(res.started).toBe(false);
    expect(res.adapter_status).toBe("CONSENT_REQUIRED");
    expect(res.resolution?.fallback_used).toBe(false);
    expect(res.mso_state).toBe("BLOCKED");
  });

  it("propagates TIMEOUT/EXIT_NONZERO diagnostic to DeliveryCard with error color and real reason/stderr", async () => {
    const ws = makeWorkspaceWithConfirmedContract();
    const timingOutAdapter: CircuitAgentAdapter = {
      adapter_id: "cursor",
      async healthCheck(): Promise<AdapterHealth> {
        return {
          kind: "AdapterHealth",
          adapter_id: "cursor",
          ok: true,
          code: "OK",
          message: "ready",
          cli_path: "/usr/bin/cursor-agent",
          checked_at: new Date().toISOString(),
          limitations: [],
        };
      },
      async invoke(): Promise<NormalizedAdapterResult> {
        return {
          kind: "NormalizedAdapterResult",
          adapter_id: "cursor",
          status: "timeout",
          code: "TIMEOUT",
          message: "cursor-agent timed out after 180000ms\nstderr: waiting for auth token",
          exit_code: 124,
          stdout: "",
          stderr: "cursor-agent timed out after 180000ms\nstderr: waiting for auth token",
          duration_ms: 180_000,
          tokens_in: null,
          tokens_out: null,
          cost_usd: null,
          cost_provenance: "UNAVAILABLE",
          limitations: [],
        };
      },
      cancel() {
        return { signalled: false, reason: "n/a" };
      },
      normalizeResult(r) {
        return {
          kind: "NormalizedAdapterResult",
          adapter_id: "cursor",
          status: "timeout",
          code: r.code,
          message: r.stderr,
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

    const res = await startAuthorizedExecution({
      workspace: ws,
      write: () => {},
      external_adapters: [{ adapter: timingOutAdapter, consented: true, binary_available: true }],
    });

    expect(res.mso_state).toBe("BLOCKED");
    const status = deriveDeliveryStatus({
      kick_started: res.started,
      mso_state: res.mso_state,
      adapter_status: res.adapter_status,
      message_pt: res.message_pt,
    });
    expect(status).not.toBe("PASS");
    expect(status).not.toBe("UNVERIFIED");
    expect(["BLOCKED", "FAILED"]).toContain(status);
    expect(deliveryStatusColor(status)).not.toBe("green");

    const card = buildDeliveryCardView({
      status,
      diff_stat: "(sem alterações)",
      executor_id: res.executor_id,
      executor_kind: res.executor_kind,
      diagnostic_reason: res.diagnostic_reason,
      diagnostic_detail: res.diagnostic_detail,
    });
    expect(card.title).not.toContain("Processo terminou");
    expect(card.executor_line).toContain("cursor");
    expect(card.reason_line).toContain("TIMEOUT");
    expect(card.reason_line).toContain("exit 124");
    expect(card.detail_lines?.join("\n")).toContain("waiting for auth token");
  });
});
