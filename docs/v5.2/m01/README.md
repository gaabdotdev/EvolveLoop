# Meta M01 — Execution Reliability, Runtime Routing e Adapter Integrity (V5.2)

## Escopo Entregue

1. **Resolver Canônico de Runtime/Executor** (`orchestrator/src/v3/runtime-resolver/`):
   - `types.ts`, `resolver.ts`, `index.ts`.
   - Separa explicitamente `detection`, `health`, `compatibility`, `consent` e `authorization`.
   - Seleciona `NativeAgentRuntime` quando um `ModelProvider` nativo está disponível, saudável, compatível e autorizado, sem exigir CLI externa.
   - Trata adapters externos como opção explícita com consentimento; presença de binário (`detected=true`) nunca implica consentimento ou seleção.
   - Registra `selection_reason` e `discarded_alternatives`.
   - Proíbe fallback silencioso (`allow_explicit_fallback` default `false`).
   - Define `EXECUTOR_CAPABILITY_MATRIX` honesta (`pause`, `resume`, `streaming` não anunciados sem implementação real).

2. **Processo, Invocação, Captura Incremental e Descendentes** (`orchestrator/src/v3/execution-runner/`, `orchestrator/src/v3/sandbox/process-supervisor.ts`):
   - `InvocationMetadata` completa em `ExecutionRunnerResult.invocation`: `executable`, `executable_version`, `argv_redacted`, `cwd`, `env_effective_keys`, `env_allowlist`, `sandbox`, `pid`, `pgid`, `timestamps` (`spawned_at`, `first_output_at`, `exited_at`, `collected_at`), `output_capture` incremental em disco (`log_dir` / `storage_ref`), `exit_code`, `signal`, `termination_reason`, `known_descendants`, `timeout_policy`, `cancel_policy` e `missing_fields` explícitos.
   - `discoverDescendants(rootPid, rootPgid)` via `/proc` com declaração explícita de limitação quando indisponível.
   - Suporte a `dry_run: true` sem exigir executável externo nem spawn.

3. **Diagnóstico Estruturado e Semântica de Operação** (`orchestrator/src/v3/execution-runner/diagnostics.ts`):
   - Todos os 14 códigos obrigatórios: `SPAWN_FAILED`, `EXIT_NONZERO`, `TIMEOUT`, `AUTH_FAILED`, `PROVIDER_UNAVAILABLE`, `RATE_LIMITED`, `SANDBOX_DENIED`, `PERMISSION_DENIED`, `PROCESS_ORPHANED`, `OUTPUT_CAPTURE_FAILED`, `CANCEL_FAILED`, `CAPABILITY_UNSUPPORTED`, `VERSION_INCOMPATIBLE`, `UNKNOWN_FAILURE`.
   - `EXIT_NONZERO` tratado estritamente como sintoma com `root_cause_code` separado e `work_terminated: false`.
   - `diagnoseProcessLiveness` distinguindo `process_alive`, `heartbeat_received` e `useful_progress`.

4. **Integração no Fluxo Oficial e Adapters** (`orchestrator/src/v3/evolve-shell/shell-start-execution.ts`, `orchestrator/src/v3/circuit/cursor-adapter.ts`, `orchestrator/src/v3/circuit/antigravity-adapter.ts`, `orchestrator/src/v3/circuit/adapter-types.ts`):
   - `startAuthorizedExecution` utiliza `resolveExecutionRuntime`, suporta `NativeAgentRuntime` sem CLI externa e preserva o Master Work em `RECOVERING` (`work_terminated: false`) em falhas recuperáveis (`EXIT_NONZERO`, `TIMEOUT`).
   - `CursorCircuitAdapter` e `AntigravityCircuitAdapter` propagam `diagnostic`, `invocation`, persistem logs incrementais em `.evolveloop/v3/process-logs` e implementam `dryRun` sem binário externo.

## Evidências de Build e Testes

- `orchestrator/tests/unit/v52-m01-execution-reliability.test.ts`
- `orchestrator/tests/integration/v52-m01-shell-routing.test.ts`
- Executado `cd orchestrator && npm run build && npx vitest run tests/unit/v52-m01-execution-reliability.test.ts tests/integration/v52-m01-shell-routing.test.ts tests/unit/v51-m05-agent-runtime.test.ts tests/unit/v51-m07-external-adapters.test.ts --reporter=basic` com exit code `0`.
