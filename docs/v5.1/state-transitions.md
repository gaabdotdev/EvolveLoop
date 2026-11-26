# EvolveLoop V5.1 — Transições Work / Task / Attempt / Session (M00)

**Precedência:** tipos no código > este doc.  
**GAP:** Attempt tipado como entidade de primeira classe **não** está materializado no path `startAuthorizedExecution` (só `work_id`/`task_id` string + Session MSO + ProcessSession opcional).

---

## 1. Session (MSO) — canónico hoje

Fonte: `orchestrator/src/v3/mso/states.ts`.

| From | To legais | Uso observado no kick |
|---|---|---|
| INIT | LOADING_GOALS | createMsoSession |
| LOADING_GOALS | ANALYZING | transitionChain |
| ANALYZING | DECOMPOSING | transitionChain |
| DECOMPOSING | DELEGATING | transitionChain |
| DELEGATING | WAITING_AGENTS | pós health/consent OK |
| WAITING_AGENTS | VALIDATING | adapter retornou |
| VALIDATING | TRUE-FULL-PASS / DECOMPOSING / DELEGATING / **BLOCKED** | kick: ok→fica VALIDATING (sem Evidence Validator); fail/timeout→BLOCKED |
| BLOCKED | RECOVERING | matriz legal; **kick não entra** em RECOVERING automaticamente |
| RECOVERING | DELEGATING | retomada |
| TRUE-FULL-PASS | ∅ | terminal |

**Incidente:** INIT→…→WAITING_AGENTS→VALIDATING→BLOCKED (`adapter:TIMEOUT`).

### Semântica de BLOCKED (sobrecarga)

| Reason (exemplos) | Significado | Retry |
|---|---|---|
| `CONSENT_REQUIRED` | Política / consent | Grant consent + novo kick |
| `adapter:CLI_NOT_AVAILABLE` | Health | Instalar CLI / escolher executor |
| `adapter:TIMEOUT` | Tempo esgotado | Novo kick (novo work_id hoje) ou alvo: Attempt retry |
| `adapter:*` fail | Falha harness | Diagnóstico + retry |

---

## 2. Work — estados de produto

Fonte: `orchestrator/src/v3/goal-contract/types.ts` (`WorkState`).

| Estado | Significado | Persistência observada |
|---|---|---|
| NOT_PASS | Ainda não passou verificação | Ledger / GoalContract |
| IN_PROGRESS | Em curso | Ledger snapshot |
| VERIFICATION | Em verificação | — |
| RECOVERY | Recuperação | — |
| BLOCKED | Bloqueado | — |
| CANCELLED | Cancelado | — |
| TRUE_FULL_PASS | Aceite verificada | **não** setável por prosa de agente |

**Kick shell:** gera `work_id` mas **não** atualiza sistematicamente uma máquina WorkState no StateDb neste path (IDs + Session + token_ledger). Fonte canónica de identidade: ADR-V51-002 → StateDb; WorkLedger é satélite.

---

## 3. Task — estados

Fonte: `goal-contract/types.ts` (`TaskState`) + `task-graph/`.

| Estado | Scheduler (`listReadyTasks`) | Notas |
|---|---|---|
| PENDING | Candidata se deps PASS | Default create |
| IN_PROGRESS | Não ready | Em execução |
| PARTIAL_PASS | Pode desbloquear deps parciais | `task-graph/types.ts` |
| TRUE_PASS | Terminal sucesso | |
| BLOCKED | Não schedule | |
| FAILED | Não schedule | |
| CANCELLED | Não schedule | |

**Kick shell:** cria `task_id` string **sem** inserir nó TaskGraph neste path → GAP face ao plano canónico ADR-V51-003.

---

## 4. Attempt — estado atual vs alvo

### Hoje (observado)

| Conceito | Onde vive | Estados |
|---|---|---|
| ProcessSession (harness driver path) | `process-sessions/*.json` | `running` \| `exited` \| `cancelled` \| `dry_run` \| `orphaned` |
| Circuit invoke | Resultado efémero + token_ledger.status | `ok` / `timeout` / `failed` / `blocked` / `cancelled` |
| Attempt row canónica | **Ausente** no schema kick path | GAP M03/M08 |

### Alvo (ADR-V51-013)

| Estado Attempt | Trigger | Efeito em Task/Session |
|---|---|---|
| CREATED | Scheduler aloca | Task → IN_PROGRESS |
| RUNNING | Executor spawn | Session WAITING_AGENTS |
| SUCCEEDED | exit 0 + evidence mínima | Task progress / VALIDATING |
| TIMED_OUT | timeout kill | Task BLOCKED tipado ou retry policy |
| FAILED | exit ≠0 / adapter fail | idem |
| CANCELLED | cancel explícito | Task CANCELLED ou requeue |
| ORPHAN_RECOVERED | reconciler | Session RECOVERING |

---

## 5. Tabela cruzada (incidente)

| Entidade | ID | Estado final | Transição chave |
|---|---|---|---|
| Session MSO | `mso-f8e5e8a8-…` | BLOCKED | VALIDATING→BLOCKED `adapter:TIMEOUT` |
| Work | `work-aa3fb77d` | (id só; sem WorkState row no path) | criado no kick |
| Task | `task-f87d99bb` | (id só) | criado no kick |
| Attempt | n/a | representado por ledger `timeout` | latency_ms=600410 |
| ProcessSession | n/a neste path | circuit não usa ProcessSessionStore | — |

---

## 6. Journey pause (eixo separado)

`cli/tui/journey-pause.ts` — meta StateDb `journey_task_pause`.  
**Não** é estado MSO nem Attempt. Keyword `continuar` limpa pause; **não** avança Session.
