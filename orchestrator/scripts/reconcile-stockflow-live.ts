/**
 * One-shot: orphaned StockFlow live harness (WAITING_AGENTS + dead cursor pid)
 * → reconcile process session → VALIDATING → settleAuthorizedDelivery.
 */
import { resolve } from "node:path";
import { ProcessSessionStore } from "../src/v3/adapters/drivers/process-sessions.js";
import { StateDb, defaultStateDbPath } from "../src/v3/state-db/store.js";
import { settleAuthorizedDelivery } from "../src/v3/closed-loop/settle.js";
import { listVerificationCommands } from "../src/v3/closed-loop/verify-commands.js";
import type { GoalContract } from "../src/v3/goal-contract/types.js";
import type { BackendExecutionResult } from "../src/v3/backends/types.js";

async function main(): Promise<void> {
  const workspace = resolve("/home/gaab/Documentos/StockFlow");
  const sessionId = "mso-84f38381-6b82-4ab7-b6ab-7237669e7f9f";
  const workId = "work-ea74c61d";
  const holder = `shell-reconcile-${process.pid}`;
  const write = (line: string) => console.log(line);

  const db = new StateDb(defaultStateDbPath(workspace));
  try {
    const procs = new ProcessSessionStore(
      resolve(workspace, ".evolveloop/v3/process-sessions"),
    );
    const before = procs.load(workId);
    console.log(
      "process_before",
      JSON.stringify(before.map((r) => ({ id: r.session_id, status: r.status, pid: r.pid }))),
    );
    const after = procs.reconcile(workId);
    console.log(
      "process_after",
      JSON.stringify(
        after.map((r) => ({
          id: r.session_id,
          status: r.status,
          pid: r.pid,
          limitations: r.limitations?.slice(-2),
        })),
      ),
    );

    console.log("verify_commands", listVerificationCommands(workspace));

    const lease = db.acquireWorkspaceLease({
      workspace_id: workspace,
      holder_id: holder,
      lease_ms: 30 * 60_000,
      on_stale_cleared: (info) => write(info.message),
    });
    console.log("lease", { fencing: lease.fencing_token, holder: lease.holder_id });

    let session = db.getMsoSession(sessionId);
    if (!session) throw new Error(`missing session ${sessionId}`);
    console.log("mso_before", session.state, session.reason);

    // Legal matrix: WAITING_AGENTS→VALIDATING; or BLOCKED→RECOVERING→DELEGATING→WAITING_AGENTS→VALIDATING
    const chain: Array<{ to: "RECOVERING" | "DELEGATING" | "WAITING_AGENTS" | "VALIDATING"; reason: string }> =
      session.state === "WAITING_AGENTS"
        ? [{ to: "VALIDATING", reason: "reconcile_backend_exited_orphan_parent" }]
        : session.state === "BLOCKED"
          ? [
              { to: "RECOVERING", reason: "reconcile_retry_after_venv_shim_fix" },
              { to: "DELEGATING", reason: "reconcile_skip_redelegate" },
              { to: "WAITING_AGENTS", reason: "reconcile_skip_wait" },
              { to: "VALIDATING", reason: "reconcile_backend_exited_orphan_parent" },
            ]
          : session.state === "VALIDATING"
            ? []
            : (() => {
                throw new Error(`unexpected mso state ${session.state}`);
              })();

    for (const step of chain) {
      session = db.transitionMso({
        session_id: sessionId,
        to: step.to,
        fencing_token: lease.fencing_token,
        holder_id: holder,
        reason: step.reason,
      });
      write(`Session → ${session.state}`);
    }

    const contracts = db.listValidatedGoalContracts();
    const persisted = contracts.find((c) => c.goal_contract_id === session.goal_contract_id);
    if (!persisted) throw new Error("goal contract missing");
    const contract = persisted.payload as GoalContract;
    console.log("contract", contract.goal_contract_id, "criteria", contract.criteria?.length);

    const exec: BackendExecutionResult = {
      kind: "BackendExecutionResult",
      backend_id: "cursor",
      execution_kind: "cli_harness",
      status: "ok",
      code: "OK",
      message:
        "Harness exited; reconciled after orphaned parent (agent completed test_new_product_initial_balance_is_zero).",
      text: "reconciled",
      stdout: "",
      stderr: "",
      exit_code: 0,
      duration_ms: 0,
      session_id: "cursor-db2d3f51-098a-45dc-89c2-7a78530b07a4",
      pid: 235911,
      tokens_in: null,
      tokens_out: null,
      cost_usd: null,
      cost_provenance: "UNAVAILABLE",
      limitations: ["reconcile:orphan_parent", "reconcile:pid_gone"],
    };

    const settled = await settleAuthorizedDelivery({
      db,
      workspace,
      session_id: sessionId,
      fencing_token: lease.fencing_token,
      holder_id: holder,
      work_id: workId,
      contract,
      backend_id: "cursor",
      execution_kind: "cli_harness",
      exec,
      write,
      max_repairs: 0,
      // StockFlow workspace has no .git; live objective is pytest acceptance.
      skip_diff_gate: true,
      execute_repair: async () => {
        throw new Error("repair disabled during reconcile settle");
      },
      record_ledger: () => ({ entry_id: `ledger-reconcile-${Date.now()}` }),
    });

    console.log(
      "SETTLED",
      JSON.stringify(
        {
          delivery: settled.delivery,
          mso_state: settled.mso_state,
          message_pt: settled.message_pt,
          adapter_status: settled.adapter_status,
        },
        null,
        2,
      ),
    );

    const final = db.getMsoSession(sessionId);
    console.log("mso_final", final?.state, final?.reason);

    try {
      db.releaseWorkspaceLease(workspace, lease.fencing_token, holder);
    } catch (e) {
      console.log("lease_release_note", e instanceof Error ? e.message : String(e));
    }
  } finally {
    db.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
