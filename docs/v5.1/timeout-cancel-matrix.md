# EvolveLoop V5.1 — Matriz timeout / cancelamento (M00)

Referências de código verificadas 2026-11-24.

---

## 1. Timeouts por camada

| Camada | Default | Override | Kill / comportamento | Persistência saída | Heartbeat |
|---|---|---|---|---|---|
| CLI `evolve circuit run/fire-5` | `adapter_timeout_ms=300_000` | `--timeout` | via adapter→runner | ledger / circuit_runs | não |
| `startAuthorizedExecution` kick | **fixado `600_000`** | nenhum no API atual | await adapter | token_ledger + MSO | não |
| `CursorCircuitAdapter.invoke` | `req.timeout_ms ?? 300_000` | do caller | Runner | buffers → normalize | não (nota cold 70–90s) |
| `ExecutionRunner.run` | `timeout_ms ?? 60_000` | request | **SIGTERM→grace→SIGKILL** PGID | stdout/stderr memória + redact | não |
| `ExecutionRunner.runSync` | `timeout_ms ?? 60_000` | request | `spawnSync` killSignal SIGTERM | buffers | não |
| `CliProcessAdapterDriver` | `wait_ms` opcional | request | **não mata** no wait expire → `PROCESS_SPAWNED_WAIT_TIMEOUT` | **file-backed** stdout/stderr | não |
| Workspace lease (kick) | `30 * 60_000` | hardcode | fencing stale clear | workspace_leases | renew path separado |
| TUI delivery verify | `120_000` | opts | comando verify | — | — |
| First-run probe spawnSync | `5000` | — | spawnSync | — | — |
| SQLite busy_timeout | `5000` | pragma | n/a | — | — |

### Incidente

| Campo | Valor |
|---|---|
| Camada que disparou | ExecutionRunner via CursorCircuitAdapter |
| Timeout efetivo | 600_000 ms (do kick) |
| latency_ms ledger | 600410 |
| Cancel tree | sim (path runner) |

---

## 2. Cancelamento por superfície

| Superfície | API | Sinal | Escala árvore? | Marca estado |
|---|---|---|---|---|
| ExecutionRunner.timeout | timer interno | SIGTERM→SIGKILL | sim (`cancelProcessTreeEscalating`) | result `timeout` |
| ExecutionRunner.cancel(pid) | `cancel(pid)` | SIGTERM default | sim se identity conhecida | caller |
| ProcessSessionStore.cancel | store.cancel | SIGTERM + SIGKILL@2s | sim se starttime | `cancelled` |
| CliProcess wait_ms expire | Promise timer | **nenhum** | não | status `accepted` code WAIT_TIMEOUT; proc pode `orphaned` |
| TUI Ctrl+C / cancel task | journey/UI | destrutivo UI; **não** garante kill harness circuit path | GAP | journey / delivery |
| TUI Ctrl+D detach | exit TUI | não kill | — | session pode continuar |
| `evolve pause` / journey pause | StateDb meta | **não** sinal OS | — | pause only |

---

## 3. Inconsistências (dívida M01/M07)

1. Três defaults (60s / 300s / 600s) sem política única.  
2. Circuit path mata no timeout; CliProcess wait path **não**.  
3. Stdio file-backed só no CliProcess — circuit perde output se parent crash mid-run.  
4. Cancel TUI ≠ cancel Attempt/processo no kick síncrono (TUI bloqueada no await).  
5. Sem heartbeat → timeout trata “trabalhando lento” igual a “morto”.

---

## 4. Política-alvo (ADR-V51-012/013)

| Evento | Attempt | Task | Session MSO | Processo |
|---|---|---|---|---|
| soft timeout (sem progresso) | TIMED_OUT | policy retry/BLOCKED | RECOVERING ou WAITING tipado | kill tree |
| hard cancel operador | CANCELLED | CANCELLED ou requeue | BLOCKED reason=cancel | kill tree |
| wait-only (observabilidade) | ainda RUNNING | IN_PROGRESS | WAITING_AGENTS | vivo; **não** fingir complete |
| consent missing | não cria RUNNING | — | BLOCKED consent | sem spawn |
