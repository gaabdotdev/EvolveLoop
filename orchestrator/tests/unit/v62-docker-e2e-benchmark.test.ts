import { describe, it, expect } from "vitest";
import {
  DockerSandboxBackend,
  buildHardenedDockerArgs,
} from "../../src/v3/sandbox/backends/docker.js";
import { SandboxManager } from "../../src/v3/sandbox/manager.js";
import {
  HierarchicalBudgetPool,
  HybridModelRouter,
  GlobalTokenEconomyGateway,
  V62MultiAgentOrchestrator,
  type ModelCandidate,
} from "../../src/v3/token-economy/v62/index.js";

const LOCAL: ModelCandidate = {
  model_id: "qwen3:8b",
  provider_id: "ollama",
  location: "local",
  version: "8b-v1",
  cost_per_1k_input_usd: 0,
  cost_per_1k_output_usd: 0,
  max_context_tokens: 32_000,
  supported_roles: ["orchestrator", "planner", "worker", "verifier"],
  available: true,
};

describe("V6.2 M04/M06/M08 — Docker Sandbox, E2E Orchestration & Baseline Benchmark", () => {
  it("builds hardened Docker args: non-root, cap-drop=ALL, no-new-privileges, read-only, network none, strips secrets", () => {
    const args = buildHardenedDockerArgs(
      {
        argv: ["echo", "hello"],
        cwd: "/tmp/evolveloop-isolated-ws",
        env: {
          NODE_ENV: "test",
          OPENROUTER_API_KEY: "sk-or-v1-must-never-enter-container",
          MY_SECRET_TOKEN: "top-secret",
        },
        profile: {
          profile_id: "worker",
          require_os_sandbox: true,
          capabilities: ["process.spawn", "shell.execute"],
        } as never,
      },
      { readOnlyWorkspace: true },
    );

    expect(args).toContain("--user");
    expect(args).toContain("65534:65534");
    expect(args).toContain("--cap-drop=ALL");
    expect(args).toContain("--security-opt=no-new-privileges");
    expect(args).toContain("--read-only");
    expect(args).toContain("--network");
    expect(args).toContain("none");
    expect(args).toContain("/tmp/evolveloop-isolated-ws:/workspace:ro");
    expect(args.join(" ")).not.toContain("OPENROUTER_API_KEY");
    expect(args.join(" ")).not.toContain("MY_SECRET_TOKEN");
    expect(args.join(" ")).not.toContain("--privileged");
    expect(args.join(" ")).not.toContain("docker.sock");
  });

  it("probes Docker backend honestly via SandboxManager", () => {
    const mgr = new SandboxManager();
    const status = mgr.status();
    const dockerStatus = status.backends.find((b) => b.backend_id === "docker");
    expect(dockerStatus).toBeDefined();
    expect(typeof dockerStatus?.available).toBe("boolean");

    const backend = new DockerSandboxBackend();
    expect(backend.backend_id).toBe("docker");
  });

  it("runs End-to-End V6.2 Orchestration and demonstrates measurable token reduction vs naive baseline (including verification tokens)", async () => {
    // Baseline (naive): full raw prompt re-sent per task + no cache + full history
    const rawVerboseFile = "export function util() { return 42; }\n".repeat(120);
    const baselineTokensPerTask = Math.ceil(rawVerboseFile.length / 4) * 2;
    const baselineTotalTokens = baselineTokensPerTask * 2 + 1200; // 2 tasks + naive review

    // V6.2: compiled L1/L2 context + Gateway + L1 cache + Mandatory AI Verification
    const pool = new HierarchicalBudgetPool("run-e2e", {
      max_tokens: 20_000,
      verification_reserve_ratio: 0.15,
    });
    const router = new HybridModelRouter([LOCAL]);
    const gw = new GlobalTokenEconomyGateway({
      run_id: "run-e2e",
      budget_pool: pool,
      router,
      executor: async ({ prompt }) => {
        const isVerifier = prompt.includes("independent read-only verifier");
        return {
          output: isVerifier
            ? JSON.stringify({
                status: "PASS",
                confidence: 0.96,
                summary: "All acceptance criteria verified.",
                findings: [],
                unsupported_claims: [],
              })
            : "+export function util() { return 42; }",
          usage: {
            input_tokens: Math.ceil(prompt.length / 4),
            output_tokens: 45,
            provenance: "reported",
          },
        };
      },
    });

    const orch = new V62MultiAgentOrchestrator({ gateway: gw, max_worker_slots: 2 });
    const result = await orch.execute(
      {
        run_id: "run-e2e",
        goal: "Implement two independent utility functions",
        acceptance_criteria: ["utilA exported", "utilB exported", "tests pass"],
        tasks: [
          {
            task_id: "task-a",
            description: "Implement utilA",
            estimated_tokens: 1500,
            owned_files: ["src/a.ts"],
            dependencies: [],
            complexity: 2,
          },
          {
            task_id: "task-b",
            description: "Implement utilB",
            estimated_tokens: 1500,
            owned_files: ["src/b.ts"],
            dependencies: [],
            complexity: 2,
          },
        ],
        budget: { max_tokens: 20_000, max_attempts: 2 },
        max_worker_slots: 2,
        environment_fingerprint: "linux-node22",
      },
      {
        async runTask({ task, gateway, scope_id }) {
          const r = await gateway.invoke({
            scope_id,
            role: "worker",
            category: "simple_edit",
            requested_level: "L1",
            items: [
              {
                id: "goal",
                kind: "goal",
                level: "L0",
                trust: "authoritative",
                content: task.description,
              },
              {
                id: "outline",
                kind: "symbol_outline",
                level: "L1",
                trust: "untrusted_data",
                content: `file: ${task.owned_files[0]} | fn util()`,
              },
              {
                id: "full_dump",
                kind: "readme_or_doc",
                level: "L3",
                trust: "untrusted_data",
                content: rawVerboseFile,
              },
            ],
          });
          return {
            diff: r.output,
            summary: `Completed ${task.task_id}`,
            deterministic_checks: [
              {
                name: `test:${task.task_id}`,
                passed: true,
                exit_code: 0,
                summary: "1 passed",
              },
            ],
          };
        },
      },
    );

    expect(result.terminal_state).toBe("COMPLETED");
    expect(result.delegation_decision.delegate_multi_agent).toBe(true);
    expect(result.verifications.length).toBe(1);
    expect(result.verifications[0]?.status).toBe("PASS");
    expect(result.artifacts.length).toBeGreaterThanOrEqual(3); // 2 diffs + 1 verification
    // V6.2 total tokens (INCLUDING mandatory AI verification!) is drastically lower than baseline
    expect(result.metrics.total_tokens).toBeLessThan(baselineTotalTokens * 0.5);
    expect(result.metrics.by_role["verifier"]?.calls).toBe(1);
  });
});
