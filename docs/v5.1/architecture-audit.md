# EvolveLoop V5.1 — Architecture Audit (M00)

**Data:** 2026-11-22 · **Atualizado:** 2026-11-24 (path TIMEOUT + entregáveis adicionais)  
**Workspace:** `seagrass` (working tree dirty — V5 modules already removed uncommitted)  
**Spec:** [EvolveLoop_V5.1_Metas_Especificacao.md](./EvolveLoop_V5.1_Metas_Especificacao.md)  
**Wiki:** pack `EvolveLoop` = `PACK_NOT_FOUND` (GAP); grounding BM25 degraded (`ollama_unavailable`)

**Entregáveis de path/incidente:** [execution-path-audit.md](./execution-path-audit.md) · [sequence-incident.md](./sequence-incident.md) · [state-transitions.md](./state-transitions.md) · [timeout-cancel-matrix.md](./timeout-cancel-matrix.md) · [persistence-crash-windows.md](./persistence-crash-windows.md)

---

## 1. Resumo do estado observado

O produto operacional atual é a **CLI `evolve`** (`bin/evolve` → `orchestrator/dist/cli/evolve.js`), com estado em `.evolveloop/`, TUI Ink opcional e adaptadores de harness externos **opcionais** (consent via `EVOLVELOOP_HARNESS_CONSENT`).

A árvore de trabalho já **retirou** a camada V5 (`work-runtime`, `agent-orchestration`, `agent-studio`, `model-registry`, `tool-registry`, `governance`/`human-governance`, `verification`, `experience`, `extensions`, `lifecycle`, docs/`docs/v5/`). Não há imports restantes desses módulos em `orchestrator/src` nem em testes. Isso alinha parcialmente com a tese V5.1 (“não registries stub”), mas **não** substitui Work Runtime / Tool Broker / Agent Runtime nativo — esses alvos ainda são GAP.

`npm run build` (tsc) **verde** neste ambiente (Node v22.15.0).

---

## 2. Inventário CLI

| Superfície | Path / evidência | Observado | Estratégia |
|---|---|---|---|
| Entrypoint produto | `bin/evolve`, `orchestrator/src/cli/evolve.ts` | Default: shell Ink/REPL; subcomandos intent/circuit/goal/agents/… | **Keep** (produto obrigatório) |
| Help jornada | `cli/help-usage.ts` | Journey V4.3 + advanced groups | **Adapt** (renomear para V5.1 no M10) |
| Agents surface | `cli/agents-surface.ts` | inspect/attach/logs | **Keep** |
| Delivery | `cli/delivery-surface.ts` | show/validate | **Adapt** (ligar a verification canónica no M09) |
| Config | `cli/config-surface.ts` | prefs/handles | **Keep** |
| TUI Ink | `cli/tui/*` | pause/resume/cancel/delivery | **Keep**; semântica lifecycle → M01/M03 |
| Removidos dirty | `cli/mode-surface.ts`, `cli/work-surface.ts` | Apagados na working tree | **Retire** (já fora) |
| Engine legado | `cli/run-engine.ts`, `run-jobs.ts`, `registry-builder.ts` | Capability IR / jobs | **Unify** com contratos M03 — não apagar sem consumidores |

---

## 3. Inventário runtimes / execução

| Módulo | Path | Capacidade comprovada | Estratégia |
|---|---|---|---|
| Coordinator | `v3/coordinator/service.ts` | Orquestra Goal/Task/agents | **Keep** (núcleo) |
| Execution bridge | `v3/execution/bridge.ts` | Dispatch implement tasks | **Adapt** |
| Execution runner | `v3/execution-runner/` | Runner tipado | **Keep/Adapt** |
| Circuit V0 | `v3/circuit/` | probe/run/fire-5 | **Keep** (gates offline) |
| Evolve shell | `v3/evolve-shell/` | first-run, start execution, dry_run session | **Keep** |
| Daemon | `v3/daemon/` | UDS start/ping/status | **Keep** |
| Parallel scheduler | `v3/parallel/` | `scheduleReadyTasks` | **Unify** → Scheduler canónico M03 |
| Continuity | `v3/continuity/` | handoff / substitute | **Keep** |
| Harness runtime | `v3/harness/runtime.ts` | real_eligible / dry_run / blocked | **Keep** |
| Adapter drivers | `v3/adapters/drivers/cli-process.ts` | Spawn CLI + dry-run prompt | **Adapt** (M01-E dry-run sem CLI — corrigido nesta fatia) |
| Work Runtime V5 | *(deleted)* | Era stub/ PersistentWorkRuntime | **Retire** (já removido); **Replace** com runtime canónico em M03/M08 |
| Agent orchestration V5 | *(deleted)* | scheduler/handoff stubs | **Retire**; scheduler → `v3/parallel` + ADR |

---

## 4. Inventário persistência

| Store | Path | Formato | Estratégia |
|---|---|---|---|
| StateDb | `v3/state-db/` | SQLite via `node:sqlite` (exige Node ≥22.5) | **Keep** — fonte Work/Task/Attempt/events/evidence |
| GoalContract | `v3/goal-contract/` | JSON/SQLite via paths | **Keep** |
| TaskGraph | `v3/task-graph/` | store JSON | **Keep** — plano canónico proposto |
| WorkLedger | `v3/work-ledger/` | ledger JSON | **Keep** |
| Event log | `v3/event-log/` | coordination events | **Keep** |
| Agent registry | `v3/agent-registry/` | `{workId}.json` | **Keep** + fix permissões (M01-B) |
| Process sessions | `v3/adapters/drivers/process-sessions.ts` | JSON sob data-dir | **Keep** |
| Model catalog | `v3/model-catalog/` | catálogo | **Unify** com ModelProviders reais (M05) |
| Memory | `v3/memory/` | continuidade | **Adapt** (M08) |
| Locks | `v3/locks/` | WorkLockStore | **Keep** |

**Risco G (multi-store):** abertura de Work ainda atravessa Coordinator + GoalContract + TaskGraph + StateDb sem transação única — aberto para M01/M08.

---

## 5. Inventário modelos

| Peça | Path | Real vs stub | Estratégia |
|---|---|---|---|
| ModelProvider impls | `v3/model-providers/` (ollama, freellmapi, openrouter, stubs) | **Real** para Ollama/FreeLLMAPI | **Keep** |
| Protocols | `v3/model-providers/protocols/` | contratos | **Keep** |
| Model Registry V5 | *(deleted)* | catálogo desconectado | **Retire**; ligar catalog→providers no M05 |
| Routing | `v3/routing/` | decision model / OpenRouter probe | **Adapt** |
| Providers determinísticos | `orchestrator/src/providers/deterministic/` (shell, fs, git, knowledge, …) | **Real** | **Unify** sob Tool Broker (M06) — não duplicar stubs |

**Providers alvo sessão:** Ollama `qwen3:8b` + FreeLLMAPI `auto` (config ambiente; não hardcoded no Core).

---

## 6. Inventário ferramentas / MCP

| Peça | Observado | Estratégia |
|---|---|---|
| Deterministic providers | `providers/deterministic/*` | **Keep** → Tool Broker |
| Tool Registry V5 | deleted; tinha `invoke_supported: false` para MCP | **Retire** |
| MCP config | `mcp/mcp.json`, `mcp.env.example` | Config ≠ runtime | **Adapt** — MCP Runtime real no M06 |
| Knowledge backend | wiki/RAG via deterministic knowledge | **Keep** |

---

## 7. Inventário Skills / vendor

| Fonte | Observado | Estratégia |
|---|---|---|
| `.cursor/skills/` | ~25 pacotes (orquestrar, wiki, workers, …) | Conteúdo **Keep**; canonicidade → `skills/` no M04 |
| `.agents/` | referências a skills | **Adapt** exportadores |
| `global-skills/` | pack essencial | **Keep** |
| `skills/` canónico | **ausente** | **Create** no M04 |
| JobFileExecutor / cursor-skill | acoplamento host | **Adapt** — honesty: host export ≠ runtime |

---

## 8. Segurança / autoridade

| Achado | Evidência | Estado |
|---|---|---|
| **B. Escalada via merge de `delegation.permissions`** | `agent-registry/store.ts` mesclava após validar só `input.permissions`; PoC: child ganhou `allowShell` | **Corrigido** nesta fatia (autorizar conjunto final) |
| Approvals | `v3/approvals/` | **Keep** → M09A |
| Harness consent | `v3/security/harness-consent.ts` | **Keep** |
| Sandbox | `v3/sandbox/` | **Keep**; testes host-dependent honestos |
| Budget | `v3/budget/` | **Keep** |

Achados C/F (Attempt bind / placeholder acceptance) residiam em `work-runtime` **já removido** — reintroduzir apenas com invariantes M01/M03.

Achado D (pause→cancel em agent-studio) — módulo **removido**; TUI ainda distingue pause/cancel (`task-controls.ts`) — validar adapters no M03/M07.

---

## 9. Testes e CI

| Item | Observado | Ação |
|---|---|---|
| `engines.node` | Deve ser `>=22.5.0` (`node:sqlite`) | Restaurado nesta fatia |
| CI | Precisa `npm run build` antes de testes que usam `dist/cli/evolve.js` | Adicionado nesta fatia; Node 22 |
| Testes V5 / remed | Removidos com módulos | **Retire** |
| Integração CLI | `tests/integration/*evolve*` | Dependem de `dist/` |
| Classificação host | cgroup/sandbox | Follow-up M01 staging |

---

## 10. Dependências externas (Cursor et al.)

| Vendor | Papel observado | Regra V5.1 |
|---|---|---|
| Cursor / cursor-agent | Adapter + skills path `.cursor/skills` | Opcional; **não** Core |
| Claude Code / Codex / Antigravity | Adapter drivers + PATH probe | Opcional; consent explícito |
| Ollama / FreeLLMAPI | Model providers | Inferência; não bloqueiam boot admin |

Mapa detalhado: [dependency-map.md](./dependency-map.md).

---

## 11. Riscos priorizados

1. **P0** Multi-store Work open sem reconciliação (G)  
2. **P0** Kick síncrono único + timeout 600s → Session `BLOCKED` sem decomposição (incidente `mso-f8e5e8a8-…`)  
3. **P0** Sem Agent Runtime nativo — produto ainda depende de harness opcional para raciocínio agêntico  
4. **P1** Stdio não file-backed no path CursorCircuitAdapter; Session presa se crash mid-WAITING  
5. **P1** Skills canónicas ainda sob `.cursor/`  
6. **P1** MCP só configurado  
7. **P1** CI sem jobs `blocked_by_environment` para sandbox  
8. **P2** Docs V4.x vs V5.1 naming na CLI help; keyword `continuar` ≠ kick  

---

## 12. Diagrama arquitetura-alvo (alto nível)

```text
                    ┌─────────────────────────────────────────┐
                    │              evolve CLI / TUI            │  ← produto obrigatório
                    └───────────────────┬─────────────────────┘
                                        │
          ┌─────────────────────────────┼─────────────────────────────┐
          ▼                             ▼                             ▼
   GoalContract+TaskGraph         StateDb (canónico)            Approvals/Policy
          │                      Work/Task/Attempt/MSO                 │
          ▼                             │                             │
   Scheduler v3/parallel ───────────────┤                             │
          │                             ▼                             │
          │              Executor (Attempt):                          │
          │         native Agent Runtime │ adapter │ tools            │
          │                             │                             │
          │                    ExecutionRunner                        │
          │                    (timeout/kill/stdio)                   │
          └─────────────────────────────┴─────────────────────────────┘
   Opcional: Cursor/Claude/Codex/Antigravity · MCP servers · Model HTTP
```

---

## 13. Gate M00

| Critério | Estado | Artefacto |
|---|---|---|
| Camadas execução/scheduler/registry/persistência inventariadas | PASS | este doc §3–8 + CSV |
| Módulo crítico → responsabilidade + destino | PASS | CSV + ADRs |
| Duplicações com consolidação/coexistência | PASS | audit + CSV Retire/Unify |
| Dependência Cursor por caminho funcional | PASS | dependency-map §4 |
| Sem agente externo como requisito | PASS | ADR-V51-001 |
| Contratos alto nível | PASS | architecture-decisions contratos |
| Migração/compat considerada | PASS | migration-plan.md |
| Plano sem reescrita geral sem gates | PASS | execution-plan.md |
| Path falha + diagramas + matrizes + ADRs sync/decomp | PASS | execution-path-* + ADR-012/013 |

Nenhuma meta seguinte deve reintroduzir Work Runtime / Tool Registry stub sem ADR e invariantes M01.
