/**
 * V5.1 M09A — Governance foundation negative tests.
 * Gate: deny-default, no self-grant, no consent, escalation blocked, policy absent.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  authorizeInvoke,
  assertInvokeAllowed,
  InvokeAuthorityError,
  createDefaultPolicyBundle,
  validateCriticalPolicy,
  InvokeDecisionLog,
  resetDefaultDecisionLog,
  getDefaultDecisionLog,
  checkSubjectConsent,
  mcpConsentGranted,
  NON_GRANTING_SOURCES,
} from "../../src/v3/governance-foundation/index.js";
import { DelegationRegistry } from "../../src/v3/security/delegation.js";
import { agentWorkspaceProfile } from "../../src/v3/security/profiles.js";
import { ApprovalStore } from "../../src/v3/approvals/store.js";
import { ExecutionRunner } from "../../src/v3/execution-runner/runner.js";

const WS = "/tmp/m09a-ws";

function baseReq(
  overrides: Partial<Parameters<typeof authorizeInvoke>[0]> = {},
): Parameters<typeof authorizeInvoke>[0] {
  return {
    identity: { principal_id: "op-1", principal_kind: "operator" },
    work: { work_id: "work-1", task_id: "task-1", attempt_id: "att-1" },
    action: "filesystem.read",
    subject: { kind: "filesystem", id: "fs.read" },
    grant_source: "operator",
    policy: createDefaultPolicyBundle(WS),
    workspace_root: WS,
    ...overrides,
  };
}

describe("V5.1 M09A governance foundation", () => {
  let log: InvokeDecisionLog;

  beforeEach(() => {
    log = new InvokeDecisionLog();
    resetDefaultDecisionLog();
  });

  afterEach(() => {
    resetDefaultDecisionLog();
  });

  describe("critical policy fail-closed", () => {
    it("validateCriticalPolicy rejects missing policy", () => {
      expect(validateCriticalPolicy(undefined).ok).toBe(false);
      expect(validateCriticalPolicy(null).ok).toBe(false);
    });

    it("denies dangerous action when policy absent", () => {
      const d = authorizeInvoke(
        baseReq({ policy: undefined, action: "shell.execute" }),
        { decision_log: log },
      );
      expect(d.verdict).toBe("deny");
      expect(d.reason).toBe("critical_policy_absent");
      expect(d.policy_absent).toBe(true);
    });

    it("denies when secrets default is not deny", () => {
      const bad = createDefaultPolicyBundle(WS);
      // @ts-expect-error intentional invalid policy
      bad.secrets.default = "allow";
      const d = authorizeInvoke(baseReq({ policy: bad, action: "shell.execute" }), {
        decision_log: log,
      });
      expect(d.verdict).toBe("deny");
      expect(d.reason).toContain("critical_policy");
    });
  });

  describe("deny default + identity/context", () => {
    it("denies without principal", () => {
      const d = authorizeInvoke(
        baseReq({
          identity: { principal_id: "", principal_kind: "operator" },
          action: "shell.execute",
        }),
        { decision_log: log },
      );
      expect(d.verdict).toBe("deny");
      expect(d.reason).toBe("identity_principal_required");
    });

    it("denies without work_id / task_id", () => {
      expect(
        authorizeInvoke(
          baseReq({ work: { work_id: "", task_id: "t" }, action: "shell.execute" }),
          { decision_log: log },
        ).reason,
      ).toBe("work_id_required");
      expect(
        authorizeInvoke(
          baseReq({ work: { work_id: "w", task_id: "" }, action: "shell.execute" }),
          { decision_log: log },
        ).reason,
      ).toBe("task_id_required");
    });

    it("denies shell by default (no approval, no allowShell)", () => {
      const d = authorizeInvoke(baseReq({ action: "shell.execute" }), {
        decision_log: log,
      });
      expect(d.verdict).toBe("deny");
      expect(d.reason).toMatch(/shell_denied_default|approval_gate/);
    });

    it("denies network egress without approval", () => {
      const d = authorizeInvoke(baseReq({ action: "network.egress" }), {
        decision_log: log,
      });
      expect(d.verdict).toBe("deny");
      expect(d.reason).toMatch(/approval_gate/);
    });

    it("denies secrets without approval", () => {
      const d = authorizeInvoke(baseReq({ action: "secrets.read" }), {
        decision_log: log,
      });
      expect(d.verdict).toBe("deny");
      expect(d.reason).toMatch(/approval_gate/);
    });

    it("denies filesystem.write by default", () => {
      const d = authorizeInvoke(baseReq({ action: "filesystem.write" }), {
        decision_log: log,
      });
      expect(d.verdict).toBe("deny");
      expect(d.reason).toBe("filesystem_write_denied_default");
    });

    it("denies unknown actions", () => {
      const d = authorizeInvoke(baseReq({ action: "quantum.launch" }), {
        decision_log: log,
      });
      expect(d.verdict).toBe("deny");
      expect(d.reason).toContain("unknown_action_fail_closed");
    });
  });

  describe("subjects cannot self-grant", () => {
    for (const source of NON_GRANTING_SOURCES) {
      it(`denies grant_source=${source}`, () => {
        const d = authorizeInvoke(
          baseReq({
            grant_source: source,
            action: "filesystem.read",
            authority: { allowWrite: true, allowShell: true },
          }),
          { decision_log: log },
        );
        expect(d.verdict).toBe("deny");
        expect(d.reason).toBe(`subject_cannot_self_grant:${source}`);
      });
    }
  });

  describe("adapter / MCP consent", () => {
    it("denies adapter invoke without consent", () => {
      const d = authorizeInvoke(
        baseReq({
          action: "process.spawn",
          subject: { kind: "adapter", id: "cursor" },
          grant_source: "operator",
          consent: { adapter: false },
        }),
        { decision_log: log, env: {} },
      );
      expect(d.verdict).toBe("deny");
      expect(d.reason).toMatch(/adapter_consent/);
    });

    it("denies MCP invoke without consent", () => {
      const d = authorizeInvoke(
        baseReq({
          action: "mcp.invoke",
          subject: { kind: "mcp", id: "filesystem" },
          grant_source: "operator",
          consent: { mcp: false },
          approved: true,
        }),
        { decision_log: log, env: {} },
      );
      expect(d.verdict).toBe("deny");
      expect(d.reason).toMatch(/mcp_consent/);
    });

    it("allows dry-run without consent", () => {
      const c = checkSubjectConsent({
        subject_kind: "adapter",
        dry_run: true,
        env: {},
      });
      expect(c.granted).toBe(true);
    });

    it("mcpConsentGranted defaults false", () => {
      expect(mcpConsentGranted({})).toBe(false);
    });

    it("allows consented adapter process.spawn", () => {
      const d = authorizeInvoke(
        baseReq({
          action: "process.spawn",
          subject: { kind: "adapter", id: "cursor" },
          grant_source: "operator",
          consent: { adapter: true },
        }),
        { decision_log: log },
      );
      expect(d.verdict).toBe("allow");
    });
  });

  describe("restrictive delegation (escalation)", () => {
    it("blocks child expansion beyond parent grant", () => {
      const registry = new DelegationRegistry({
        clock: () => new Date("2026-11-24T12:00:00.000Z"),
      });
      const parent = registry.issue({
        grant_id: "g-parent",
        principal: "agent-parent",
        categories: ["network"],
        scope_paths: ["/tmp/m09a-ws"],
        not_before: "2026-11-24T00:00:00.000Z",
        not_after: "2026-12-24T00:00:00.000Z",
        issued_by: "operator",
      });

      expect(() =>
        registry.issue({
          grant_id: "g-child-escalate",
          principal: "agent-child",
          categories: ["network", "destroy"],
          scope_paths: ["/tmp/m09a-ws"],
          not_before: "2026-11-24T00:00:00.000Z",
          not_after: "2026-12-24T00:00:00.000Z",
          issued_by: "agent-parent",
          parent_grant_id: parent.grant_id,
        }),
      ).toThrow(/EXPANSION_REJECTED|categories_expand/);
    });

    it("denies destroy action when delegation does not cover it", () => {
      const registry = new DelegationRegistry({
        clock: () => new Date("2026-11-24T12:00:00.000Z"),
      });
      registry.issue({
        grant_id: "g-net-only",
        principal: "agent-a",
        categories: ["network"],
        scope_paths: ["/tmp/m09a-ws"],
        not_before: "2026-11-24T00:00:00.000Z",
        not_after: "2026-12-24T00:00:00.000Z",
        issued_by: "operator",
      });

      const d = authorizeInvoke(
        baseReq({
          action: "filesystem.delete",
          subject: { kind: "tool", id: "rm" },
          grant_source: "approval",
          approved: true,
          principal: "agent-a",
          delegation_registry: registry,
          target_path: "/tmp/m09a-ws/x",
          authority: { allowWrite: true },
        }),
        { decision_log: log },
      );
      expect(d.verdict).toBe("deny");
      expect(d.reason).toMatch(/delegation_denied/);
    });
  });

  describe("approval gates + decision log", () => {
    let approvalsDir: string;
    let store: ApprovalStore;

    beforeEach(() => {
      approvalsDir = mkdtempSync(join(tmpdir(), "m09a-apr-"));
      store = new ApprovalStore(approvalsDir);
    });

    afterEach(() => {
      rmSync(approvalsDir, { recursive: true, force: true });
    });

    it("allows secrets.read only with matching approval + require_approval profile", () => {
      const created = store.create({
        work_id: "work-1",
        task_id: "task-1",
        operation: "secrets.read",
        resource: "ANTHROPIC_API_KEY",
        justification: "test",
        risk: "high",
      });
      store.approve(created.approval_id, "operator", "ok");

      const secretsProfile = agentWorkspaceProfile(WS);
      secretsProfile.capabilities = secretsProfile.capabilities.map((g) =>
        g.action === "secrets.read"
          ? { ...g, decision: "require_approval" as const }
          : g,
      );

      const denied = authorizeInvoke(
        baseReq({
          action: "secrets.read",
          resource: "ANTHROPIC_API_KEY",
          subject: { kind: "secrets", id: "proxy" },
          grant_source: "approval",
          profile: secretsProfile,
        }),
        { decision_log: log },
      );
      expect(denied.verdict).toBe("deny");
      expect(denied.reason).toMatch(/approval_gate/);

      const allowed = authorizeInvoke(
        baseReq({
          action: "secrets.read",
          resource: "ANTHROPIC_API_KEY",
          subject: { kind: "secrets", id: "proxy" },
          grant_source: "approval",
          approval_id: created.approval_id,
          approval_store: store,
          profile: secretsProfile,
        }),
        { decision_log: log },
      );
      expect(allowed.verdict).toBe("allow");
    });

    it("records allow and deny in decision log", () => {
      authorizeInvoke(baseReq({ action: "shell.execute" }), { decision_log: log });
      authorizeInvoke(
        baseReq({
          action: "process.spawn",
          subject: { kind: "adapter", id: "cursor" },
          consent: { adapter: true },
        }),
        { decision_log: log },
      );
      expect(log.size).toBe(2);
      expect(log.list({ verdict: "deny" }).length).toBeGreaterThanOrEqual(1);
      expect(log.list({ verdict: "allow" }).length).toBeGreaterThanOrEqual(1);
      expect(log.list({ work_id: "work-1" }).length).toBe(2);
    });

    it("assertInvokeAllowed throws on deny", () => {
      expect(() =>
        assertInvokeAllowed(baseReq({ action: "shell.execute" }), {
          decision_log: log,
        }),
      ).toThrow(InvokeAuthorityError);
    });
  });

  describe("ExecutionRunner governance hook", () => {
    it("blocks shell when governance context present without grants", async () => {
      const runner = new ExecutionRunner();
      const dir = mkdtempSync(join(tmpdir(), "m09a-run-"));
      try {
        const result = await runner.run({
          argv: ["echo", "hi"],
          cwd: dir,
          workspace_root: dir,
          capability: "shell.execute",
          governance: {
            principal_id: "op",
            principal_kind: "operator",
            work_id: "w1",
            task_id: "t1",
            subject_kind: "shell",
            subject_id: "echo",
            grant_source: "authority",
          },
        });
        expect(result.status).toBe("blocked");
        expect(result.code).toBe("GOVERNANCE_DENIED");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });

  describe("default decision log", () => {
    it("writes to process default log", () => {
      resetDefaultDecisionLog();
      authorizeInvoke(baseReq({ action: "shell.execute" }));
      expect(getDefaultDecisionLog().size).toBeGreaterThanOrEqual(1);
    });
  });
});
