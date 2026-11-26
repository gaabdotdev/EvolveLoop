/**
 * V5.1 M10 — CLI Surface Unit Tests.
 */

import { describe, it, expect, vi } from "vitest";
import { handleV51Surface } from "../../src/cli/v51-cli-surface.js";

describe("V5.1 M10 — Superfície CLI (Adapters, Continuity, Delivery Gate)", () => {
  const workspaceRoot = "/workspace/test-cli";

  describe("1. evolve adapters [list|consent|revoke]", () => {
    it("lista adaptadores externos em formato legível e em JSON", async () => {
      let jsonOutput: any = null;
      const res = await handleV51Surface(
        { group: "adapters", command: "list", json: true, workspace: workspaceRoot },
        { printJson: (data) => (jsonOutput = data) }
      );

      expect(res.handled).toBe(true);
      expect(res.exitCode).toBe(0);
      expect(jsonOutput).toBeDefined();
      expect(jsonOutput.ok).toBe(true);
      expect(Array.isArray(jsonOutput.adapters)).toBe(true);
      expect(jsonOutput.adapters.some((a: any) => a.id === "cursor")).toBe(true);
    });

    it("suporta --dry-run em concessão de consentimento sem efeitos persistidos", async () => {
      const consoleSpy = vi.spyOn(console, "log").mockImplementation(() => {});

      const res = await handleV51Surface(
        { group: "adapters", command: "consent", id: "cursor", "dry-run": true, workspace: workspaceRoot },
        { printJson: () => {} }
      );

      expect(res.handled).toBe(true);
      expect(res.exitCode).toBe(0);
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining("[DRY-RUN] Concessão de consentimento para adapter 'cursor' simulada")
      );

      consoleSpy.mockRestore();
    });

    it("concede e revoga consentimento com respostas estruturadas", async () => {
      let grantJson: any = null;
      const grantRes = await handleV51Surface(
        { group: "adapters", command: "consent", id: "cursor", json: true, workspace: workspaceRoot },
        { printJson: (d) => (grantJson = d) }
      );
      expect(grantRes.exitCode).toBe(0);
      expect(grantJson.action).toBe("consent_granted");

      let revokeJson: any = null;
      const revokeRes = await handleV51Surface(
        { group: "adapters", command: "revoke", id: "cursor", json: true, workspace: workspaceRoot },
        { printJson: (d) => (revokeJson = d) }
      );
      expect(revokeRes.exitCode).toBe(0);
      expect(revokeJson.action).toBe("consent_revoked");
    });
  });

  describe("2. evolve continuity [export]", () => {
    it("exporta pacote de continuidade em JSON e em Markdown legível", async () => {
      let jsonOutput: any = null;
      const res = await handleV51Surface(
        { group: "continuity", command: "export", work: "w-cli", task: "t-cli", json: true },
        { printJson: (d) => (jsonOutput = d) }
      );

      expect(res.handled).toBe(true);
      expect(res.exitCode).toBe(0);
      expect(jsonOutput.bundle).toBeDefined();
      expect(jsonOutput.bundle.work_id).toBe("w-cli");
      expect(jsonOutput.bundle.markdown_report).toContain("# Relatório de Continuidade e Recuperação Manual");
    });
  });

  describe("3. evolve verify (Delivery Gate CLI)", () => {
    it("executa avaliação de delivery e retorna código de saída apropriado", async () => {
      let jsonOutput: any = null;
      const res = await handleV51Surface(
        { group: "verify", task: "task-eval-1", json: true },
        { printJson: (d) => (jsonOutput = d) }
      );

      expect(res.handled).toBe(true);
      // Sem evidências prévias no bus para task-eval-1, delivery gate rejeita com exitCode 1
      expect(res.exitCode).toBe(1);
      expect(jsonOutput.ok).toBe(false);
      expect(jsonOutput.evaluation.verdict).toBe("REJECTED");
    });
  });
});
