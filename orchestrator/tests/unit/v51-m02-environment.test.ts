/**
 * V5.1 M02 — Environment discovery, capability report, scoped config, secrets, migration.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  discoverEnvironment,
  buildEnvironmentDoctorReport,
  formatCapabilityMatrix,
  validateEvolveConfigObject,
  defaultEvolveConfig,
  migrateEvolveConfig,
  resolveEvolveConfig,
  explainConfigValue,
  redactSecrets,
  redactConfigForReport,
  validateSecretRef,
  secretPresence,
  EVOLVE_CONFIG_SCHEMA_VERSION,
} from "../../src/v3/environment/index.js";

describe("V5.1 M02 — environment discovery (safe probes)", () => {
  it("Core OK without agent CLIs, git, or python", () => {
    const snap = discoverEnvironment({
      workspace: mkdtempSync(join(tmpdir(), "m02-ws-")),
      probes: {
        which: () => undefined,
        version: () => ({ ok: false, line: "" }),
        exists: (p) => !p.includes("missing"),
        writable: () => true,
        env: {},
        platform: "linux",
        arch: "x64",
        release: "test",
        nodeVersion: "v22.5.0",
      },
    });
    expect(snap.core_ok).toBe(true);
    expect(snap.core_blockers).toEqual([]);
    const git = snap.capabilities.find((c) => c.name === "git");
    expect(git?.requirement).toBe("optional");
    expect(git?.state).toBe("missing");
    const py = snap.capabilities.find((c) => c.name === "python3");
    expect(py?.requirement).toBe("optional");
    expect(py?.state).toBe("missing");
    const agents = snap.capabilities.filter((c) => c.category === "agent_cli");
    expect(agents.every((a) => a.requirement === "optional")).toBe(true);
    expect(agents.every((a) => a.state === "missing")).toBe(true);
  });

  it("incompatible Node is a Core blocker with version + impact", () => {
    const ws = mkdtempSync(join(tmpdir(), "m02-oldnode-"));
    const snap = discoverEnvironment({
      workspace: ws,
      probes: {
        which: () => "/usr/bin/node",
        version: () => ({ ok: true, line: "v18.0.0" }),
        exists: () => true,
        writable: () => true,
        env: {},
        platform: "linux",
        arch: "x64",
        release: "test",
        nodeVersion: "v18.0.0",
      },
    });
    expect(snap.core_ok).toBe(false);
    const node = snap.capabilities.find((c) => c.name === "node")!;
    expect(node.state).toBe("incompatible");
    expect(node.version).toBe("v18.0.0");
    expect(node.min_requirement).toContain("22.5");
    expect(node.impact_if_absent).toMatch(/Core/i);
  });

  it("doctor report declares no auto-install / no agent invoke", () => {
    const report = buildEnvironmentDoctorReport({
      workspace: mkdtempSync(join(tmpdir(), "m02-doc-")),
      probes: {
        which: () => undefined,
        version: () => ({ ok: false, line: "" }),
        exists: () => true,
        writable: () => true,
        env: {},
        platform: "linux",
        arch: "x64",
        release: "test",
        nodeVersion: process.version,
      },
    });
    expect(report.safety.auto_install).toBe(false);
    expect(report.safety.auto_agent_invoke).toBe(false);
    expect(report.kind).toBe("EnvironmentDoctorReport");
    const lines = formatCapabilityMatrix(report);
    expect(lines.some((l) => l.includes("CORE"))).toBe(true);
    expect(lines.join("\n")).not.toMatch(/sk-[a-zA-Z0-9]{8,}/);
  });

  it("secrets appear only as presence metadata, never values", () => {
    const snap = discoverEnvironment({
      workspace: mkdtempSync(join(tmpdir(), "m02-sec-")),
      probes: {
        which: () => undefined,
        version: () => ({ ok: false, line: "" }),
        exists: () => true,
        writable: () => true,
        env: {
          CURSOR_API_KEY: "sk-secret-should-not-leak-abcdef",
          FREELLMAPI_API_KEY: "super-secret-token-xyz",
        },
        platform: "linux",
        arch: "x64",
        release: "test",
        nodeVersion: process.version,
      },
    });
    const blob = JSON.stringify(snap);
    expect(blob).not.toContain("sk-secret-should-not-leak");
    expect(blob).not.toContain("super-secret-token");
    expect(blob).toContain("env_present_value_redacted");
  });
});

describe("V5.1 M02 — secrets pointers", () => {
  it("rejects raw string secrets in config", () => {
    const r = validateSecretRef("openrouter", "sk-live-abc", "cfg.yaml");
    expect(r.error).toMatch(/raw string forbidden/i);
  });

  it("accepts env pointer and reports presence only", () => {
    const r = validateSecretRef(
      "openrouter",
      { kind: "env", name: "OPENROUTER_API_KEY" },
      "cfg.yaml",
    );
    expect(r.ref).toEqual({ kind: "env", name: "OPENROUTER_API_KEY" });
    const prev = process.env.OPENROUTER_API_KEY;
    process.env.OPENROUTER_API_KEY = "sk-test-value-hidden";
    try {
      const p = secretPresence(r.ref!);
      expect(p.present).toBe(true);
      expect(p.pointer).toBe("env:OPENROUTER_API_KEY");
      expect(JSON.stringify(p)).not.toContain("sk-test-value");
    } finally {
      if (prev === undefined) delete process.env.OPENROUTER_API_KEY;
      else process.env.OPENROUTER_API_KEY = prev;
    }
  });

  it("redactSecrets strips common leak patterns", () => {
    const s = redactSecrets(
      "Authorization: Bearer abcdef123 token=sekrit api_key=xyz sk-abcdefghijklmnop",
    );
    expect(s).not.toContain("abcdef123");
    expect(s).not.toContain("sekrit");
    expect(s).toContain("***");
  });

  it("redactConfigForReport masks secret-like keys", () => {
    const out = redactConfigForReport({
      api_key: "should-hide",
      knowledge: { backend: "wiki" },
    }) as Record<string, unknown>;
    expect(out.api_key).toBe("***");
    expect((out.knowledge as { backend: string }).backend).toBe("wiki");
  });
});

describe("V5.1 M02 — config schema validate + migrate", () => {
  it("validates schema v1 and rejects newer schema", () => {
    const ok = validateEvolveConfigObject(
      {
        schema_version: 1,
        knowledge: { backend: "wiki" },
        memory: { enabled: false },
      },
      "t.yaml",
    );
    expect(ok.config?.schema_version).toBe(EVOLVE_CONFIG_SCHEMA_VERSION);
    expect(ok.issues.some((i) => i.severity === "error")).toBe(false);

    const newer = validateEvolveConfigObject(
      { schema_version: 99 },
      "t.yaml",
    );
    expect(newer.config).toBeUndefined();
    expect(newer.issues.some((i) => i.severity === "error")).toBe(true);
  });

  it("invalid config yields actionable error without silent overwrite data loss", () => {
    const bad = validateEvolveConfigObject(
      {
        schema_version: 1,
        limits: { max_parallel_tasks: "lots" },
        secrets: { openrouter: "sk-plaintext" },
      },
      "bad.yaml",
    );
    expect(bad.config).toBeUndefined();
    const msgs = bad.issues.map((i) => i.message + i.fix).join(" ");
    expect(msgs).toMatch(/number|boolean|forbidden|SecretRef|env/i);
    expect(bad.issues.every((i) => i.fix.length > 0)).toBe(true);
  });

  it("migrates unversioned config preserving unknown keys", () => {
    const result = migrateEvolveConfig(
      {
        agent_handles: { enabled: true },
        knowledge: { backend: "wiki" },
        custom_flag: 42,
      },
      "legacy.yaml",
    );
    expect(result.ok).toBe(true);
    expect(result.from).toBe("unversioned");
    expect(result.to).toBe(1);
    expect(result.config.preferences?.agent_handles?.enabled).toBe(true);
    expect(result.config._unknown?.custom_flag).toBe(42);
    expect(result.preserved_unknown).toContain("custom_flag");
  });

  it("refuses plaintext secret migration", () => {
    const result = migrateEvolveConfig(
      { api_key: "sk-leaked-value" },
      "leak.yaml",
    );
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => /Raw secret/i.test(i.message))).toBe(true);
  });

  it("defaultEvolveConfig has schema_version", () => {
    expect(defaultEvolveConfig().schema_version).toBe(1);
  });
});

describe("V5.1 M02 — scoped config resolve + provenance", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "m02-cfg-"));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it("precedence: workspace overrides project; CLI wins; provenance explains origin", () => {
    const resolved = resolveEvolveConfig({
      workspace: tmp,
      layers: {
        project: {
          schema_version: 1,
          memory: { enabled: false },
          preferences: { agent_handles: { enabled: false } },
        },
        workspace: {
          schema_version: 1,
          preferences: { agent_handles: { enabled: true } },
        },
      },
      cliOverrides: {
        schema_version: 1,
        memory: { enabled: true },
      },
      paths: {
        user: join(tmp, "no-user.yaml"),
        project: join(tmp, "project.yaml"),
        workspace: join(tmp, "ws.yaml"),
        work: null,
        task: null,
      },
    });

    expect(resolved.config.preferences?.agent_handles?.enabled).toBe(true);
    expect(resolved.config.memory?.enabled).toBe(true);

    const handles = explainConfigValue(
      resolved,
      "preferences.agent_handles.enabled",
    )!;
    expect(handles.scope).toBe("workspace");

    const mem = explainConfigValue(resolved, "memory.enabled")!;
    expect(mem.scope).toBe("cli");
    expect(mem.origin).toMatch(/Policy Engine/i);
  });

  it("invalid layer file surfaces error (no silent swallow of parse failure)", () => {
    const badPath = join(tmp, ".evolveloop", "config.yaml");
    mkdirSync(join(tmp, ".evolveloop"), { recursive: true });
    writeFileSync(badPath, ": this is not: valid: yaml: [[[", "utf-8");
    const resolved = resolveEvolveConfig({ workspace: tmp });
    expect(resolved.issues.some((i) => i.severity === "error")).toBe(true);
  });
});
