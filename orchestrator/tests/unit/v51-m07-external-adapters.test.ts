/**
 * V5.1 M07 — External Adapters Unit Tests.
 */

import { describe, it, expect, beforeEach } from "vitest";
import {
  ConsentManager,
  ExternalAdapterRegistry,
  AsyncAdapterBridge,
  CANONICAL_ADAPTER_MANIFESTS,
} from "../../src/v3/external-adapters/index.js";
import type { PolicyBundle } from "../../src/v3/governance-foundation/types.js";

describe("V5.1 M07 — External Adapters opcionais e governados", () => {
  let consentManager: ConsentManager;
  let registry: ExternalAdapterRegistry;
  let bridge: AsyncAdapterBridge;
  const workspaceRoot = "/test/workspace";

  beforeEach(() => {
    consentManager = new ConsentManager();
    registry = new ExternalAdapterRegistry(consentManager);
    bridge = new AsyncAdapterBridge(registry);
  });

  describe("1. Presence is not consent rule", () => {
    it("binary available starts in 'discovered' state, never 'ready' or 'consented'", () => {
      registry.setBinaryAvailable("cursor-agent", true);

      const state = registry.getAdapterState("cursor", workspaceRoot);
      expect(state).toBe("discovered");

      const check = registry.canInvoke("cursor", workspaceRoot);
      expect(check.allowed).toBe(false);
      expect(check.reason).toContain("Presence is not consent");
    });

    it("missing binary reports 'not_installed' without throwing", () => {
      registry.setBinaryAvailable("cursor-agent", false);

      const state = registry.getAdapterState("cursor", workspaceRoot);
      expect(state).toBe("not_installed");

      const check = registry.canInvoke("cursor", workspaceRoot);
      expect(check.allowed).toBe(false);
      expect(check.reason).toContain("Binary not found");
    });
  });

  describe("2. Consent lifecycle: grant, scope, and instant revocation", () => {
    it("granting consent advances adapter to 'ready' and allows invocation", () => {
      registry.setBinaryAvailable("cursor-agent", true);

      // Grant
      consentManager.grantConsent("cursor", workspaceRoot, ["code.edit", "shell.exec"]);

      const state = registry.getAdapterState("cursor", workspaceRoot);
      expect(state).toBe("ready");

      const check = registry.canInvoke("cursor", workspaceRoot);
      expect(check.allowed).toBe(true);
    });

    it("revoking consent immediately drops state back to 'discovered' and blocks calls", () => {
      registry.setBinaryAvailable("cursor-agent", true);
      consentManager.grantConsent("cursor", workspaceRoot);

      expect(registry.canInvoke("cursor", workspaceRoot).allowed).toBe(true);

      // Revoke
      const revoked = consentManager.revokeConsent("cursor", workspaceRoot);
      expect(revoked).toBe(true);

      const state = registry.getAdapterState("cursor", workspaceRoot);
      expect(state).toBe("discovered");

      const check = registry.canInvoke("cursor", workspaceRoot);
      expect(check.allowed).toBe(false);
      expect(check.reason).toContain("Presence is not consent");
    });

    it("consent is scoped to specific workspaceRoot", () => {
      registry.setBinaryAvailable("cursor-agent", true);
      consentManager.grantConsent("cursor", "/workspace/a");

      expect(registry.canInvoke("cursor", "/workspace/a").allowed).toBe(true);
      expect(registry.canInvoke("cursor", "/workspace/b").allowed).toBe(false);
    });
  });

  describe("3. Asynchronous decoupled bridge (no blocking synchronous kick)", () => {
    const permissivePolicy: PolicyBundle = {
      kind: "PolicyBundle",
      version: 1,
      workspace_root: workspaceRoot,
      filesystem: { deny_outside_workspace: true, default_write: "allow" },
      shell: { default: "allow" },
      network: { default: "allow" },
      secrets: { default: "deny" },
      adapters: { require_consent: true },
      mcp: { require_consent: true },
      approval_required_actions: [],
    };

    it("refuses to launch when consent is missing", async () => {
      registry.setBinaryAvailable("cursor-agent", true);

      const exec = await bridge.startExecution({
        work_id: "w-1",
        task_id: "t-1",
        attempt_id: "att-1",
        adapter_id: "cursor",
        prompt: "Refactor code",
        workspace_root: workspaceRoot,
        policy: permissivePolicy,
      });

      expect(exec.state).toBe("failed");
      expect(exec.error).toContain("Presence is not consent");
    });

    it("spawns execution asynchronously and updates status upon completion", async () => {
      registry.setBinaryAvailable("cursor-agent", true);
      consentManager.grantConsent("cursor", workspaceRoot);

      let runnerCalled = false;
      const exec = await bridge.startExecution({
        work_id: "w-2",
        task_id: "t-2",
        attempt_id: "att-2",
        adapter_id: "cursor",
        prompt: "Do work",
        workspace_root: workspaceRoot,
        policy: permissivePolicy,
        customRunner: async () => {
          runnerCalled = true;
          await new Promise((r) => setTimeout(r, 20));
          return { output: "Completed edits" };
        },
      });

      expect(exec.state).toBe("running");
      expect(runnerCalled).toBe(true);

      // Aguarda tick assíncrono
      await new Promise((r) => setTimeout(r, 40));

      const updated = bridge.getExecution("att-2");
      expect(updated?.state).toBe("succeeded");
      expect(updated?.output).toBe("Completed edits");
    });

    it("supports cooperative cancellation of running adapter execution", async () => {
      registry.setBinaryAvailable("cursor-agent", true);
      consentManager.grantConsent("cursor", workspaceRoot);

      const exec = await bridge.startExecution({
        work_id: "w-3",
        task_id: "t-3",
        attempt_id: "att-3",
        adapter_id: "cursor",
        prompt: "Long task",
        workspace_root: workspaceRoot,
        policy: permissivePolicy,
        customRunner: async () => {
          // Never completes immediately
          await new Promise((r) => setTimeout(r, 5000));
          return { output: "done" };
        },
      });

      expect(exec.state).toBe("running");
      const cancelled = bridge.cancelExecution("att-3");
      expect(cancelled).toBe(true);

      const updated = bridge.getExecution("att-3");
      expect(updated?.state).toBe("cancelled");
    });
  });

  describe("4. Canonical manifests inventory", () => {
    it("manifests declare honest capabilities without pause simulation", () => {
      const cursorManifest = CANONICAL_ADAPTER_MANIFESTS.cursor;
      expect(cursorManifest.id).toBe("cursor");
      expect(cursorManifest.supported_lifecycle).not.toContain("pause");
      expect(cursorManifest.limitations.some((l) => l.includes("pause"))).toBe(true);

      const agyManifest = CANONICAL_ADAPTER_MANIFESTS.antigravity;
      expect(agyManifest.id).toBe("antigravity");
      expect(agyManifest.discovery_binary).toBe("agy");
    });
  });
});
