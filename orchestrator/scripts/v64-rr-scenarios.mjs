/**
 * V6.4 Recovery Reliability — real Ollama scenarios A/B/C.
 * Disposable workspaces only. No OpenRouter. Does not touch TaskFlow/StockFlow/DevPulse.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { campaignIsolationEnv } from "../dist/config/campaign-env.js";
import { runIntentFlow } from "../dist/v3/intake/intent-flow.js";
import { startAuthorizedExecution } from "../dist/v3/evolve-shell/shell-start-execution.js";

const repoRoot = resolve("..");
const evidenceDir = join(repoRoot, "docs/v6/V6.4/benchmarks/evidence");
mkdirSync(evidenceDir, { recursive: true });

Object.assign(process.env, campaignIsolationEnv(repoRoot), {
  EVOLVELOOP_OLLAMA_MODEL: "qwen3:8b",
  OLLAMA_MODEL: "qwen3:8b",
});

function git(ws, args) {
  return execFileSync("git", ["-C", ws, ...args], { stdio: "pipe" });
}

function writeConfig(ws) {
  const configPath = join(ws, ".evolveloop", "user-config.json");
  mkdirSync(join(ws, ".evolveloop"), { recursive: true });
  writeFileSync(
    configPath,
    JSON.stringify(
      {
        schema_version: 2,
        active_backend: "ollama",
        execution_kind: "api_runtime",
        model: "qwen3:8b",
        updated_at: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
  process.env.EVOLVELOOP_USER_CONFIG_PATH = configPath;
  return configPath;
}

function collectEvents(ws) {
  const eventsPath = join(ws, ".evolveloop", "execution-events.jsonl");
  if (!existsSync(eventsPath)) return [];
  return readFileSync(eventsPath, "utf-8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

async function runScenario(spec) {
  const workspace = mkdtempSync(join(tmpdir(), spec.prefix));
  for (const [rel, body] of Object.entries(spec.files)) {
    const abs = join(workspace, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, body);
  }
  git(workspace, ["init"]);
  git(workspace, ["config", "user.email", "v64-rr@local"]);
  git(workspace, ["config", "user.name", "v64-rr"]);
  if (spec.tracked?.length) {
    git(workspace, ["add", ...spec.tracked]);
    git(workspace, ["commit", "-m", "tracked fixture"]);
  } else {
    // Ensure git repo exists even if everything stays untracked.
    writeFileSync(join(workspace, ".gitkeep"), "");
    git(workspace, ["add", ".gitkeep"]);
    git(workspace, ["commit", "-m", "empty tracked root"]);
  }

  const configPath = writeConfig(workspace);
  const intake = runIntentFlow({
    workspace,
    intent: spec.intent,
    answers: ["ok", "ok", "ok", "ok", "ok"],
    confirm_mso: true,
    persist: true,
  });
  if (intake.kind !== "goal_contract") {
    return {
      scenario: spec.id,
      mock: false,
      workspace,
      blocked: "intake",
      intake_kind: intake.kind,
    };
  }

  const started = Date.now();
  const lines = [];
  const result = await startAuthorizedExecution({
    workspace,
    write: (line) => {
      lines.push(line);
      console.error(`[${spec.id}] ${line}`);
    },
    enable_ai_verifier: true,
    max_repairs: spec.max_repairs ?? 3,
    configOptions: { configPath, env: process.env },
  });

  const events = collectEvents(workspace);
  const libPath = join(workspace, spec.check_file ?? "lib.mjs");
  const lib = existsSync(libPath) ? readFileSync(libPath, "utf-8") : "";
  const historyDir = join(workspace, ".evolveloop", "repair-history");
  let history = [];
  if (existsSync(historyDir)) {
    const { readdirSync } = await import("node:fs");
    for (const name of readdirSync(historyDir)) {
      if (!name.endsWith(".json")) continue;
      try {
        history = history.concat(JSON.parse(readFileSync(join(historyDir, name), "utf-8")));
      } catch {
        /* ignore */
      }
    }
  }

  const dockerEvidence = [];
  const dockerRoot = join(workspace, ".evolveloop", "docker-evidence");
  if (existsSync(dockerRoot)) {
    const { readdirSync } = await import("node:fs");
    for (const id of readdirSync(dockerRoot)) {
      const path = join(dockerRoot, id, "evidence.json");
      if (existsSync(path)) dockerEvidence.push(JSON.parse(readFileSync(path, "utf-8")));
    }
  }

  const evidence = {
    kind: "v64_recovery_reliability",
    scenario: spec.id,
    mock: false,
    provider: "ollama",
    model: "qwen3:8b",
    workspace,
    latency_ms: Date.now() - started,
    objective: spec.intent,
    result: {
      delivery: result.delivery ?? null,
      mso_state: result.mso_state ?? null,
      message_pt: result.message_pt,
      repair_attempts: result.repair_attempts ?? 0,
      continuation: result.continuation ?? null,
      model_used: result.model_used ?? null,
    },
    check: {
      file: spec.check_file ?? "lib.mjs",
      body: lib,
      passes_predicate: spec.predicate(lib),
    },
    repair_history: history,
    event_types: events.map((e) => e.type),
    recovery_events: events
      .filter((e) => String(e.type).startsWith("recovery"))
      .map((e) => ({ type: e.type, summary: e.summary, metadata: e.metadata ?? null })),
    docker_evidence: dockerEvidence,
    log_tail: lines.slice(-50),
  };

  writeFileSync(join(evidenceDir, spec.out), `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(
    JSON.stringify({
      scenario: spec.id,
      delivery: evidence.result.delivery,
      repair_attempts: evidence.result.repair_attempts,
      passes_predicate: evidence.check.passes_predicate,
      no_effect: evidence.recovery_events.some((e) => e.type === "recovery.no_effect"),
      strategy_updated: evidence.recovery_events.some((e) => e.type === "recovery.strategy_updated"),
      out: spec.out,
    }),
  );
  return evidence;
}

const packageJson = JSON.stringify(
  {
    name: "v64-rr-fixture",
    version: "0.0.1",
    type: "module",
    scripts: { test: "node --test test.mjs" },
  },
  null,
  2,
);

const scenarios = [
  {
    id: "A",
    prefix: "v64-rr-a-",
    out: "rr-test-a-simple.json",
    intent: "backend add must return the sum of both arguments",
    max_repairs: 3,
    tracked: ["package.json", "test.mjs"],
    check_file: "lib.mjs",
    predicate: (lib) => lib.includes("a + b") || lib.includes("a+b"),
    files: {
      "package.json": packageJson,
      "test.mjs": `import test from "node:test";
import assert from "node:assert/strict";
import { add } from "./lib.mjs";
test("add sums", () => {
  assert.equal(add(2, 3), 5);
  assert.equal(add(10, 1), 11);
});
`,
      "lib.mjs": `export function add(a, b) {
  return a - b;
}
`,
    },
  },
  {
    id: "B",
    prefix: "v64-rr-b-",
    out: "rr-test-b-untracked.json",
    intent: "fix untracked lib.mjs so add returns plus not minus",
    max_repairs: 3,
    tracked: ["package.json", "test.mjs"],
    check_file: "lib.mjs",
    predicate: (lib) => lib.includes("a + b") || lib.includes("a+b"),
    files: {
      "package.json": packageJson,
      "test.mjs": `import test from "node:test";
import assert from "node:assert/strict";
import { add } from "./lib.mjs";
test("add untracked source", () => assert.equal(add(4, 1), 5));
`,
      "lib.mjs": `export function add(a, b) {
  return a - b;
}
`,
    },
  },
  {
    id: "C",
    prefix: "v64-rr-c-",
    out: "rr-test-c-persistent.json",
    intent: "make add and mul both correct: add sums, mul multiplies",
    max_repairs: 3,
    tracked: ["package.json", "test.mjs"],
    check_file: "lib.mjs",
    predicate: (lib) =>
      (lib.includes("a + b") || lib.includes("a+b")) &&
      (lib.includes("a * b") || lib.includes("a*b")),
    files: {
      "package.json": packageJson,
      "test.mjs": `import test from "node:test";
import assert from "node:assert/strict";
import { add, mul } from "./lib.mjs";
test("add", () => assert.equal(add(2, 3), 5));
test("mul", () => assert.equal(mul(2, 3), 6));
`,
      "lib.mjs": `export function add(a, b) {
  return a - b;
}
export function mul(a, b) {
  return a + b;
}
`,
    },
  },
];

const only = process.argv[2];
const selected = only ? scenarios.filter((s) => s.id === only) : scenarios;
const results = [];
for (const spec of selected) {
  console.error(`\n=== Scenario ${spec.id} ===`);
  results.push(await runScenario(spec));
}

writeFileSync(
  join(evidenceDir, "rr-scenarios-summary.json"),
  `${JSON.stringify(
    {
      kind: "v64_rr_scenarios_summary",
      at: new Date().toISOString(),
      results: results.map((r) => ({
        scenario: r.scenario,
        delivery: r.result?.delivery ?? null,
        repair_attempts: r.result?.repair_attempts ?? null,
        passes_predicate: r.check?.passes_predicate ?? false,
        workspace: r.workspace,
        out: scenarios.find((s) => s.id === r.scenario)?.out,
      })),
    },
    null,
    2,
  )}\n`,
);
