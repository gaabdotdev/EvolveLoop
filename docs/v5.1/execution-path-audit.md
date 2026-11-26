# EvolveLoop V5.1 — Auditoria do caminho de execução que falhou (M00)

**Incidente auditado:** 2026-11-22/23 — Session `mso-f8e5e8a8-0c47-45c6-a057-c0e3c499d583` → `BLOCKED` / `adapter:TIMEOUT`  
**Workspace:** `seagrass` · **Work/Task IDs no kick:** `work-aa3fb77d` / `task-f87d99bb`  
**Adapter:** `cursor` via `CursorCircuitAdapter` → `ExecutionRunner`  
**Evidência runtime:** `.evolveloop/state.db` (mso_sessions / mso_transitions / token_ledger); monitor externo (não é fonte de verdade de código)

**Wiki:** pack `EvolveLoop` = `PACK_NOT_FOUND` (GAP); grounding BM25 degradado — contratos abaixo são do código + StateDb, não inventados.

---

## 1. Cadeia completa (com refs arquivo:linha)

| # | Etapa | Responsável | Path:linha | Estado persistido | Efeitos colaterais | Timeout | Crash / recovery | Logs |
|---|---|---|---|---|---|---|---|---|
| 1 | `evolve intent` | CLI → `runIntentFlow` | `cli/evolve.ts:552–590` → `intake/intent-flow.ts:159–336` | Goal Contract + Goal Document em StateDb; `mso_confirmed` só se `--confirm-mso=true` | evidence `gate.grill-me.json`; mirror GoalContractStore opcional | n/a (síncrono) | DB fechada em `finally`; sem Session MSO | stdout/stderr CLI; evidence dir |
| 2 | Goal Contract | Grill-Me + StateDb | `intent-flow.ts:212–289`; schema `state-db/schema.ts:14–25` | `goal_contracts` row; payload JSON | silent scan workspace (`dirty` no scan) | n/a | partial write se crash mid-save (sem TX multi-store) | grill evidence |
| 3 | Confirmação MSO | CLI flag / TUI / `confirmMso` | `intent-flow.ts:280–289`; TUI `App.tsx` materialize + confirm | `mso_confirmed=1` | **não** spawna agente | n/a | confirm sem kick = Session ainda inexistente | intent log |
| 4 | Keyword kick | TUI / REPL | `App.tsx:676–718` + `isProceedAfterConfirmIntent` (`shell-start-execution.ts:20–26`); **GAP UX:** `continuar` = resume (`task-controls.ts:70`) **antes** de kick | journey pause meta | sem spawn se só `continuar` | n/a | — | TUI activity |
| 5 | `startAuthorizedExecution` | evolve-shell | `shell-start-execution.ts:64–377` | lease workspace + `createMsoSession` | write UI lines | — | `db.close()` em `finally` | shell writes |
| 6 | Session MSO | StateDb | `shell-start-execution.ts:120–144`; transitions `mso/states.ts:22–33` | `mso_sessions` INIT→LOADING_GOALS→ANALYZING→DECOMPOSING→DELEGATING | fencing_token | lease 30 min (`:124`) | Session ativa bloqueia novo kick (`:90–103`) | transition UI |
| 7 | Seleção adapter | circuit | `selectV0AgentAdapter` `cursor-adapter.ts:232–240` | healthCheck | prefer Cursor; se CLI ausente → BLOCKED (`:232–260` shell) | probe sync | — | health message |
| 8 | Consent harness | security | `shell-start-execution.ts:157–227` | transitions → BLOCKED `CONSENT_REQUIRED` se falhar | pode persistir consent | n/a | — | UI |
| 9 | Harness prompt | CursorCircuitAdapter | `cursor-adapter.ts:158–177` | ficheiro `.evolveloop/harness-prompts/sess-*.md` | mkdir | n/a | prompt fica no disco se crash pós-write | prompt file |
| 10 | Spawn | ExecutionRunner | `cursor-adapter.ts:197–221` → `execution-runner/runner.ts:271–437` | in-memory `active` Map; **não** ProcessSessionStore neste path | `detached: true` pgid; env scrub + `inherit_home` | `req.timeout_ms ?? 300_000`; kick passa **600_000** (`shell-start-execution.ts:303`) | timeout → SIGTERM→SIGKILL (`runner.ts:341–369`, `process-supervisor.ts:83–107`) | stdout/stderr in-memory até fim |
| 11 | Timeout / cancel | Runner | `runner.ts:287–370`, `341–369` | resultado `status=timeout` `code=TIMEOUT` | mata árvore PGID | kick: 600s | órfão possível se kill falhar / PID reuse guard | duration_ms |
| 12 | Captura saída | Runner + normalize | `runner.ts:315–322`, `400–428`; `cursor-adapter.ts:65–98` | **não** file-backed neste path (diferente de `cli-process.ts:132–134`) | redaction + byte cap | — | stdout/stderr **perdidos** se parent morrer a meio | NormalizedAdapterResult |
| 13 | Transição MSO | shell | `shell-start-execution.ts:326–373` | WAITING_AGENTS→VALIDATING→**BLOCKED** se não-ok | token_ledger (`:307–324`) | — | BLOCKED permite novo kick (`:95`) | UI + ledger |
| 14 | Ledger / StateDb | StateDb | `recordTokenLedger` + transitions | `token_ledger.status=timeout` `latency_ms≈600410` (incidente) | — | — | ledger append-only | SQLite |

---

## 2. Respostas às verificações obrigatórias (spec M00)

| Pergunta | Achado | Evidência |
|---|---|---|
| Timeout consistente por camadas? | **Parcial.** Kick fixa `600_000`; adapter default `300_000` se omitido; runner default `60_000`; CLI `evolve circuit run` usa `300_000`. Path incidente: 600s propagado. | `shell-start-execution.ts:303`; `cursor-adapter.ts:202`; `runner.ts:287`; `evolve.ts:500` |
| Runner mata processo e descendentes? | **Sim** no path CursorCircuitAdapter→ExecutionRunner: `detached` + `cancelProcessTreeEscalating` (SIGTERM→grace→SIGKILL). | `runner.ts:305–310`, `341–369`; `process-supervisor.ts:83–107` |
| Path `CliProcessAdapterDriver` wait timeout? | **Não mata** no `wait_ms` expire — devolve `PROCESS_SPAWNED_WAIT_TIMEOUT` e processo pode ficar vivo (`orphaned` possível). | `cli-process.ts:200–225` |
| stdout/stderr incremental? | **Não** no path circuit (buffers em memória). **Sim** file-backed no driver `cli-process`. | `runner.ts:315–322` vs `cli-process.ts:130–134` |
| Heartbeat / progresso? | **Ausente** no kick autorizado. | GAP — nenhum probe de progresso no await |
| Processo órfão possível? | **Baixo** no path ExecutionRunner (kill tree); **alto** no path wait_ms do CliProcessDriver; residual se SIGKILL falhar. | acima |
| Attempt e Session estados separados? | **Parcial / GAP.** Session MSO tem máquina própria. `work_id`/`task_id` são gerados no kick (`:126–127`) mas **não** materializam Attempt row tipada no StateDb neste path; ProcessSession é outro eixo (driver registry). | shell + schema |
| `BLOCKED` situações distintas? | **Sim — sobrecarregado:** consent, adapter health, adapter timeout/fail, criteria (GoalContract). Mesmo estado MSO, `reason` distingue. | `shell-start-execution.ts` reasons; `mso/states.ts` |
| Scheduler inicia novo Attempt sem recriar Work? | **Neste path: não.** Cada kick cria novos `work_id`/`task_id` UUID. Scheduler `v3/parallel` não é usado pelo kick shell. | `shell-start-execution.ts:126–127`; ADR-V51-004 |
| Workspace dirty detectado antes de delegar? | **Scan** no intent (`silentScan`) regista dirty; **kick não bloqueia** por dirty. | `intent-flow.ts:175`; GAP M01 |
| Handoff verificável a novo executor? | Continuity module existe; **kick path não emite handoff package** pós-TIMEOUT. | GAP M07/M08 |

---

## 3. Incidente — factos StateDb (não inventados)

```text
session_id = mso-f8e5e8a8-0c47-45c6-a057-c0e3c499d583
state      = BLOCKED
reason     = adapter:TIMEOUT
work_id    = work-aa3fb77d

transitions:
  INIT → LOADING_GOALS → ANALYZING → DECOMPOSING → DELEGATING
       → WAITING_AGENTS (delegated_to_adapter) @ 00:31:41Z
       → VALIDATING (adapter_returned)         @ 00:41:43Z
       → BLOCKED (adapter:TIMEOUT)             @ 00:41:43Z

token_ledger: adapter_id=cursor status=timeout latency_ms=600410
  payload code=TIMEOUT exit_code=null
```

Harness prompt observado: `.evolveloop/harness-prompts/sess-78e7eacd-f719-49ca-a2a5-0b65f2e9e333.md`

---

## 4. Causas (com evidência)

1. **Raiz do BLOCKED:** timeout 600s do `adapter.invoke` síncrono único.  
2. **Contribuinte produto:** objetivo “plano V5.1 completo” num único spawn.  
3. **Contribuinte UX:** `continuar` ≠ kick (`task-controls.ts:70` vs `isProceedAfterConfirmIntent`).  
4. **Contribuinte CLI:** `--confirm-mso` só com valor `"true"` (`evolve.ts:585`).  
5. **Contribuinte contexto:** working tree dirty massivo no dogfood (scan + UI).

---

## 5. Fluxo-alvo (M00 decisão — implementação em M01+/M03)

Ver [sequence-incident.md](./sequence-incident.md) e ADR-V51-012 / ADR-V51-013 em [architecture-decisions.md](./architecture-decisions.md):

- Decomposição em Tasks/Attempts com timeouts por Attempt.  
- Persistência incremental de stdio + heartbeat.  
- `BLOCKED` tipado por reason class; timeout → Attempt `FAILED`/`TIMED_OUT` sem confundir consent.  
- Scheduler reutiliza Work; dirty gate opcional antes de delegate.  
- Execução longa assíncrona com Session retomável (não await único de 10 min no processo TUI).

---

## 6. Ligação a outros entregáveis M00

| Doc | Papel |
|---|---|
| [sequence-incident.md](./sequence-incident.md) | Diagramas incidente + alvo |
| [state-transitions.md](./state-transitions.md) | Work / Task / Attempt / Session |
| [timeout-cancel-matrix.md](./timeout-cancel-matrix.md) | Matriz por camada |
| [persistence-crash-windows.md](./persistence-crash-windows.md) | Janelas de crash |
