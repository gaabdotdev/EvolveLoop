# M03 — Contratos universais de runtime, executor e capabilities + scheduler canónico

**Status:** implementado (mínimo; adapters vendor reais continuam no driver registry até M07)  
**Data:** 2026-11-24  
**Spec:** M03 + §4.4 Runtime/Executor  
**Deps:** M00, M01, M08A, M09A PASS

## Objetivo

Unificar descoberta, seleção, preparação, execução, inspeção, cancelamento e recuperação de capacidades **sem** acoplar o Core a IDs de vendors no caminho canónico. Estabelecer um Scheduler de **Attempts** assíncrono (não missões síncronas monolíticas).

## Módulo canónico

| Peça | Path |
|---|---|
| Barrel | `orchestrator/src/v3/runtime-contracts/` |
| Capability model | `capability.ts` + `types.ts` |
| Manifest / discovery | `manifest.ts`, `discovery.ts` |
| Executor contract | `executor.ts` |
| Lifecycle Attempt | `lifecycle.ts` (estados Spec M03) |
| Scheduler Attempts | `scheduler.ts` |
| Heartbeat / budget | `budget.ts` |
| Conformance | `conformance.ts` |

Persistência: **M08A** `persistence-min` (`registerAttemptWithReconcile`).  
Autorização de invoke real: **M09A** `authorizeInvoke` (já nos adapters/runner; scheduler seleciona apenas executors capazes/autorizados via policy ids + consent flag).

## Lifecycle Attempt (canónico M03)

`CREATED` → `PREPARING` → `RUNNING` → (`PAUSE_REQUESTED`/`PAUSED` | `CANCEL_REQUESTED`/`CANCELLED` | `SUCCEEDED` | `FAILED` | `TIMED_OUT` | `INTERRUPTED`) + `UNKNOWN` / `RECOVERY_REQUIRED`.

Mapeamento para persistência M01 `AttemptStatus` (StateDb / CanonicalAttempt):

| Lifecycle | Persist |
|---|---|
| CREATED / PREPARING / UNKNOWN / RECOVERY_REQUIRED | PENDING |
| RUNNING / PAUSE_REQUESTED / CANCEL_REQUESTED | RUNNING |
| PAUSED | PAUSED |
| SUCCEEDED | COMPLETED |
| FAILED / INTERRUPTED | FAILED |
| TIMED_OUT | TIMED_OUT |
| CANCELLED | CANCELLED |

Work/Task **não** copiam mecanicamente o estado do Attempt.

## Scheduler canónico

- **Task ready:** continua `v3/parallel` (`scheduleReadyTasks`) — ADR-V51-004.  
- **Attempt queue:** `CanonicalAttemptScheduler` — fila FIFO, concorrência, budgets, heartbeats.  
- `startAttempt` → persiste `attempt_id` imediatamente (`async: true`); `tick()` acompanha.  
- Continuity: `bound_executor_id` impede troca silenciosa de executor mid-Work.  
- Timeout de budget → `TIMED_OUT` + Work permanece `open` (regra M08A).

## Discovery

- Manifests tipados (`ProviderManifest`); inválidos rejeitados sem corromper Work.  
- Diretório ausente / parse error → `DiscoveryReport.core_continues = true`.  
- Builtins de teste: `evolveloop.stub`, `evolveloop.adapter.nopause` (sem `pause`).  
- Core **não** precisa de Cursor/Claude/Codex/Antigravity para o fluxo comum de contrato.

## OperationResult (honesty)

Campos distintos: `supported`, `accepted`, `completed`, `observed_state`.  
Exemplos: `cancel accepted` ≠ terminated; `pause` ausente → `unsupported` (nunca simulado).

## Plano de depreciação (registries/engines duplicados)

| Superfície legada | Destino |
|---|---|
| `adapters/drivers/registry.ts` (AdapterId vendor) | Compat até M07; seleção canónica via `ProviderRegistry` + manifests |
| Schedulers V5 `agent-orchestration` | Já **retired** (ADR-V51-004) |
| Selection por `if vendor ===` no Core | Proibido no path M03; vendors só atrás de ExecutorHandle |

## Testes

```bash
cd orchestrator && npm run build
cd orchestrator && npm run test:m03
# não-regressão
cd orchestrator && npm run test:m01
cd orchestrator && npm run test:m08a
cd orchestrator && npm run test:m09a
```

## Checklist M03

- [x] Capability model tipado + testes
- [x] Provider/Executor discovery contract
- [x] Scheduler canónico (fila Attempts; não missão sync monolítica; persistence-min)
- [x] Lifecycle padronizado (estados mínimos Spec)
- [x] Execução assíncrona: start → id persistido; tick acompanha
- [x] Heartbeat / progresso / orçamento (mínimo)
- [x] Adapter conformance suite
- [x] Docs + execution-plan
- [ ] Wire completo TUI kick → scheduler async (M07 / path shell) — fora desta fatia mínima

## Fora de escopo

- Protocolo universal para qualquer programa arbitrário  
- Controlo total de tools internas de agentes externos  
- Dezenas de vendors antes de validar o contrato (stubs + fixtures)

## Fontes / grounding

- Spec M03 + §4.4  
- ADR-V51-001, 004, 009, 012, 013  
- `m08a-persistence-min.md`, `m09a-governance-foundation.md`  
- Wiki EvolveLoop: search BM25 degradado / pack thin — contratos da spec + código
