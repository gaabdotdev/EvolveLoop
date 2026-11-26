# Inventário Arquitetural, Matriz Real de Subsistemas e Riscos — Meta M00 (V5.2)

**Escopo:** Auditoria por inspeção de código, imports reais no fluxo oficial (`cli/evolve.ts` / `evolve-shell` / `App.tsx`) e execução de testes.

---

## 1. Separação Arquitetural Obrigatória (Camadas de Execução)

| Camada | Implementação(ões) no Código | Integração no Fluxo Oficial (`evolve` / TUI) | Estado Real |
|---|---|---|---|
| **Model Provider** | `orchestrator/src/v3/model-providers/` (`ollama.ts`, `freellmapi.ts`, `openrouter.ts`, `decision-engine.ts`) | `evolve.ts:482` chama apenas `probeV0ModelProviders()` para diagnóstico/UI. Não executa tarefas de agente no fluxo `intent -> kick`. | `PARTIALLY_VERIFIED` |
| **Agent Runtime (Nativo)** | `orchestrator/src/v3/agent-runtime/` (`NativeAgentRuntime` em `loop.ts`, `provider-binding.ts`, `controls.ts`, `context.ts`) | **Zero** imports fora de `v3/agent-runtime/` e `tests/unit/v51-m05-agent-runtime.test.ts`. Não é selecionável nem chamado por `evolve.ts`, `shell-start-execution.ts` ou `App.tsx`. | `IMPLEMENTED_NOT_INTEGRATED` |
| **Process Executor** | `orchestrator/src/v3/execution-runner/runner.ts` + `orchestrator/src/v3/sandbox/` (`bwrap-wrapper.ts`, `backends/bubblewrap.ts`, `process-supervisor.ts`) | Integrado ao fluxo oficial via `CursorCircuitAdapter`, `mso/worktree-executor.ts` e `mso/boot-reconciler.ts`. | `VERIFIED` (com gap de logs em memória no path circuit) |
| **External Adapter** | `orchestrator/src/v3/circuit/cursor-adapter.ts` (ativo) vs `orchestrator/src/v3/external-adapters/` (V5.1) vs `orchestrator/src/v3/adapters/` | `shell-start-execution.ts` usa `CursorCircuitAdapter` (`cursor-adapter.ts`). `v3/external-adapters/` é usado apenas em `cli/v51-cli-surface.ts` e `continuity-handoff/handoff-manager.ts`. | `PARTIALLY_VERIFIED` (duplicidade de camadas) |
| **Scheduler** | `orchestrator/src/v3/parallel/scheduler.ts` (usado por `coordinator/service.ts:17`) vs `orchestrator/src/v3/runtime-contracts/scheduler.ts` (V5.1) | `runtime-contracts/scheduler.ts` tem **zero** imports fora de `v3/runtime-contracts/` e testes. Fluxo `evolve` kick não usa nenhum dos dois para decomposição multi-attempt. | `IMPLEMENTED_NOT_INTEGRATED` (V5.1) / `PARTIALLY_VERIFIED` (V3) |

---

## 2. Matriz de Estado Real dos Subsistemas Auditados

Taxonomia oficial: `VERIFIED` | `PARTIALLY_VERIFIED` | `IMPLEMENTED_NOT_INTEGRATED` | `UNVERIFIED` | `NOT_IMPLEMENTED` | `NOT_TESTED` | `CONTRADICTED`.

| Subsistema | Arquivos Principais | Evidência de Execução / Código | Classificação |
|---|---|---|---|
| **Agent Runtime Nativo** | `orchestrator/src/v3/agent-runtime/loop.ts` | 7 testes unitários passam (`v51-m05`), mas classe `NativeAgentRuntime` nunca é instanciada no fluxo oficial. | `IMPLEMENTED_NOT_INTEGRATED` |
| **MCP Runtime** | `orchestrator/src/v3/mcp-runtime/runtime.ts` | `loadConfig()` lê `mcp.json`; porém `connectServer()` (linhas 102–126) só marca `connected` quando recebe `mockTools` em teste. Sem `mockTools`, retorna sempre `degraded` (`"MCP server daemon not running or connection refused"`). Não há cliente stdio/SSE real nem integração com `evolve.ts`. | `NOT_IMPLEMENTED` (transporte real) / `IMPLEMENTED_NOT_INTEGRATED` (módulo) |
| **Tool Broker** | `orchestrator/src/v3/tool-broker/broker.ts`, `registry.ts`, `redaction.ts` | 8 testes passam (`v51-m06`). Importado apenas por `mcp-runtime/runtime.ts` e `governance-complete/evidence-bus.ts` (redação). Nunca invocado pelo `NativeAgentRuntime` nem pelo fluxo `evolve`. | `IMPLEMENTED_NOT_INTEGRATED` |
| **Skills Engine** | `orchestrator/src/v3/skills-engine/engine.ts` | 16 testes passam (`v51-m04`). Integrado a `cli/skills-surface.ts` (`evolve skills ...`), mas não injeta skills dinamicamente no `NativeAgentRuntime` nem no `CursorCircuitAdapter`. | `PARTIALLY_VERIFIED` |
| **Governance** | `v3/goal-contract/store.ts`, `v3/governance-foundation/`, `v3/governance-complete/delivery-gate.ts` | `GoalContractStore.create()` bloqueia critérios placeholder (`refusePlaceholderCriteria`), quebrando 5 arquivos de testes legados (18 falhas). `governance-complete` está ligado apenas a `v51-cli-surface.ts`, não ao ciclo principal MSO. | `PARTIALLY_VERIFIED` |
| **Evidence Bus** | `src/evidence/evidence-bus.ts` (legado) vs `v3/governance-complete/evidence-bus.ts` (V5.1) | Existem **duas** implementações paralelas. A versão V5.1 (`governance-complete`) armazena registros apenas em array em memória (`private records: EvidenceRecord[] = []`) e não persiste em `state.db`. | `PARTIALLY_VERIFIED` |
| **Recovery & Continuity** | `v3/persistence-min/` vs `v3/continuity-handoff/` | `diagnoseRecovery` (`persistence-min`) é importado em `cli/evolve.ts:91`. `continuity-handoff` é importado apenas em `cli/v51-cli-surface.ts`, e o teste legado `tests/unit/continuity-handoff.test.ts` falha na suíte completa. | `PARTIALLY_VERIFIED` |
| **TUI (`App.tsx`)** | `orchestrator/src/cli/tui/App.tsx`, `delivery-status.ts`, `delivery-card-view.ts` | Deriva `BLOCKED` / `UNVERIFIED` honestamente (`delivery-status.ts`), mas depende do path síncrono de adapter externo e exibe `git diff` total (`220 files changed`) sem isolar baseline dirty pré-existente. | `PARTIALLY_VERIFIED` |

---

## 3. Mapa de Ownership e Dependências

- **Superfície CLI / TUI:** `orchestrator/src/cli/evolve.ts`, `v51-cli-surface.ts`, `skills-surface.ts`, `tui/App.tsx`.
- **Núcleo MSO / Shell ativo:** `orchestrator/src/v3/mso/*`, `shell-start-execution.ts` → `v3/circuit/cursor-adapter.ts` → `v3/execution-runner/runner.ts` → `v3/state-db/store.ts`.
- **Ilha isolada V5.1 (sem wiring no loop principal):** `v3/agent-runtime/`, `v3/mcp-runtime/`, `v3/tool-broker/`, `v3/runtime-contracts/` (exceção: `skills-engine` em `skills-surface.ts` e `governance-complete`/`continuity-handoff`/`external-adapters` apenas em `v51-cli-surface.ts`).

---

## 4. Matriz de Riscos e Gaps para M01–M09 (V5.2)

| ID | Gap / Risco | Severidade | Evidência | Meta Alvo |
|---|---|---|---|---|
| **G01** | `NativeAgentRuntime` e `ToolBroker` não estão conectados ao fluxo `evolve` / MSO | **Crítica** | 0 imports em `cli/` ou `mso/` | M02 / M03 |
| **G02** | Dependência única de `CursorCircuitAdapter` sem fallback nativo (falha por cota `ActionRequiredError` trava sessão) | **Crítica** | `token_ledger` `tl-6c8b0f0f...` | M02 |
| **G03** | `MCPRuntime.connectServer()` não implementa transporte real (stdio/SSE) | **Alta** | `mcp-runtime/runtime.ts:102-126` | M04 |
| **G04** | Suíte completa Vitest falha (`7` arquivos / `20` testes) por quebra de compatibilidade de `GoalContractStore` e drift de tokens V2.2 | **Alta** | `vitest run` exit code `1` | M01 |
| **G05** | Duplicidade de subsistemas (`EvidenceBus` x2, `Scheduler` x2, `Adapters` x3) | **Média** | `src/evidence` vs `v3/governance-complete`, etc. | M01 / M05 |
| **G06** | `ExecutionRunner` no path circuit mantém `stdout`/`stderr` só em memória (perdido se parent morrer ou em `EXIT_NONZERO` sem dump) | **Média** | `execution-runner/runner.ts` + ausência de logs brutos em `mso-987ca30a` | M01 / M06 |
| **G07** | Working tree sujo (`220` alterados + `86` untracked + dir literal `${ORCHESTRATOR_JOBS_DIR:-$ORCHESTRATOR_ROOT/`) | **Média** | `git status --porcelain` | M01 |
