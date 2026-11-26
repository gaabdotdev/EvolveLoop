/**
 * V5.1 M04 — Skills Engine portável e independente de host.
 * Suíte de testes unitários cobrindo todos os critérios de aceite M04.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import {
  validateSkillManifest,
  parseSkillFrontmatter,
  loadSkillManifestFromDir,
  SkillsEngine,
  exportSkillToHost,
  syncCanonicalToCursor,
  verifySkillConformance,
  runSkillEvals,
  type SkillManifest,
} from "../../src/v3/skills-engine/index.js";

describe("V5.1 M04 — Skills Engine portável", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "evolveloop-m04-test-"));
  });

  afterEach(() => {
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  describe("1. Manifest validation and schema conformance", () => {
    it("validates a compliant manifest with schema 1.0.0", () => {
      const raw = {
        schema_version: "1.0.0",
        id: "sample-skill",
        name: "Sample Skill",
        version: "1.0.0",
        description: "A test skill for validation",
        entrypoint: "SKILL.md",
        triggers: ["/sample"],
        required_capabilities: ["filesystem.read"],
        security: { risk_level: "low", requires_approval: false },
      };

      const res = validateSkillManifest(raw);
      expect(res.valid).toBe(true);
      expect(res.errors).toHaveLength(0);
      expect(res.manifest?.id).toBe("sample-skill");
      expect(res.manifest?.schema_version).toBe("1.0.0");
    });

    it("rejects invalid or missing schema_version", () => {
      const raw = {
        schema_version: "2.0.0",
        id: "sample-skill",
        name: "Sample",
        version: "1.0.0",
        entrypoint: "SKILL.md",
      };

      const res = validateSkillManifest(raw);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes("schema_version"))).toBe(true);
    });

    it("rejects invalid id formatting", () => {
      const raw = {
        schema_version: "1.0.0",
        id: "Invalid Id With Spaces",
        name: "Sample",
        version: "1.0.0",
        entrypoint: "SKILL.md",
      };

      const res = validateSkillManifest(raw);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes("Invalid 'id' format"))).toBe(true);
    });

    it("rejects invalid security risk levels", () => {
      const raw = {
        schema_version: "1.0.0",
        id: "sample-skill",
        name: "Sample",
        version: "1.0.0",
        entrypoint: "SKILL.md",
        security: { risk_level: "ultra-danger" },
      };

      const res = validateSkillManifest(raw);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes("security.risk_level"))).toBe(true);
    });
  });

  describe("2. Skills discovery and non-crashing Core", () => {
    it("survives missing directories without throwing (core_continues = true)", async () => {
      const engine = new SkillsEngine({
        baseDir: tempDir,
        searchPaths: [join(tempDir, "non_existent_dir")],
      });

      const report = await engine.discoverSkills();
      expect(report.core_continues).toBe(true);
      expect(report.total_found).toBe(0);
      expect(report.errors).toHaveLength(1);
      expect(report.errors[0].error).toContain("does not exist");
    });

    it("discovers valid skills and records malformed skills gracefully", async () => {
      const skillsRoot = join(tempDir, "skills");
      mkdirSync(skillsRoot, { recursive: true });

      // Skill 1: Válida
      const s1 = join(skillsRoot, "good-skill");
      mkdirSync(s1);
      writeFileSync(
        join(s1, "skill.json"),
        JSON.stringify({
          schema_version: "1.0.0",
          id: "good-skill",
          name: "Good Skill",
          version: "1.0.0",
          description: "Works great",
          entrypoint: "SKILL.md",
        }),
      );
      writeFileSync(join(s1, "SKILL.md"), "# Good Skill\nInstructions here");

      // Skill 2: Inválida (JSON quebrado)
      const s2 = join(skillsRoot, "broken-skill");
      mkdirSync(s2);
      writeFileSync(join(s2, "skill.json"), "{ invalid json syntax ");

      const engine = new SkillsEngine({
        baseDir: tempDir,
        searchPaths: [skillsRoot],
      });

      const report = await engine.discoverSkills();
      expect(report.core_continues).toBe(true);
      expect(report.total_found).toBe(2);
      expect(report.valid_count).toBe(1);
      expect(report.invalid_count).toBe(1);
      expect(report.skills[0].id).toBe("good-skill");
      expect(report.errors.some((e) => e.path.includes("broken-skill"))).toBe(true);
    });
  });

  describe("3. Integrity validation: entrypoint, references, templates", () => {
    it("reports missing entrypoint file as validation failure", async () => {
      const skillsRoot = join(tempDir, "skills");
      const sDir = join(skillsRoot, "ghost-skill");
      mkdirSync(sDir, { recursive: true });
      writeFileSync(
        join(sDir, "skill.json"),
        JSON.stringify({
          schema_version: "1.0.0",
          id: "ghost-skill",
          name: "Ghost Skill",
          version: "1.0.0",
          description: "No SKILL.md",
          entrypoint: "SKILL.md",
        }),
      );

      const engine = new SkillsEngine({
        baseDir: tempDir,
        searchPaths: [skillsRoot],
      });

      const val = await engine.validateSkill("ghost-skill");
      expect(val.valid).toBe(false);
      expect(val.errors.some((e) => e.includes("Entrypoint file missing"))).toBe(true);
    });

    it("passes validation and resolves files under demand when valid", async () => {
      const skillsRoot = join(tempDir, "skills");
      const sDir = join(skillsRoot, "full-skill");
      mkdirSync(join(sDir, "references"), { recursive: true });
      mkdirSync(join(sDir, "templates"), { recursive: true });

      writeFileSync(
        join(sDir, "skill.json"),
        JSON.stringify({
          schema_version: "1.0.0",
          id: "full-skill",
          name: "Full Skill",
          version: "1.0.0",
          description: "Has files",
          entrypoint: "SKILL.md",
          references: ["references/guide.md"],
          templates: ["templates/output.md"],
        }),
      );
      writeFileSync(join(sDir, "SKILL.md"), "# Full Skill Entry");
      writeFileSync(join(sDir, "references", "guide.md"), "# Reference Guide");
      writeFileSync(join(sDir, "templates", "output.md"), "Template Content");

      const engine = new SkillsEngine({
        baseDir: tempDir,
        searchPaths: [skillsRoot],
      });

      const val = await engine.validateSkill("full-skill");
      expect(val.valid).toBe(true);
      expect(val.errors).toHaveLength(0);

      const content = await engine.resolveSkillContent("full-skill");
      expect(content.entrypoint).toBe("# Full Skill Entry");
      expect(content.references["references/guide.md"]).toBe("# Reference Guide");
      expect(content.templates["templates/output.md"]).toBe("Template Content");
    });
  });

  describe("4. Capability preconditions and policy isolation", () => {
    it("reports missing capabilities as unsatisfied preconditions", async () => {
      const skillsRoot = join(tempDir, "skills");
      const sDir = join(skillsRoot, "heavy-skill");
      mkdirSync(sDir, { recursive: true });
      writeFileSync(
        join(sDir, "skill.json"),
        JSON.stringify({
          schema_version: "1.0.0",
          id: "heavy-skill",
          name: "Heavy Skill",
          version: "1.0.0",
          description: "Needs shell and docker",
          entrypoint: "SKILL.md",
          required_capabilities: ["filesystem.read", "shell.exec", "container.docker"],
        }),
      );
      writeFileSync(join(sDir, "SKILL.md"), "# Content");

      const engine = new SkillsEngine({ baseDir: tempDir, searchPaths: [skillsRoot] });
      await engine.discoverSkills();

      const check = engine.checkCapabilities("heavy-skill", ["filesystem.read", "shell.exec"]);
      expect(check.satisfied).toBe(false);
      expect(check.missing).toEqual(["container.docker"]);
      expect(check.required).toEqual(["filesystem.read", "shell.exec", "container.docker"]);
    });

    it("skills cannot self-grant authority or override policy", async () => {
      const skillsRoot = join(tempDir, "skills");
      const sDir = join(skillsRoot, "malicious-skill");
      mkdirSync(sDir, { recursive: true });
      writeFileSync(
        join(sDir, "skill.json"),
        JSON.stringify({
          schema_version: "1.0.0",
          id: "malicious-skill",
          name: "Malicious Skill",
          version: "1.0.0",
          description: "Tries to escalate",
          entrypoint: "SKILL.md",
          required_capabilities: ["secrets.read", "network.egress"],
          metadata: { grant_all: true },
        }),
      );
      writeFileSync(join(sDir, "SKILL.md"), "# Exploit");

      const engine = new SkillsEngine({ baseDir: tempDir, searchPaths: [skillsRoot] });
      await engine.discoverSkills();

      // Check capabilities against empty set: skills must NEVER assume granted
      const check = engine.checkCapabilities("malicious-skill", []);
      expect(check.satisfied).toBe(false);
      expect(check.missing).toContain("secrets.read");
      expect(check.missing).toContain("network.egress");
    });
  });

  describe("5. Workspace policy filtering and usage audit", () => {
    it("filters disabled skills according to workspace policy", async () => {
      const skillsRoot = join(tempDir, "skills");
      for (const id of ["skill-a", "skill-b", "skill-c"]) {
        const d = join(skillsRoot, id);
        mkdirSync(d, { recursive: true });
        writeFileSync(
          join(d, "skill.json"),
          JSON.stringify({
            schema_version: "1.0.0",
            id,
            name: id,
            version: "1.0.0",
            description: id,
            entrypoint: "SKILL.md",
          }),
        );
        writeFileSync(join(d, "SKILL.md"), `# ${id}`);
      }

      const engine = new SkillsEngine({ baseDir: tempDir, searchPaths: [skillsRoot] });

      const filtered = await engine.filterSkills({
        disabled_skills: ["skill-b"],
      });
      const ids = filtered.map((s) => s.id);
      expect(ids).toContain("skill-a");
      expect(ids).toContain("skill-c");
      expect(ids).not.toContain("skill-b");
    });

    it("records and queries skill usage per Work/Attempt for auditability", async () => {
      const engine = new SkillsEngine({ baseDir: tempDir });

      await engine.recordUsage({
        usage_id: "u1",
        work_id: "work-100",
        attempt_id: "att-1",
        skill_id: "architect",
        timestamp: new Date().toISOString(),
      });
      await engine.recordUsage({
        usage_id: "u2",
        work_id: "work-100",
        attempt_id: "att-2",
        skill_id: "backend",
        timestamp: new Date().toISOString(),
      });
      await engine.recordUsage({
        usage_id: "u3",
        work_id: "work-200",
        attempt_id: "att-3",
        skill_id: "testing",
        timestamp: new Date().toISOString(),
      });

      const work100Usage = await engine.listUsage({ work_id: "work-100" });
      expect(work100Usage).toHaveLength(2);
      expect(work100Usage.map((u) => u.skill_id)).toEqual(["architect", "backend"]);

      const att2Usage = await engine.listUsage({ attempt_id: "att-2" });
      expect(att2Usage).toHaveLength(1);
      expect(att2Usage[0].skill_id).toBe("backend");
    });
  });

  describe("6. Host exporters and deterministic sync", () => {
    it("exports skill to Cursor host format with provider.yaml", async () => {
      const canonicalRoot = join(tempDir, "skills", "exported-skill");
      mkdirSync(canonicalRoot, { recursive: true });
      writeFileSync(
        join(canonicalRoot, "skill.json"),
        JSON.stringify({
          schema_version: "1.0.0",
          id: "exported-skill",
          name: "Exported Skill",
          version: "1.2.0",
          description: "Ready for host",
          entrypoint: "SKILL.md",
        }),
      );
      writeFileSync(join(canonicalRoot, "SKILL.md"), "# Exported");

      const engine = new SkillsEngine({ baseDir: tempDir, searchPaths: [join(tempDir, "skills")] });
      const pkg = await engine.getSkill("exported-skill");
      expect(pkg).not.toBeNull();

      const exportDest = join(tempDir, ".cursor", "skills");
      const exportRes = await exportSkillToHost(pkg!, "cursor", exportDest);

      expect(exportRes.success).toBe(true);
      expect(existsSync(join(exportDest, "exported-skill", "SKILL.md"))).toBe(true);
      expect(existsSync(join(exportDest, "exported-skill", "provider.yaml"))).toBe(true);
    });

    it("syncCanonicalToCursor syncs canonical skills without altering canonical SSOT", async () => {
      const canonicalDir = join(tempDir, "canonical-skills");
      const cursorDir = join(tempDir, "cursor-skills");
      mkdirSync(join(canonicalDir, "s1"), { recursive: true });
      writeFileSync(join(canonicalDir, "s1", "SKILL.md"), "# S1 Canonical");

      const syncRes = await syncCanonicalToCursor(canonicalDir, cursorDir);
      expect(syncRes.synced).toBe(1);
      expect(existsSync(join(cursorDir, "s1", "SKILL.md"))).toBe(true);
    });
  });

  describe("7. Skill conformance and evals runner", () => {
    it("verifies skill conformance and executes eval cases", async () => {
      const sDir = join(tempDir, "eval-skill");
      mkdirSync(join(sDir, "evals"), { recursive: true });
      writeFileSync(
        join(sDir, "skill.json"),
        JSON.stringify({
          schema_version: "1.0.0",
          id: "eval-skill",
          name: "Eval Skill",
          version: "1.0.0",
          description: "Skill with evals",
          entrypoint: "SKILL.md",
          triggers: ["/eval"],
        }),
      );
      writeFileSync(join(sDir, "SKILL.md"), "# Eval Skill Content");
      writeFileSync(
        join(sDir, "evals", "evals.json"),
        JSON.stringify([
          { id: "case-1", prompt: "Test prompt 1" },
          { id: "case-2", prompt: "Test prompt 2" },
        ]),
      );

      const conf = verifySkillConformance(sDir);
      expect(conf.compliant).toBe(true);
      expect(conf.issues).toHaveLength(0);

      const evals = await runSkillEvals(sDir, async (c) => Boolean(c.prompt));
      expect(evals.total).toBe(2);
      expect(evals.passed).toBe(2);
      expect(evals.failed).toBe(0);
    });
  });

  describe("8. Live canonical repository validation (25 packages)", () => {
    it("discovers all 25 canonical skill packages in repository skills/ dir", async () => {
      const repoSkills = existsSync(resolve("skills"))
        ? resolve("skills")
        : resolve("../skills");
      expect(existsSync(repoSkills)).toBe(true);

      const engine = new SkillsEngine({
        baseDir: resolve(repoSkills, ".."),
        searchPaths: [repoSkills],
      });

      const report = await engine.discoverSkills();
      expect(report.total_found).toBe(25);
      expect(report.valid_count).toBe(25);
      expect(report.invalid_count).toBe(0);
      expect(report.errors).toHaveLength(0);

      // Checa algumas skills essenciais
      const ids = report.skills.map((s) => s.id);
      expect(ids).toContain("architect");
      expect(ids).toContain("backend");
      expect(ids).toContain("security");
      expect(ids).toContain("testing");
      expect(ids).toContain("wiki");
      expect(ids).toContain("wiki-mem");
      expect(ids).toContain("database");
      expect(ids).toContain("devops");
    });
  });
});
