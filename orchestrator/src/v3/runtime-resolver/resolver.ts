/**
 * M01 — Canonical Runtime / Executor Resolver.
 *
 * Rules enforced:
 * 1. Selects NativeAgentRuntime when a native ModelProvider is available, healthy,
 *    compatible, and authorized (without requiring any external CLI).
 * 2. External adapters are explicit options requiring consent + authorization;
 *    binary presence alone (detected=true, consented=false) NEVER selects an adapter.
 * 3. Separates detection, health, compatibility, consent, and authorization.
 * 4. Records selection_reason and discarded_alternatives.
 * 5. Never performs silent fallback.
 */

import { authorizeInvoke } from "../governance-foundation/authorize-invoke.js";
import {
  EXECUTOR_CAPABILITY_MATRIX,
  type ExecutorCandidateEvaluation,
  type ExecutorCapabilities,
  type ExternalAdapterCandidateInput,
  type NativeRuntimeCandidateInput,
  type RuntimeResolutionResult,
  type RuntimeResolveRequest,
} from "./types.js";

function meetsCapabilities(
  actual: ExecutorCapabilities,
  required?: Array<keyof ExecutorCapabilities>,
): { ok: boolean; missing: string[] } {
  if (!required || required.length === 0) return { ok: true, missing: [] };
  const missing = required.filter((cap) => !actual[cap]);
  return { ok: missing.length === 0, missing };
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/, "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/, "").split(".").map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

async function evaluateNativeCandidate(
  req: RuntimeResolveRequest,
  native?: NativeRuntimeCandidateInput,
): Promise<ExecutorCandidateEvaluation> {
  const caps = EXECUTOR_CAPABILITY_MATRIX.native_agent_runtime!;
  if (!native?.provider) {
    return {
      executor_id: "native_agent_runtime",
      kind: "native_runtime",
      detected: false,
      healthy: false,
      compatible: false,
      consented: true,
      authorized: false,
      stage_failed: "detection",
      code: "PROVIDER_UNAVAILABLE",
      reason: "No native ModelProvider configured",
      capabilities: caps,
    };
  }

  let healthy = true;
  let healthMsg = "Native provider healthy";
  let healthCode = "OK";
  if (!req.dry_run) {
    try {
      const h = await native.provider.healthCheck();
      healthy = h.ok;
      healthMsg = h.message;
      healthCode = h.code;
    } catch (err) {
      healthy = false;
      healthMsg = err instanceof Error ? err.message : String(err);
      healthCode = "PROVIDER_UNAVAILABLE";
    }
  }

  if (!healthy) {
    const isAuth = /auth|key|401|unauthorized/i.test(`${healthCode} ${healthMsg}`);
    return {
      executor_id: "native_agent_runtime",
      kind: "native_runtime",
      detected: true,
      healthy: false,
      compatible: false,
      consented: true,
      authorized: false,
      stage_failed: "health",
      code: isAuth ? "AUTH_FAILED" : "PROVIDER_UNAVAILABLE",
      reason: `Native provider '${native.provider.provider_id}' unhealthy: ${healthMsg}`,
      capabilities: caps,
    };
  }

  const capCheck = meetsCapabilities(caps, req.required_capabilities);
  if (native.compatible === false || !capCheck.ok) {
    return {
      executor_id: "native_agent_runtime",
      kind: "native_runtime",
      detected: true,
      healthy: true,
      compatible: false,
      consented: true,
      authorized: false,
      stage_failed: "compatibility",
      code: !capCheck.ok ? "CAPABILITY_UNSUPPORTED" : "VERSION_INCOMPATIBLE",
      reason: !capCheck.ok
        ? `Missing required capabilities: ${capCheck.missing.join(", ")}`
        : "Native runtime marked incompatible",
      capabilities: caps,
    };
  }

  let authorized = native.authorized !== false;
  let authReason = "Native runtime authorized";
  if (authorized && req.policy && req.work_id && req.task_id) {
    const gov = authorizeInvoke({
      action: "model.invoke",
      identity: { principal_id: "operator", principal_kind: "operator" },
      work: { work_id: req.work_id, task_id: req.task_id },
      subject: { kind: "model", id: native.provider.provider_id },
      grant_source: "operator",
      policy: req.policy,
      workspace_root: req.workspace_root,
    });
    if (gov.verdict !== "allow") {
      authorized = false;
      authReason = gov.reason;
    }
  }

  if (!authorized) {
    return {
      executor_id: "native_agent_runtime",
      kind: "native_runtime",
      detected: true,
      healthy: true,
      compatible: true,
      consented: true,
      authorized: false,
      stage_failed: "authorization",
      code: "PERMISSION_DENIED",
      reason: authReason,
      capabilities: caps,
    };
  }

  return {
    executor_id: "native_agent_runtime",
    kind: "native_runtime",
    detected: true,
    healthy: true,
    compatible: true,
    consented: true,
    authorized: true,
    stage_failed: null,
    code: "RESOLVED",
    reason: `NativeAgentRuntime ready with provider '${native.provider.provider_id}' (no external CLI required)`,
    capabilities: caps,
  };
}

async function evaluateExternalCandidate(
  req: RuntimeResolveRequest,
  candidate: ExternalAdapterCandidateInput,
): Promise<ExecutorCandidateEvaluation> {
  const id = candidate.adapter.adapter_id;
  const baseCaps = EXECUTOR_CAPABILITY_MATRIX[id] ?? {
    code_edit: true,
    shell_exec: true,
    cancel: true,
    pause: false,
    resume: false,
    streaming: false,
    dry_run: true,
    health_check: true,
  };
  const caps: ExecutorCapabilities = { ...baseCaps, ...candidate.capabilities };

  let detected = candidate.binary_available ?? false;
  let healthy = false;
  let healthCode = "PROVIDER_UNAVAILABLE";
  let healthMsg = "Adapter not probed";

  if (req.dry_run) {
    detected = candidate.binary_available ?? true;
    healthy = true;
    healthCode = "DRY_RUN_OK";
    healthMsg = "dry_run: external binary not required";
  } else {
    const h = await candidate.adapter.healthCheck();
    detected = candidate.binary_available ?? Boolean(h.cli_path || h.ok);
    healthy = h.ok;
    healthCode = h.code;
    healthMsg = h.message;
  }

  if (!detected) {
    return {
      executor_id: id,
      kind: "external_adapter",
      detected: false,
      healthy: false,
      compatible: false,
      consented: candidate.consented,
      authorized: false,
      stage_failed: "detection",
      code: "PROVIDER_UNAVAILABLE",
      reason: `External adapter '${id}' binary not detected (${healthMsg})`,
      capabilities: caps,
    };
  }

  if (!healthy) {
    return {
      executor_id: id,
      kind: "external_adapter",
      detected: true,
      healthy: false,
      compatible: false,
      consented: candidate.consented,
      authorized: false,
      stage_failed: "health",
      code: healthCode === "CLI_NOT_AVAILABLE" ? "PROVIDER_UNAVAILABLE" : healthCode,
      reason: `External adapter '${id}' failed health check: ${healthMsg}`,
      capabilities: caps,
    };
  }

  const capCheck = meetsCapabilities(caps, req.required_capabilities);
  const versionOk =
    !candidate.min_version ||
    !candidate.detected_version ||
    compareSemver(candidate.detected_version, candidate.min_version) >= 0;

  if (!capCheck.ok || !versionOk) {
    return {
      executor_id: id,
      kind: "external_adapter",
      detected: true,
      healthy: true,
      compatible: false,
      consented: candidate.consented,
      authorized: false,
      stage_failed: "compatibility",
      code: !capCheck.ok ? "CAPABILITY_UNSUPPORTED" : "VERSION_INCOMPATIBLE",
      reason: !capCheck.ok
        ? `Missing required capabilities: ${capCheck.missing.join(", ")}`
        : `Version ${candidate.detected_version} < min ${candidate.min_version}`,
      capabilities: caps,
    };
  }

  // Binary presence/health is NEVER consent!
  if (!candidate.consented) {
    return {
      executor_id: id,
      kind: "external_adapter",
      detected: true,
      healthy: true,
      compatible: true,
      consented: false,
      authorized: false,
      stage_failed: "consent",
      code: "CONSENT_REQUIRED",
      reason: `External adapter '${id}' detected but operator consent not granted`,
      capabilities: caps,
    };
  }

  let authorized = candidate.authorized !== false;
  let authReason = `External adapter '${id}' consented and authorized`;
  if (authorized && req.policy && req.work_id && req.task_id) {
    const gov = authorizeInvoke({
      action: "process.spawn",
      identity: { principal_id: "operator", principal_kind: "operator" },
      work: { work_id: req.work_id, task_id: req.task_id },
      subject: { kind: "adapter", id },
      grant_source: "operator",
      policy: req.policy,
      consent: { adapter: true },
      workspace_root: req.workspace_root,
    });
    if (gov.verdict !== "allow") {
      authorized = false;
      authReason = gov.reason;
    }
  }

  if (!authorized) {
    return {
      executor_id: id,
      kind: "external_adapter",
      detected: true,
      healthy: true,
      compatible: true,
      consented: true,
      authorized: false,
      stage_failed: "authorization",
      code: "PERMISSION_DENIED",
      reason: authReason,
      capabilities: caps,
    };
  }

  return {
    executor_id: id,
    kind: "external_adapter",
    detected: true,
    healthy: true,
    compatible: true,
    consented: true,
    authorized: true,
    stage_failed: null,
    code: "RESOLVED",
    reason: authReason,
    capabilities: caps,
  };
}

/**
 * Canonical Runtime / Executor Resolver.
 */
export async function resolveExecutionRuntime(
  req: RuntimeResolveRequest,
): Promise<RuntimeResolutionResult> {
  const resolvedAt = new Date().toISOString();
  const evaluations: ExecutorCandidateEvaluation[] = [];

  const nativeEval = await evaluateNativeCandidate(req, req.native);
  evaluations.push(nativeEval);

  const externalMap = new Map<string, ExternalAdapterCandidateInput>();
  for (const ext of req.external_adapters ?? []) {
    externalMap.set(ext.adapter.adapter_id, ext);
    const extEval = await evaluateExternalCandidate(req, ext);
    evaluations.push(extEval);
  }

  // Case 1: Explicit preferred_executor specified -> NO silent fallback unless allow_explicit_fallback=true
  if (req.preferred_executor) {
    const preferredEval = evaluations.find((e) => e.executor_id === req.preferred_executor);
    if (!preferredEval) {
      return {
        resolved: false,
        selected: null,
        code: "PROVIDER_UNAVAILABLE",
        selection_reason: `Requested executor '${req.preferred_executor}' is not registered`,
        fallback_used: false,
        fallback_reason: null,
        discarded_alternatives: evaluations,
        evaluations,
        resolved_at: resolvedAt,
      };
    }

    if (preferredEval.stage_failed === null) {
      const discarded = evaluations.filter((e) => e.executor_id !== preferredEval.executor_id);
      return {
        resolved: true,
        selected: {
          executor_id: preferredEval.executor_id,
          kind: preferredEval.kind,
          capabilities: preferredEval.capabilities,
          native_provider:
            preferredEval.kind === "native_runtime" ? req.native?.provider : undefined,
          external_adapter:
            preferredEval.kind === "external_adapter"
              ? externalMap.get(preferredEval.executor_id)?.adapter
              : undefined,
        },
        code: "RESOLVED",
        selection_reason: `Explicitly selected '${preferredEval.executor_id}': ${preferredEval.reason}`,
        fallback_used: false,
        fallback_reason: null,
        discarded_alternatives: discarded,
        evaluations,
        resolved_at: resolvedAt,
      };
    }

    // Preferred executor failed a stage
    if (!req.allow_explicit_fallback) {
      return {
        resolved: false,
        selected: null,
        code: preferredEval.code as RuntimeResolutionResult["code"],
        selection_reason: `Preferred executor '${req.preferred_executor}' failed at stage '${preferredEval.stage_failed}': ${preferredEval.reason}. Silent fallback is forbidden.`,
        fallback_used: false,
        fallback_reason: null,
        discarded_alternatives: evaluations,
        evaluations,
        resolved_at: resolvedAt,
      };
    }

    // Explicit opt-in fallback
    const alt = evaluations.find(
      (e) => e.executor_id !== req.preferred_executor && e.stage_failed === null,
    );
    if (alt) {
      return {
        resolved: true,
        selected: {
          executor_id: alt.executor_id,
          kind: alt.kind,
          capabilities: alt.capabilities,
          native_provider: alt.kind === "native_runtime" ? req.native?.provider : undefined,
          external_adapter:
            alt.kind === "external_adapter" ? externalMap.get(alt.executor_id)?.adapter : undefined,
        },
        code: "RESOLVED",
        selection_reason: `Explicit fallback to '${alt.executor_id}' after '${req.preferred_executor}' failed (${preferredEval.code})`,
        fallback_used: true,
        fallback_reason: `${req.preferred_executor} failed at ${preferredEval.stage_failed}: ${preferredEval.reason}`,
        discarded_alternatives: evaluations.filter((e) => e.executor_id !== alt.executor_id),
        evaluations,
        resolved_at: resolvedAt,
      };
    }

    return {
      resolved: false,
      selected: null,
      code: preferredEval.code as RuntimeResolutionResult["code"],
      selection_reason: `Preferred executor '${req.preferred_executor}' failed and no authorized fallback candidate was ready`,
      fallback_used: false,
      fallback_reason: null,
      discarded_alternatives: evaluations,
      evaluations,
      resolved_at: resolvedAt,
    };
  }

  // Case 2: No explicit preferred_executor -> prefer NativeAgentRuntime when available, compatible, and authorized
  if (nativeEval.stage_failed === null) {
    const discarded = evaluations.filter((e) => e.executor_id !== "native_agent_runtime");
    return {
      resolved: true,
      selected: {
        executor_id: "native_agent_runtime",
        kind: "native_runtime",
        capabilities: nativeEval.capabilities,
        native_provider: req.native?.provider,
      },
      code: "RESOLVED",
      selection_reason: nativeEval.reason,
      fallback_used: false,
      fallback_reason: null,
      discarded_alternatives: discarded,
      evaluations,
      resolved_at: resolvedAt,
    };
  }

  // External adapters are only selected if explicitly consented & authorized (never by binary presence alone)
  const readyExternal = evaluations.find(
    (e) => e.kind === "external_adapter" && e.stage_failed === null,
  );
  if (readyExternal) {
    const discarded = evaluations.filter((e) => e.executor_id !== readyExternal.executor_id);
    return {
      resolved: true,
      selected: {
        executor_id: readyExternal.executor_id,
        kind: "external_adapter",
        capabilities: readyExternal.capabilities,
        external_adapter: externalMap.get(readyExternal.executor_id)?.adapter,
      },
      code: "RESOLVED",
      selection_reason: `Native runtime unavailable (${nativeEval.code}); selected consented external adapter '${readyExternal.executor_id}'`,
      fallback_used: false,
      fallback_reason: null,
      discarded_alternatives: discarded,
      evaluations,
      resolved_at: resolvedAt,
    };
  }

  // Nothing ready
  const consentBlocked = evaluations.find((e) => e.stage_failed === "consent");
  return {
    resolved: false,
    selected: null,
    code: consentBlocked
      ? "CONSENT_REQUIRED"
      : (nativeEval.code as RuntimeResolutionResult["code"]),
    selection_reason: `No runtime/executor ready. Native: ${nativeEval.reason}${consentBlocked ? `; External: ${consentBlocked.reason}` : ""}`,
    fallback_used: false,
    fallback_reason: null,
    discarded_alternatives: evaluations,
    evaluations,
    resolved_at: resolvedAt,
  };
}
