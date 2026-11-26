# M08A — Persistência / reconciliação mínima (V5.1)

**Status:** implementado (mínimo; **não** M08B)  
**Data:** 2026-11-24  
**Spec:** M08 §§1–3, 7–8 (fatia) + plano linha M08A  
**Deps:** M00, M01, M09A PASS

## Objetivo

Garantir estado canónico mínimo durável e recovery básico **antes** de execução longa (M03+), sem assumir processo vivo e sem auto-encerrar Work em timeout.

## Escopo M08A (feito)

| # | Requisito | Implementação |
|---|---|---|
| 1 | Work ↔ Task ↔ Attempt ↔ ProcessSession | `CanonicalWorkStore` |
| 2 | Idempotency keys + reconcile gravações parciais | `PersistWriteIntentStore` + `reconcilePendingWrites` (estende padrão WorkOpen) |
| 3 | Recovery scan startup | `RecoveryManager.scan` → recovered/awaiting/unknown/lost/closed |
| 4 | Timeout classifica Attempt; **não** fecha Work | `RecoveryManager.onTimeout` |
| 5 | Efeito parcial | `NO_EFFECT` \| `PARTIAL_EFFECT` \| `COMPLETED_UNCONFIRMED` \| `UNKNOWN_EFFECT` |
| 6 | Novo Attempt → previous + checkpoint | `createCheckpoint` + `createSuccessorAttempt` |
| 7 | API/comando diagnóstico sem Agent Runtime | `diagnoseRecovery` + `evolve recovery scan\|diagnose` |
| 8 | Testes crash/restart | `v51-m08a-persistence-min.test.ts` |

## Fora de escopo (M08B)

- Handoff package completo entre executores  
- Memória de continuidade rica  
- Evidence Bus completo  

## Módulo canónico

| Peça | Path |
|---|---|
| Barrel | `orchestrator/src/v3/persistence-min/` |
| Graph | `canonical-store.ts` |
| Write reconcile | `write-reconciler.ts` |
| Recovery | `recovery-manager.ts` |
| Effect class | `effect-class.ts` |
| Checkpoint | `checkpoint.ts` |
| Diagnostic | `diagnostic.ts` |
| Register | `register.ts` |

Layout sob `--data-dir`:

```text
persistence-min/
  canonical/<work_id>.json
  write-intents/<work_id>/<idempotency_key>.json
  decisions/<work_id>/<decision_id>.json
  checkpoints/<work_id>/<attempt_id>/<checkpoint_id>.json
```

## Regras duras

1. **Não** assumir processo vivo sem fence `pid+starttime` + probe.  
2. Timeout / recovery **nunca** seta `work_status=closed`.  
3. `UNKNOWN_EFFECT` / `PARTIAL_EFFECT` → sem auto-retry cego (`mayAutoRetryAfterEffect` só `NO_EFFECT`).  
4. Diagnostic CLI não exige Agent Runtime (`runtime_required: false`).

## CLI

```bash
evolve recovery scan --data-dir <dir> [--work-id <id>]
evolve recovery diagnose --data-dir <dir> [--work-id <id>]
```

(Comandos `recovery plan|apply` de subtree agents permanecem intactos.)

## Testes

```bash
cd orchestrator && npm run build
cd orchestrator && npm run test:m08a
# não-regressão
cd orchestrator && npm run test:m01
cd orchestrator && npx vitest run tests/unit/v51-m09a-governance-foundation.test.ts
```

## Checklist M08A

- [x] Estado canónico mínimo persistido (relações + IDs estáveis)
- [x] Idempotency keys + reconcile gravações parciais (WorkOpen + PersistWrite)
- [x] Recovery scan: classifica sem assumir vivo; persiste decisão
- [x] Timeout → Attempt classificado; Work permanece open
- [x] Enum efeito parcial completo
- [x] Successor Attempt com `previous_attempt_id` + `checkpoint_id`
- [x] Comando/API diagnóstico sem Agent Runtime
- [x] Testes crash/restart fases críticas
- [x] Docs + execution-plan atualizados
- [ ] M08B (handoff/memória/evidence) — explícito fora

## Fontes / grounding

- Spec M08 em `EvolveLoop_V5.1_Metas_Especificacao`
- M00: ADR-V51-013, `persistence-crash-windows.md`
- Wiki pack EvolveLoop: `PACK_NOT_FOUND` / search `no_hits` (BM25 degradado) — contratos da spec + código M01
