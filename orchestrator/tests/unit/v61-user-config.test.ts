/**
 * EvolveLoop V6.1 — User configuration, legacy migration, env overrides, and secret protection tests.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  loadUserConfig,
  readSecretVarFromFile,
  resolveSecretVar,
  sanitizeConfigForDisplay,
  saveUserConfig,
  updateUserConfigModel,
  USER_CONFIG_SCHEMA_VERSION,
  writeSecretVarSecure,
} from "../../src/v3/evolve-shell/user-config.js";

describe("V6.1 User Configuration & Secret Hygiene", () => {
  let tmp: string;
  let configPath: string;
  let secretsPath: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "v61-user-cfg-"));
    configPath = join(tmp, ".evolveloop", "config.json");
    secretsPath = join(tmp, ".config", "evolveloop", "secrets.env");
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it("returns source=none when config.json is absent and no env override is set", () => {
    const res = loadUserConfig({ configPath, secretsPath, env: {} });
    expect(res.exists).toBe(false);
    expect(res.stored).toBeNull();
    expect(res.effective).toBeNull();
    expect(res.source).toBe("none");
    expect(res.issues).toHaveLength(0);
  });

  it("persists and reads config with schema_version=2 and mode 0600", () => {
    const saved = saveUserConfig(
      {
        active_backend: "antigravity",
        execution_kind: "cli_harness",
        model: "gemini-4-neon-high",
        backend_params: { mode: "auto", sandbox: false },
      },
      { configPath },
    );

    expect(existsSync(saved.path)).toBe(true);
    expect(statSync(saved.path).mode & 0o777).toBe(0o600);
    expect(saved.config.schema_version).toBe(USER_CONFIG_SCHEMA_VERSION);

    const loaded = loadUserConfig({ configPath, secretsPath, env: {} });
    expect(loaded.exists).toBe(true);
    expect(loaded.source).toBe("file");
    expect(loaded.effective?.active_backend).toBe("antigravity");
    expect(loaded.effective?.execution_kind).toBe("cli_harness");
    expect(loaded.effective?.model).toBe("gemini-4-neon-high");
    expect(loaded.effective?.backend_params).toEqual({ mode: "auto", sandbox: false });
  });

  it("migrates legacy config with plaintext api_key into 0600 secrets.env and strips api_key from config.json", () => {
    saveUserConfig(
      { active_backend: "cursor", execution_kind: "cli_harness" },
      { configPath },
    );
    // Overwrite with legacy v1 schema containing plaintext api_key
    writeFileSync(
      configPath,
      JSON.stringify(
        {
          schema_version: 1,
          provider: "openrouter",
          default_model: "openai/gpt-4o-mini",
          api_key: "sk-or-v1-LEGACY-SUPER-SECRET-999",
        },
        null,
        2,
      ),
      "utf-8",
    );

    const loaded = loadUserConfig({ configPath, secretsPath, env: {} });
    expect(loaded.migrated_from).toBe("schema_v1");
    expect(loaded.warnings.some((w) => w.includes("Migrated legacy plaintext credential"))).toBe(true);
    expect(loaded.warnings.join("\n")).not.toContain("LEGACY-SUPER-SECRET");

    expect(loaded.effective?.schema_version).toBe(2);
    expect(loaded.effective?.active_backend).toBe("openrouter");
    expect(loaded.effective?.execution_kind).toBe("api_runtime");
    expect(loaded.effective?.model).toBe("openai/gpt-4o-mini");
    expect(loaded.effective?.credential_ref?.kind).toBe("secrets_env");
    expect(loaded.effective?.credential_ref?.env_var).toBe("OPENROUTER_API_KEY");

    // Verify disk config.json no longer contains plaintext key
    const diskJson = readFileSync(configPath, "utf-8");
    expect(diskJson).not.toContain("LEGACY-SUPER-SECRET");
    expect(diskJson).not.toContain("api_key");

    // Verify secrets.env has key with 0600 permissions
    expect(existsSync(secretsPath)).toBe(true);
    expect(statSync(secretsPath).mode & 0o777).toBe(0o600);
    expect(readSecretVarFromFile("OPENROUTER_API_KEY", secretsPath)).toBe(
      "sk-or-v1-LEGACY-SUPER-SECRET-999",
    );
  });

  it("rejects saving plaintext secret fields inside config.json", () => {
    expect(() =>
      saveUserConfig(
        {
          active_backend: "openrouter",
          execution_kind: "api_runtime",
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          ...({ api_key: "sk-should-fail" } as any),
        },
        { configPath },
      ),
    ).toThrow(/SECURITY_VIOLATION/);
  });

  it("applies environment variable overrides without mutating disk config", () => {
    saveUserConfig(
      {
        active_backend: "cursor",
        execution_kind: "cli_harness",
        model: "default",
      },
      { configPath },
    );

    const loaded = loadUserConfig({
      configPath,
      secretsPath,
      env: {
        EVOLVELOOP_BACKEND: "openrouter",
        EVOLVELOOP_OPENROUTER_MODEL: "anthropic/claude-3.5-sonnet",
      },
    });

    expect(loaded.source).toBe("file+env");
    expect(loaded.env_overrides).toEqual([
      "EVOLVELOOP_BACKEND",
      "EVOLVELOOP_OPENROUTER_MODEL",
    ]);
    expect(loaded.effective?.active_backend).toBe("openrouter");
    expect(loaded.effective?.execution_kind).toBe("api_runtime");
    expect(loaded.effective?.model).toBe("anthropic/claude-3.5-sonnet");
    // Disk remains unchanged
    expect(loaded.stored?.active_backend).toBe("cursor");
    expect(loaded.stored?.model).toBe("default");
  });

  it("updates model via updateUserConfigModel and fails honestly when no config exists", () => {
    expect(() =>
      updateUserConfigModel("openai/gpt-4o-mini", { configPath, secretsPath, env: {} }),
    ).toThrow(/NO_USER_CONFIG/);

    saveUserConfig(
      {
        active_backend: "openrouter",
        execution_kind: "api_runtime",
        model: "openai/gpt-4o-mini",
      },
      { configPath },
    );

    const updated = updateUserConfigModel("anthropic/claude-3.5-sonnet", {
      configPath,
      secretsPath,
      env: {},
    });
    expect(updated.config.model).toBe("anthropic/claude-3.5-sonnet");
    expect(updated.config.active_backend).toBe("openrouter");
  });

  it("reports incomplete or malformed config.json cleanly in issues", () => {
    saveUserConfig(
      { active_backend: "cursor", execution_kind: "cli_harness" },
      { configPath },
    );
    writeFileSync(configPath, JSON.stringify({ model: "only-model" }), "utf-8");

    const incomplete = loadUserConfig({ configPath, secretsPath, env: {} });
    expect(incomplete.stored).toBeNull();
    expect(incomplete.effective).toBeNull();
    expect(incomplete.issues.some((i) => i.includes("incomplete"))).toBe(true);

    writeFileSync(configPath, "{not-valid-json", "utf-8");
    const malformed = loadUserConfig({ configPath, secretsPath, env: {} });
    expect(malformed.stored).toBeNull();
    expect(malformed.issues.some((i) => i.includes("Failed to parse"))).toBe(true);
  });

  it("resolves secret precedence (env > secrets.env) and never exposes values in sanitizeConfigForDisplay", () => {
    writeSecretVarSecure("OPENROUTER_API_KEY", "sk-from-secrets-file", secretsPath);
    const saved = saveUserConfig(
      {
        active_backend: "openrouter",
        execution_kind: "api_runtime",
        model: "openai/gpt-4o-mini",
        credential_ref: {
          kind: "secrets_env",
          env_var: "OPENROUTER_API_KEY",
          secrets_path: secretsPath,
        },
      },
      { configPath },
    );

    const fromFile = resolveSecretVar(["EVOLVELOOP_OPENROUTER_API_KEY", "OPENROUTER_API_KEY"], {
      env: {},
      secretsPath,
    });
    expect(fromFile.source).toBe("secrets_env");
    expect(fromFile.value).toBe("sk-from-secrets-file");

    const fromEnv = resolveSecretVar(["EVOLVELOOP_OPENROUTER_API_KEY", "OPENROUTER_API_KEY"], {
      env: { OPENROUTER_API_KEY: "sk-from-env-override" },
      secretsPath,
    });
    expect(fromEnv.source).toBe("env");
    expect(fromEnv.value).toBe("sk-from-env-override");

    const displayPresent = sanitizeConfigForDisplay(saved.config, {
      env: {},
      secretsPath,
    });
    expect(displayPresent.credential_status).toBe("present");
    expect(JSON.stringify(displayPresent)).not.toContain("sk-from-secrets-file");

    const displayMissing = sanitizeConfigForDisplay(
      {
        ...saved.config,
        credential_ref: {
          kind: "secrets_env",
          env_var: "OPENROUTER_API_KEY",
          secrets_path: join(tmp, "missing-secrets.env"),
        },
      },
      { env: {}, secretsPath: join(tmp, "missing-secrets.env") },
    );
    expect(displayMissing.credential_status).toBe("missing");
  });
});
