/**
 * Second live run aimed at a failed validation and a repair turn.
 * Local Ollama only. Does not write host config.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { campaignIsolationEnv } from "../dist/config/campaign-env.js";
import { runIntentFlow } from "../dist/v3/intake/intent-flow.js";
import { startAuthorizedExecution } from "../dist/v3/evolve-shell/shell-start-execution.js";

const repoRoot = resolve("..");
const evidenceDir = join(repoRoot, "docs/v6/V6.4/benchmarks/evidence");
Object.assign(process.env, campaignIsolationEnv(repoRoot), {
  EVOLVELOOP_OLLAMA_MODEL: "qwen3:8b",
  OLLAMA_MODEL: "qwen3:8b",
});

const workspace = mkdtempSync(join(tmpdir(), "v64-repair-"));
writeFileSync(
  join(workspace, "package.json"),
  JSON.stringify(
    { name: "v64-repair-fixture", version: "0.0.1", type: "module", scripts: { test: "node --test test.mjs" } },
    null,
    2,
  ),
);
writeFileSync(
  join(workspace, "test.mjs"),
  `import test from "node:test";
import assert from "node:assert/strict";
import { add } from "./lib.mjs";

test("add sums both pairs", () => {
  assert.equal(add(2, 3), 5);
  assert.equal(add(10, 1), 11);
});
`,
);
writeFileSync(
  join(workspace, "lib.mjs"),
  `export function add(a, b) {
  return a - b;
}
`,
);
const git = (args) => execFileSync("git", ["-C", workspace, ...args], { stdio: "pipe" });
git(["init"]);
git(["config", "user.email", "v64-gate@local"]);
git(["config", "user.name", "v64-gate"]);
git(["add", "package.json", "test.mjs"]);
git(["commit", "-m", "tracked test"]);
const configPath = join(workspace, ".evolveloop", "user-config.json");
mkdirSync(join(workspace, ".evolveloop"), { recursive: true });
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

const intent = "backend add must return plus";
const intake = runIntentFlow({
  workspace,
  intent,
  answers: ["ok", "ok", "ok", "ok", "ok"],
  confirm_mso: true,
  persist: true,
});
if (intake.kind !== "goal_contract") {
  console.log(JSON.stringify({ repair: "intake_blocked", intake_kind: intake.kind }));
  process.exit(0);
}
const started = Date.now();
const lines = [];
const result = await startAuthorizedExecution({
  workspace,
  write: (line) => {
    lines.push(line);
    console.error(line);
  },
  enable_ai_verifier: true,
  max_repairs: 2,
  configOptions: { configPath, env: process.env },
});
const lib = existsSync(join(workspace, "lib.mjs")) ? readFileSync(join(workspace, "lib.mjs"), "utf-8") : "";
const eventsPath = join(workspace, ".evolveloop", "execution-events.jsonl");
const events = existsSync(eventsPath)
  ? readFileSync(eventsPath, "utf-8").split("\n").filter(Boolean).map((line) => JSON.parse(line))
  : [];
const specialists = existsSync(join(workspace, ".evolveloop", "specialist-runs.json"))
  ? JSON.parse(readFileSync(join(workspace, ".evolveloop", "specialist-runs.json"), "utf-8"))
  : null;
const evidence = {
  kind: "v64_repair_cycle",
  mock: false,
  workspace,
  latency_ms: Date.now() - started,
  objective: intent,
  result: {
    delivery: result.delivery ?? null,
    mso_state: result.mso_state ?? null,
    message_pt: result.message_pt,
    repair_attempts: result.repair_attempts ?? 0,
    continuation: result.continuation ?? null,
    model_used: result.model_used ?? null,
  },
  lib_returns_sum: lib.includes("a + b") || lib.includes("a+b"),
  lib_mjs: lib,
  specialists: specialists
    ? specialists.runs.map((run) => ({
        profile_id: run.profile_id,
        status: run.status,
        tools: (run.tool_trace ?? []).map((item) => item.name),
      }))
    : [],
  event_types: events.map((event) => event.type),
  recovery_events: events
    .filter((event) => String(event.type).startsWith("recovery") || String(event.summary).includes("verifier"))
    .map((event) => ({ type: event.type, summary: event.summary, metadata: event.metadata ?? null })),
  log_tail: lines.slice(-40),
};
writeFileSync(join(evidenceDir, "m06-repair-cycle.json"), JSON.stringify(evidence, null, 2));
console.log(
  JSON.stringify({
    repair_attempts: evidence.result.repair_attempts,
    delivery: evidence.result.delivery,
    lib_returns_sum: evidence.lib_returns_sum,
    specialists: evidence.specialists.map((run) => run.profile_id),
  }),
);
