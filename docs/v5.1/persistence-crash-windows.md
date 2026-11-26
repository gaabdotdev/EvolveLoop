# EvolveLoop V5.1 — Persistência e janelas de crash (M00)

Inventário dos pontos onde estado é escrito e o que acontece se o processo morrer entre passos. Path principal: intent → kick autorizado (incidente TIMEOUT).

---

## 1. Inventário de stores

| Store | Path típico | Formato | Quem escreve | Canónico? |
|---|---|---|---|---|
| StateDb | `<ws>/.evolveloop/state.db` | SQLite WAL | intent, MSO, ledger, leases, task_graph_nodes, evidence, … | **Sim** (ADR-V51-002) |
| GoalContract mirror | data-dir / mirror dir | JSON files | intent opcional | Satélite |
| TaskGraph file store | `v3/task-graph` paths | JSON | Coordinator / graph APIs | Plano canónico; **não** no kick shell |
| WorkLedger | StateDb `work_ledger_entries` + file APIs | append | Coordinator / ledger | Satélite |
| Process sessions | `<data>/process-sessions/<work>.json` | JSON atomic rename | CliProcessDriver | Sessões OS harness |
| Harness prompts | `.evolveloop/harness-prompts/` | markdown | CursorCircuitAdapter / CliProcess | Artefacto |
| Stdio logs (CliProcess) | harness-prompts `*.stdout.log` | files | spawn fds | Evidência OS |
| Grill evidence | `.evolveloop/evidence/gate.grill-me.json` | JSON | intent-flow | Gate |
| Agent registry | data-dir agents JSON | JSON | registry store | Identidade Agent |
| Journey pause | StateDb schema_meta | key/value | TUI / CLI pause | Eixo UI |
| Memory DB | memory schema | SQLite | memory module | Separado |
| Token ledger | StateDb | rows | kick / circuit | Audit spend |

---

## 2. Janelas de crash — caminho intent

| Após… | Persistido | Perdido se crash | Recuperação |
|---|---|---|---|
| silentScan / grill in-memory | nada | perguntas/respostas | re-run intent |
| writeGrillEvidence | evidence file | contract | re-run |
| saveGoalContract | contract row | document se crash entre saves | re-run / revise |
| saveGoalDocument | document | mso_confirmed se crash antes confirm | confirmMso |
| confirm_mso | flag | Session ainda inexistente | kick |

**Risco G:** GoalContract + document + mirrors sem transação única multi-store.

---

## 3. Janelas de crash — caminho `startAuthorizedExecution`

| Após… | Persistido | Perdido se crash | Risco |
|---|---|---|---|
| acquireWorkspaceLease | lease ativa | — | lease stale até expiry (fencing) |
| createMsoSession + chain → DELEGATING | Session + transitions | adapter não invocado | Session “ativa” bloqueia novo kick até BLOCKED/TRUE-FULL-PASS/INIT (`shell-start-execution.ts:90–103`) — **crash aqui = Session presa** sem RECOVERING automático |
| write prompt file | `sess-*.md` | invoke | prompt órfão ok |
| spawn runner | (memória) active Map | **stdio em memória**; PID sem ProcessSession neste path | **órfão possível** se parent morrer antes do timeout handler; sem registo cancelável no ProcessSessionStore |
| mid-await (agente a correr) | Session WAITING_AGENTS | resultado / ledger | Session presa; processo filho detached pode continuar |
| pós-timeout kill | — | se kill falhar, filho vivo | residual orphan |
| recordTokenLedger + VALIDATING/BLOCKED | ledger + MSO | UI only | recuperável: Session BLOCKED permite novo kick |

### Incidente

Crash **não** ocorreu; timeout normal. Janela crítica observada: ~600s em WAITING_AGENTS com processo detached — TUI/processo pai bloqueado no await.

---

## 4. Janelas — CliProcessDriver (comparativo)

| Após… | Persistido | Nota |
|---|---|---|
| dry-run prompt + session dry_run | JSON session | seguro |
| spawn + upsert running + identity | JSON + starttime | cancelável |
| wait_ms expire | return WAIT_TIMEOUT **sem kill** | filho pode ficar `orphaned` |
| exit finalize | status exited | ok |

---

## 5. Multi-store open Work (risco P0)

Abertura “lógica” de Work atravessa Coordinator + GoalContract + TaskGraph + StateDb **sem** commit atómico único (auditoria §4 architecture-audit).  
Crash a meio → stores divergentes. Mitigação alvo: intenção/commit ou TX (M01/M08) — ver migration-plan Fase B.

---

## 6. Checklist de recovery (alvo ADR-V51-013)

1. Reconciliar Session WAITING_AGENTS sem heartbeat recente → RECOVERING.  
2. Scan ProcessSession + `/proc` starttime → cancel ou reattach.  
3. Não reutilizar fencing_token stale.  
4. Handoff package com prompt path + last stdout offset + Attempt id.  
5. Dirty workspace: registar no Attempt, não silenciar.
