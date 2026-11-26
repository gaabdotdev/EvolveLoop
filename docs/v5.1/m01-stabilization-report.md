# EvolveLoop V5.1 — M01 Stabilization Report

**Data:** 2026-11-24  
**Meta:** M01 — Estabilização, integridade e correções críticas  
**Precedência:** código verificado > este doc; conflitos → GAP.

## Fontes / grounding

- Spec M01 (~671–776) em `EvolveLoop_V5.1_Metas_Especificacao`
- M00: `architecture-decisions.md` (ADR-V51-011/012/013), `timeout-cancel-matrix.md`, `persistence-crash-windows.md`
- Wiki pack EvolveLoop: `no_hits` / BM25 degradado (`ollama_unavailable`) — contratos tirados da spec + M00

## Falhas resolvidas

| ID | Problema | Correção | Evidência |
|---|---|---|---|
| CI-A | `dist/` não garantido antes de testes CLI | `npm run build` explícito no job `suite`; matriz Node 22 | `.github/workflows/ci.yml` |
| CI-B | Host sandbox fingia PASS/FAIL confuso | Job `host-capability` + `blocked_by_environment`; M20 usa `itUnlessBlocked` | `tests/helpers/env-gate.ts`, M20 |
| PERM | Escalada via merge `delegation.permissions` | Autorizar conjunto **final**; origins por flag; testes negativos | `agent-registry/store.ts` + testes |
| ATT | Sem invariantes Attempt↔ProcessSession | `createAndBindAttempt` (existência, work/task, bind único, idempotência) | `v3/attempt/` |
| LIFE | Risco pause≡cancel | Contratos `LIFECYCLE_CONTRACTS` + `assertNoForbiddenAlias`; OS `pauseOwnedRuns` (SIGSTOP) ≠ `cancelOwnedRuns` (SIGTERM→KILL); TUI não-destrutivo | `v3/lifecycle/` |
| DRY | Dry-run bloqueado sem CLI | CliProcess dry-run sem PATH vendor (já + reconfirmado) | `adapter-drivers` + M01 suite |
| CRIT | Placeholder → falso PASS | `evaluateTrueFullPassHonest` + `refusePlaceholderCriteria` no create | `goal-contract/criteria-honesty.ts` |
| TO | Timeout monolítico | `AttemptTimeoutPolicy` spawn/progress/total; runner usa `total_ms` + grace | `execution-runner/types.ts` |
| DIRTY | Diff pré-existente atribuído ao Attempt | Baseline + `computeAttributableDiff` (nunca atribui pré-dirty) | `workspace/dirty-baseline.ts` |
| OPEN | Crash multi-store irrecuperável | Intent/commit `WorkOpenIntentStore.reconcile` | `v3/work-open/` |

## Critérios de aceite

| Critério | Estado |
|---|---|
| Build de produção explícito na pipeline | **PASS** |
| Testes com `dist/` após build limpo | **PASS** (CI ordena build→test) |
| Testes ambientais separados / honestos | **PASS** (`blocked_by_environment`) |
| Sem escalada por merge/override | **PASS** |
| Sem Attempt com sessão inválida/outra Task | **PASS** |
| Pause ≠ alias de cancel | **PASS** |
| Dry-run sem executável vendor | **PASS** |
| Work sem critério → sem critério fictício | **PASS** |
| Crash abertura Work reconciliável | **PASS** (intent store) |
| Suíte relevante passa + evidência | **PASS** (`npm run test:m01`) |

## Riscos ainda abertos

1. **P0 residual:** kick síncrono 600s (`startAuthorizedExecution`) — ADR-012; supervisor assíncrono = M03/M07.  
2. **P1:** Circuit path ainda com stdio em memória (não file-backed) — M07/M08.  
3. **P1:** Progress-idle timeout ainda não observa heartbeat real no runner (campo existe; enforcement total_ms only nesta fatia).  
4. **P1:** `WorkOpenIntentStore` é ficheiro satélite; unificar com StateDb TX quando todos os passos forem SQLite (M08).  
5. **P2:** `v1-gate-prod` continua excluído do job principal (exige bwrap/cgroup reais).  
6. **GAP wiki:** pack EvolveLoop inexistente no vault — grounding degradado.

## Comandos de evidência

```bash
cd orchestrator && npm run build
cd orchestrator && npm run test:m01
```

## Artefactos de código (principais)

- `orchestrator/src/v3/attempt/`
- `orchestrator/src/v3/lifecycle/`
- `orchestrator/src/v3/work-open/`
- `orchestrator/src/v3/goal-contract/criteria-honesty.ts`
- `orchestrator/src/v3/workspace/dirty-baseline.ts`
- `orchestrator/tests/unit/v51-m01-stabilization.test.ts`
- `.github/workflows/ci.yml`
