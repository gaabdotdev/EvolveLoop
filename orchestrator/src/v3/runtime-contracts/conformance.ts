/**
 * V5.1 M03 — Adapter conformance helpers.
 * Suite verifies declared capabilities/operations honesty — not universal pause/stream.
 */

import type { ExecutorHandle } from "./executor.js";
import type {
  ExecutorOperation,
  OperationResult,
  ProviderManifest,
} from "./types.js";

export interface ConformanceCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export interface ConformanceReport {
  kind: "ConformanceReport";
  executor_id: string;
  checks: ConformanceCheck[];
  passed: boolean;
}

const OPTIONAL_OPS: readonly ExecutorOperation[] = [
  "pause",
  "resume",
  "stream",
  "readOutput",
  "detach",
  "attach",
  "recover",
];

/**
 * Run contract checks against an ExecutorHandle + its manifest.
 */
export function runAdapterConformance(
  handle: ExecutorHandle,
  manifest: ProviderManifest = handle.manifest,
): ConformanceReport {
  const checks: ConformanceCheck[] = [];

  checks.push({
    name: "executor_id_matches_manifest",
    passed: handle.executor_id === manifest.executor_id,
    detail: `${handle.executor_id} vs ${manifest.executor_id}`,
  });

  checks.push({
    name: "declares_capabilities",
    passed: manifest.capabilities.length > 0,
    detail: `count=${manifest.capabilities.length}`,
  });

  checks.push({
    name: "declares_operations",
    passed: manifest.supported_operations.length > 0,
    detail: `count=${manifest.supported_operations.length}`,
  });

  // Required baseline ops for any executor that can start work.
  for (const op of ["discover", "describe", "healthCheck", "capabilities"] as const) {
    const result = invokeOp(handle, op);
    checks.push({
      name: `baseline_${op}`,
      passed: result.supported && result.accepted,
      detail: `${result.code}: ${result.message}`,
    });
  }

  // Honesty: unsupported ops must return supported=false, not fake success.
  for (const op of OPTIONAL_OPS) {
    const declared = manifest.supported_operations.includes(op);
    const result = invokeOp(handle, op, "att-conformance");
    if (!declared) {
      checks.push({
        name: `honest_unsupported_${op}`,
        passed: result.supported === false && result.code === "unsupported",
        detail: `declared=false supported=${result.supported} code=${result.code}`,
      });
    } else {
      checks.push({
        name: `declared_supported_${op}`,
        passed: result.supported === true,
        detail: `declared=true supported=${result.supported}`,
      });
    }
  }

  // pause capability ↔ operation consistency already validated at manifest time;
  // runtime: if pause not declared, must not complete pause as success.
  if (!manifest.supported_operations.includes("pause")) {
    const pauseRes = handle.pause("att-conformance");
    checks.push({
      name: "no_fake_pause",
      passed:
        pauseRes.supported === false &&
        pauseRes.completed === false &&
        pauseRes.code === "unsupported",
      detail: pauseRes.message,
    });
  }

  // cancel accepted ≠ terminated — if cancel supported, completed may be false.
  if (manifest.supported_operations.includes("cancel")) {
    const cancelRes = handle.cancel("att-conformance-cancel");
    checks.push({
      name: "cancel_accepted_not_terminated",
      passed:
        cancelRes.supported === true &&
        cancelRes.accepted === true &&
        (cancelRes.completed === false ||
          cancelRes.limitations.some((l) => /terminated|alive/i.test(l))),
      detail: `completed=${cancelRes.completed} observed=${cancelRes.observed_state}`,
    });
  }

  return {
    kind: "ConformanceReport",
    executor_id: manifest.executor_id,
    checks,
    passed: checks.every((c) => c.passed),
  };
}

function invokeOp(
  handle: ExecutorHandle,
  op: ExecutorOperation,
  attemptId = "att-x",
): OperationResult {
  switch (op) {
    case "discover":
      return handle.discover();
    case "describe":
      return handle.describe();
    case "healthCheck":
      return handle.healthCheck();
    case "capabilities":
      return handle.capabilities().result;
    case "prepare":
      return handle.prepare({
        work_id: "w",
        task_id: "t",
        attempt_id: attemptId,
        required_capabilities: [],
      });
    case "start":
    case "invoke":
      return handle.start({
        work_id: "w",
        task_id: "t",
        attempt_id: attemptId,
        required_capabilities: [],
      });
    case "inspect":
      return handle.inspect(attemptId);
    case "stream":
      return handle.stream(attemptId);
    case "readOutput":
      return handle.readOutput(attemptId);
    case "pause":
      return handle.pause(attemptId);
    case "cancel":
      return handle.cancel(attemptId);
    case "terminate":
      return handle.terminate(attemptId);
    case "resume":
      return handle.resume(attemptId);
    case "recover":
      return handle.recover(attemptId);
    case "detach":
      return handle.detach(attemptId);
    case "attach":
      return handle.attach(attemptId);
    default: {
      const _e: never = op;
      return _e;
    }
  }
}
