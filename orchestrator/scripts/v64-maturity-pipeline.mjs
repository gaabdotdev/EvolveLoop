/**
 * Live local pipeline. No OpenRouter call. No host config writes.
 * Usage, from orchestrator/: node scripts/v64-maturity-pipeline.mjs
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { campaignIsolationEnv } from "../dist/config/campaign-env.js";
import { dispatchAiVerifier, completeWithLocalVerifier } from "../dist/v3/closed-loop/verifier.js";
import { HierarchicalBudgetPool } from "../dist/v3/token-economy/v62/budget-inheritance.js";
import { runIntentFlow } from "../dist/v3/intake/intent-flow.js";
import { startAuthorizedExecution } from "../dist/v3/evolve-shell/shell-start-execution.js";

const repoRoot = resolve("..");
const evidenceDir = join(repoRoot, "docs/v6/V6.4/benchmarks/evidence");
mkdirSync(evidenceDir, { recursive: true });
Object.assign(process.env, campaignIsolationEnv(repoRoot), {
  EVOLVELOOP_OLLAMA_MODEL: "qwen3:8b",
  OLLAMA_MODEL: "qwen3:8b",
});

const intent =
  "The backend developer and the frontend developer must edit only lib.mjs so add returns a plus b and npm test passes. Do not edit test.mjs.";

function git(workspace, args) {
  execFileSync("git", ["-C", workspace, ...args], { stdio: "pipe" });
}

function makeWorkspace() {
  const workspace = mkdtempSync(join(tmpdir(), "v64-gate-"));
  writeFileSync(
    join(workspace, "package.json"),
    JSON.stringify({ name: "v64-gate-fixture", version: "0.0.1", type: "module", scripts: { test: "node --test test.mjs" } }, null, 2),
  );
  writeFileSync(
    join(workspace, "test.mjs"),
    `import test from "node:test";
import assert from "node:assert/strict";
import { add } from "./lib.mjs";

test("add sums", () => {
  assert.equal(add(2, 3), 5);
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
  git(workspace, ["init"]);
  git(workspace, ["config", "user.email", "v64-gate@local"]);
  git(workspace, ["config", "user.name", "v64-gate"]);
  git(workspace, ["add", "package.json", "test.mjs"]);
  git(workspace, ["commit", "-m", "tracked test"]);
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
  return { workspace, configPath };
}

const failPool = new HierarchicalBudgetPool("m03-fail", {
  max_tokens: 8_000,
  verification_reserve_ratio: 0.15,
});
const failLedger = [];
const failScope = "m03-fail:verifier";
failPool.allocateChild({
  scope_id: failScope,
  parent_scope_id: failPool.getRunScopeId(),
  role: "verifier",
  requested_limits: { max_tokens: 2_000 },
});
const failStarted = Date.now();
const failVerdict = await dispatchAiVerifier({
  pkg: {
    task_id: "task-fail",
    objective: "add(2, 3) must be 5",
    criteria: ["lib.mjs exports add and returns a plus b"],
    diff_excerpt: "export function add(a, b) { return a - b; }",
    test_results: "test exit=1 expected 5 got -1",
    evidence_refs: ["lib.mjs"],
    constraints: ["do not edit test.mjs"],
    worker_session_id: "worker-fail",
    verifier_session_id: "verifier-fail",
    worker_model: "qwen3:8b",
  },
  complete: (prompt) =>
    completeWithLocalVerifier({
      prompt,
      pool: failPool,
      ledger: failLedger,
      runId: "m03-fail",
      scopeId: failScope,
    }),
});
writeFileSync(
  join(evidenceDir, "m03-verifier-fail.json"),
  JSON.stringify(
    {
      kind: "v64_verifier_fail_case",
      mock: false,
      latency_ms: Date.now() - failStarted,
      verdict: failVerdict,
      ledger: failLedger,
    },
    null,
    2,
  ),
);
console.log(JSON.stringify({ fail_verdict: failVerdict.verdict, limitation: failVerdict.limitation ?? null }));

const { workspace, configPath } = makeWorkspace();
const lines = [];
const started = Date.now();
const intake = runIntentFlow({
  workspace,
  intent,
  answers: ["ok", "ok", "ok", "ok", "ok"],
  confirm_mso: true,
  persist: true,
});
if (intake.kind !== "goal_contract") {
  writeFileSync(
    join(evidenceDir, "m09-pipeline.json"),
    JSON.stringify({ kind: "v64_pipeline", mock: false, intake_kind: intake.kind, workspace }, null, 2),
  );
  console.log(JSON.stringify({ pipeline: "intake_blocked", intake_kind: intake.kind }));
  process.exit(0);
}

const result = await startAuthorizedExecution({
  workspace,
  write: (line) => {
    lines.push(line);
    console.error(line);
  },
  enable_ai_verifier: true,
  configOptions: { configPath, env: process.env },
});
const lib = existsSync(join(workspace, "lib.mjs")) ? readFileSync(join(workspace, "lib.mjs"), "utf-8") : "";
const ledgerPath = join(workspace, ".evolveloop", "global-token-ledger.json");
const runsPath = join(workspace, ".evolveloop", "specialist-runs.json");
const eventsPath = join(workspace, ".evolveloop", "execution-events.jsonl");
const ledger = existsSync(ledgerPath) ? JSON.parse(readFileSync(ledgerPath, "utf-8")) : null;
const specialists = existsSync(runsPath) ? JSON.parse(readFileSync(runsPath, "utf-8")) : null;
const events = existsSync(eventsPath)
  ? readFileSync(eventsPath, "utf-8")
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean)
  : [];
const evidence = {
  kind: "v64_pipeline",
  mock: false,
  provider: "ollama",
  model: "qwen3:8b",
  workspace,
  latency_ms: Date.now() - started,
  intake_kind: intake.kind,
  goal_contract_id: intake.contract?.goal_contract_id ?? null,
  result: {
    started: result.started,
    message_pt: result.message_pt,
    mso_state: result.mso_state ?? null,
    delivery: result.delivery ?? null,
    repair_attempts: result.repair_attempts ?? 0,
    continuation: result.continuation ?? null,
    backend_id: result.backend_id ?? null,
    model_used: result.model_used ?? null,
  },
  lib_mjs: lib,
  lib_returns_sum: lib.includes("a + b") || lib.includes("a+b"),
  ledger_roles: ledger
    ? [...new Set(ledger.entries.map((entry) => entry.role))]
    : [],
  ledger_cost_classes: ledger
    ? ledger.entries.map((entry) => ({
        role: entry.role,
        cost_class: entry.cost_class,
        cost_usd: entry.cost_usd,
        total_tokens: entry.total_tokens,
      }))
    : [],
  specialists: specialists
    ? {
        scheduled: specialists.scheduled,
        runs: specialists.runs.map((run) => ({
          profile_id: run.profile_id,
          role: run.role,
          status: run.status,
          tools: (run.tool_trace ?? []).map((item) => ({ name: item.name, status: item.status })),
        })),
      }
    : null,
  event_types: events.map((event) => event.type),
  log_tail: lines.slice(-30),
};
writeFileSync(join(evidenceDir, "m09-pipeline.json"), JSON.stringify(evidence, null, 2));
console.log(
  JSON.stringify({
    pipeline: result.delivery ?? result.mso_state ?? "no_delivery",
    repair_attempts: result.repair_attempts ?? 0,
    lib_returns_sum: evidence.lib_returns_sum,
    roles: evidence.ledger_roles,
    specialists: evidence.specialists?.runs?.map((run) => run.profile_id) ?? [],
  }),
);
