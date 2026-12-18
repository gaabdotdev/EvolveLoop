import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  getOrCreateSession,
  requestModeTransition,
  setAutonomyProfile,
  setExecutionState,
} from "../../src/v65/mode-controller.js";
import { updateBrief, getOrCreateBrief } from "../../src/v65/build-brief/store.js";
import { provenanced } from "../../src/v65/build-brief/schema.js";
import { assertProfileChangeAllowed } from "../../src/v65/autonomy/profiles.js";
import { executeChatTool } from "../../src/v65/chat/tools.js";
import { processChatTurn } from "../../src/v65/chat/runtime.js";
import { startBuild } from "../../src/v65/build-runtime/runtime.js";
import { recordTaskEvidence, evidenceForExecution } from "../../src/v65/evidence/center.js";
import { recordAgentClaim, queryFacts, learnFromVerifiedEvidence } from "../../src/v65/project-context/engine.js";
import { assessSessionRestore, loadChatHistory, writeCheckpoint } from "../../src/v65/session/continuity.js";
import { assessTaskComplexity, recordTokenUsage } from "../../src/v65/routing/complexity.js";
import { pauseBuild, resumeBuild, stopBuild } from "../../src/v65/build-runtime/control.js";

const dirs: string[] = [];

function ws(): string {
  const d = mkdtempSync(join(tmpdir(), "v65-"));
  dirs.push(d);
  return d;
}

afterEach(() => {
  while (dirs.length) {
    const d = dirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

function seedReadyBrief(workspace: string): void {
  getOrCreateBrief(workspace, { name: "StockFlow", objective: "Gestão de estoque" });
  updateBrief(workspace, {
    architecture: {
      backend: provenanced("Node.js", "decision_approved"),
    },
    acceptance_criteria: [
      {
        id: "AC1",
        description: "CRUD funcional",
        mandatory: true,
        status: "confirmed",
      },
    ],
    outstanding_questions: [],
    decisions: [
      {
        id: "D1",
        statement: "API REST",
        status: "confirmed",
        provenance: "decision_approved",
        updated_at: new Date().toISOString(),
      },
    ],
  });
}

describe("V6.5 Mode Controller + Chat/Build", () => {
  it("Gate A: chat persists history and does not claim file mutation tools", () => {
    const workspace = ws();
    const turn = processChatTurn({
      workspace,
      userMessage: "Quero um sistema de estoque",
      assistantMessage: "Vamos definir requisitos.",
      toolCalls: [{ name: "update_build_brief", arguments: { patch: { project: { objective: "Gestão de estoque", name: "StockFlow" } } } }],
    });
    expect(turn.mode).toBe("CHAT");
    expect(loadChatHistory(workspace).some((m) => m.role === "user")).toBe(true);
    const denied = executeChatTool(workspace, {
      name: "shell.execute",
      arguments: { cmd: "rm -rf /" },
    });
    expect(denied.ok).toBe(false);
  });

  it("Gate B: model can request BUILD when brief ready; blocked on critical questions", () => {
    const workspace = ws();
    seedReadyBrief(workspace);
    const ok = requestModeTransition(
      workspace,
      {
        target: "BUILD",
        reason: "user asked to implement",
        requested_by: "model",
      },
      { operatorConfirmed: true },
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.to).toBe("BUILD");
      expect(ok.frozen_brief_version).toBeGreaterThanOrEqual(1);
    }

    const workspace2 = ws();
    getOrCreateBrief(workspace2, { name: "X", objective: "App" });
    updateBrief(workspace2, {
      outstanding_questions: ["Qual base de dados vamos usar?"],
    });
    const blocked = requestModeTransition(
      workspace2,
      { target: "BUILD", reason: "premature", requested_by: "model" },
      { operatorConfirmed: true },
    );
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.code).toBe("outstanding_questions");
  });

  it("Gate B: BUILD→CHAT preserves execution state", () => {
    const workspace = ws();
    seedReadyBrief(workspace);
    requestModeTransition(
      workspace,
      { target: "BUILD", reason: "go", requested_by: "user" },
      { operatorConfirmed: true },
    );
    setExecutionState(workspace, "RUNNING");
    const back = requestModeTransition(
      workspace,
      { target: "CHAT", reason: "discuss", requested_by: "user" },
      { operatorConfirmed: true },
    );
    expect(back.ok).toBe(true);
    const session = getOrCreateSession(workspace);
    expect(session.interaction_mode).toBe("CHAT");
    expect(session.execution_state).toBe("RUNNING");
  });

  it("Gate C: startBuild freezes brief and records execution id", async () => {
    const workspace = ws();
    seedReadyBrief(workspace);
    const result = await startBuild({
      workspace,
      requested_by: "user",
      execute: async (args) => ({
        status: "accepted",
        execution_id: args.execution_id,
        message: "DELIVERY_ACCEPTED",
        verified: true,
        accepted: true,
        files_changed: ["src/app.ts"],
        evidence_ids: ["ev-1"],
      }),
    });
    expect(result.ok).toBe(true);
    expect(result.brief_version).toBeGreaterThanOrEqual(1);
    expect(result.outcome?.accepted).toBe(true);
    const ev = evidenceForExecution(workspace, result.execution_id!);
    expect(ev[0]?.status).toBe("ACCEPTED");
  });

  it("Gate D: model cannot escalate autonomy; SUPERVISED blocks model handoff", () => {
    expect(() => assertProfileChangeAllowed("model")).toThrow(/AUTONOMY_ESCALATION/);
    const workspace = ws();
    setAutonomyProfile(workspace, "SUPERVISED", "user");
    seedReadyBrief(workspace);
    const denied = requestModeTransition(workspace, {
      target: "BUILD",
      reason: "model tries",
      requested_by: "model",
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.code).toBe("permission_denied");
  });

  it("Gate E: checkpoint + restore assessment", () => {
    const workspace = ws();
    seedReadyBrief(workspace);
    requestModeTransition(
      workspace,
      { target: "BUILD", reason: "go", requested_by: "user" },
      { operatorConfirmed: true },
    );
    setExecutionState(workspace, "RUNNING");
    const cp = writeCheckpoint(workspace);
    expect(cp.checkpoint_id).toMatch(/^cp-/);
    const assessment = assessSessionRestore(workspace);
    expect(assessment.ok).toBe(true);
    if (assessment.ok) {
      expect(assessment.interrupted).toBe(true);
      expect(assessment.options).toContain("inspect");
    }
  });

  it("Gate F/G: evidence REJECTED without proof; LEARN ignores agent_claim promotion", () => {
    const workspace = ws();
    const rejected = recordTaskEvidence(workspace, {
      task_id: "T1",
      execution_id: "E1",
      status: "ACCEPTED",
      files_changed: [],
      tests: [],
      commands: [],
      evidence_ids: [],
      provenance: ["agent_claim"],
    });
    expect(rejected.status).toBe("REJECTED");

    recordAgentClaim(workspace, "Agent says auth is done", "feature");
    const claims = queryFacts(workspace, { provenance: "agent_claim" });
    expect(claims.length).toBe(1);
    learnFromVerifiedEvidence(
      workspace,
      [{ category: "feature", statement: "Auth verified by tests", status: "done" }],
      "E1",
    );
    const verified = queryFacts(workspace, { provenance: "evidence_validated" });
    expect(verified.some((f) => f.statement.includes("Auth verified"))).toBe(true);
  });

  it("Gate control: pause/resume/stop update execution_state", () => {
    const workspace = ws();
    setExecutionState(workspace, "RUNNING", { execution_id: "e1" });
    expect(pauseBuild(workspace).execution_state).toBe("PAUSED");
    expect(resumeBuild(workspace).execution_state).toMatch(/RUNNING|BLOCKED/);
    expect(stopBuild(workspace).execution_state).toBe("STOPPED");
  });

  it("Smart routing: deterministic preference + token kinds", () => {
    const a = assessTaskComplexity({ objective: "correr typecheck", is_test_only: true });
    expect(a.prefer_deterministic).toBe(true);
    const workspace = ws();
    const b = recordTokenUsage(workspace, {
      input_tokens: 10,
      output_tokens: null,
      input_kind: "reported",
    });
    expect(b.input_kind).toBe("reported");
    expect(b.output_kind).toBe("unavailable");
  });
});
