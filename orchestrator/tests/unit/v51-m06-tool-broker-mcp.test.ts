/**
 * V5.1 M06 — Tool Broker unificado e MCP Runtime Unit Tests.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ToolBroker, ToolRegistry, redactSensitiveData } from "../../src/v3/tool-broker/index.js";
import { MCPRuntime } from "../../src/v3/mcp-runtime/index.js";
import type { PolicyBundle } from "../../src/v3/governance-foundation/types.js";

describe("V5.1 M06 — Tool Broker unificado e MCP Runtime", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "evolveloop-m06-test-"));
  });

  afterEach(() => {
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  describe("1. Sensitive data redaction", () => {
    it("redacts bearer tokens, secrets, and api keys from objects and strings", () => {
      const sensitive = {
        api_key: "sk-live-123456789",
        password: "super-secret-pass",
        headers: {
          authorization: "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.xyz",
        },
        public_info: "safe-value",
      };

      const redacted = redactSensitiveData(sensitive) as Record<string, unknown>;
      expect(redacted.api_key).toBe("[REDACTED]");
      expect(redacted.password).toBe("[REDACTED]");
      expect((redacted.headers as Record<string, string>).authorization).toBe("Bearer [REDACTED]");
      expect(redacted.public_info).toBe("safe-value");
    });
  });

  describe("2. Deterministic tools execution and path escape protection", () => {
    it("executes filesystem.read and filesystem.write within workspace", async () => {
      const broker = new ToolBroker({ workspace_root: tempDir });

      // Write
      const writeRes = await broker.invoke({
        tool_id: "filesystem.write",
        parameters: { path: "test.txt", content: "hello world" },
        work_id: "w-1",
        task_id: "t-1",
      });

      expect(writeRes.ok).toBe(true);
      expect(writeRes.status).toBe("succeeded");

      // Read
      const readRes = await broker.invoke({
        tool_id: "filesystem.read",
        parameters: { path: "test.txt" },
        work_id: "w-1",
        task_id: "t-1",
      });

      expect(readRes.ok).toBe(true);
      expect(readRes.output).toEqual({ path: "test.txt", content: "hello world" });
    });

    it("blocks path escape attempts that try to access outside workspace root", async () => {
      const broker = new ToolBroker({ workspace_root: tempDir });

      const res = await broker.invoke({
        tool_id: "filesystem.read",
        parameters: { path: "../../../../../etc/passwd" },
        work_id: "w-1",
        task_id: "t-1",
      });

      expect(res.ok).toBe(false);
      expect(res.code).toBe("EXECUTION_ERROR");
      expect(res.message).toContain("escapes workspace root");
    });
  });

  describe("3. Policy Engine integration (authorizeInvoke)", () => {
    const permissivePolicy: PolicyBundle = {
      kind: "PolicyBundle",
      version: 1,
      workspace_root: tempDir,
      filesystem: { deny_outside_workspace: true, default_write: "allow" },
      shell: { default: "allow" },
      network: { default: "allow" },
      secrets: { default: "deny" },
      adapters: { require_consent: true },
      mcp: { require_consent: true },
      approval_required_actions: [],
    };

    const restrictivePolicy: PolicyBundle = {
      kind: "PolicyBundle",
      version: 1,
      workspace_root: tempDir,
      filesystem: { deny_outside_workspace: true, default_write: "deny" },
      shell: { default: "deny" },
      network: { default: "deny" },
      secrets: { default: "deny" },
      adapters: { require_consent: true },
      mcp: { require_consent: true },
      approval_required_actions: ["shell.exec"],
    };

    it("allows execution when policy grants action", async () => {
      const broker = new ToolBroker({ workspace_root: tempDir });
      writeFileSync(join(tempDir, "allowed.txt"), "ok");

      const res = await broker.invoke({
        tool_id: "filesystem.read",
        parameters: { path: "allowed.txt" },
        work_id: "w-10",
        task_id: "t-10",
        policy: permissivePolicy,
      });

      expect(res.ok).toBe(true);
      expect(res.verdict).toBe("allow");
      expect(res.status).toBe("succeeded");
    });

    it("denies execution when policy denies action", async () => {
      const broker = new ToolBroker({ workspace_root: tempDir });

      const res = await broker.invoke({
        tool_id: "shell.exec",
        parameters: { command: "echo denied" },
        work_id: "w-11",
        task_id: "t-11",
        policy: restrictivePolicy,
      });

      expect(res.ok).toBe(false);
      expect(res.verdict).toBe("deny");
      expect(res.status).toBe("policy_denied");
      expect(res.code).toBe("POLICY_DENIED");
    });
  });

  describe("4. MCP Runtime honesty and capability degradation", () => {
    it("configured server does not appear as ready or connected without handshake", () => {
      const mcpDir = join(tempDir, "mcp");
      const configPath = join(mcpDir, "mcp.json");
      const mcpRuntime = new MCPRuntime(tempDir);

      mcpRuntime.addServer("mock-context7", {
        command: "npx",
        args: ["@upstash/context7-mcp"],
      });

      const server = mcpRuntime.getServer("mock-context7");
      expect(server).toBeDefined();
      expect(server?.state).toBe("configured"); // Honestidade: jamais ready/connected sem handshake
      expect(server?.tools_count).toBe(0);
    });

    it("unavailable server gracefully degrades without crashing Core", async () => {
      const mcpRuntime = new MCPRuntime(tempDir);
      mcpRuntime.addServer("offline-server", {
        command: "invalid-command-that-does-not-exist",
      });

      const connected = await mcpRuntime.connectServer("offline-server");
      expect(connected).toBe(false);

      const server = mcpRuntime.getServer("offline-server");
      expect(server?.state).toBe("degraded");
      expect(server?.last_error).toBeDefined();
    });

    it("connected server registers tools in ToolBroker and requires MCP consent", async () => {
      const broker = new ToolBroker({ workspace_root: tempDir });
      const mcpRuntime = new MCPRuntime(tempDir);

      mcpRuntime.addServer("sample-mcp", {
        command: "npx",
        args: ["sample-mcp"],
      });

      // Simula conexão com ferramentas descobertas
      await mcpRuntime.connectServer("sample-mcp", [
        {
          name: "fetch_data",
          description: "Fetches remote data",
        },
      ]);

      const registeredCount = mcpRuntime.registerToolsWithBroker(broker, "sample-mcp");
      expect(registeredCount).toBe(1);

      const policyWithConsent: PolicyBundle = {
        kind: "PolicyBundle",
        version: 1,
        workspace_root: tempDir,
        filesystem: { deny_outside_workspace: true, default_write: "allow" },
        shell: { default: "allow" },
        network: { default: "allow" },
        secrets: { default: "deny" },
        adapters: { require_consent: true },
        mcp: { require_consent: true },
        approval_required_actions: [],
      };

      // 1. Invocação SEM consentimento MCP -> DENIED
      const deniedRes = await broker.invoke({
        tool_id: "mcp.sample-mcp.fetch_data",
        parameters: { query: "test" },
        work_id: "w-50",
        task_id: "t-50",
        policy: policyWithConsent,
        mcp_consent_granted: false,
      });

      expect(deniedRes.ok).toBe(false);
      expect(deniedRes.status).toBe("policy_denied");
      expect(deniedRes.message).toContain("mcp_consent_denied");

      // 2. Invocação COM consentimento MCP -> ALLOWED
      const allowedRes = await broker.invoke({
        tool_id: "mcp.sample-mcp.fetch_data",
        parameters: { query: "test" },
        work_id: "w-50",
        task_id: "t-50",
        policy: policyWithConsent,
        mcp_consent_granted: true,
      });

      expect(allowedRes.ok).toBe(true);
      expect(allowedRes.status).toBe("succeeded");
      expect((allowedRes.output as Record<string, string>).result).toBe("Executed fetch_data on sample-mcp");
    });
  });
});
