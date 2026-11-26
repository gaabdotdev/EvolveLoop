# EvolveLoop V5.1 — Sequência do incidente e fluxo-alvo (M00)

Fonte factual: [execution-path-audit.md](./execution-path-audit.md) + StateDb session `mso-f8e5e8a8-…`.

---

## 1. Diagrama de sequência — incidente (2026-11-22/23)

```mermaid
sequenceDiagram
  autonumber
  actor U as Operador
  participant CLI as evolve CLI/TUI
  participant IF as runIntentFlow
  participant DB as StateDb
  participant SE as startAuthorizedExecution
  participant AD as CursorCircuitAdapter
  participant ER as ExecutionRunner
  participant CA as cursor-agent (-p)

  U->>CLI: evolve intent --text "Execute V5.1…"
  CLI->>IF: runIntentFlow(persist)
  IF->>DB: saveGoalContract (mso_confirmed=false nesta ronda)
  IF-->>CLI: Plan aguarda confirmação
  Note over CLI,U: Sintoma "nada acontece" = wait de input

  U->>CLI: "continuar"
  Note over CLI: parseTaskControlLine → resume<br/>NÃO chama startAuthorizedExecution
  CLI-->>U: Task retomada (pause limpa)

  U->>DB: confirmMso=true (operador/unstick)
  U->>CLI: "executar" / "ok"
  CLI->>SE: startAuthorizedExecution
  SE->>DB: acquireWorkspaceLease + createMsoSession
  SE->>DB: INIT→…→DELEGATING
  SE->>AD: selectV0AgentAdapter + healthCheck
  SE->>DB: WAITING_AGENTS
  SE->>AD: invoke(timeout_ms=600000)
  AD->>AD: write harness-prompts/sess-….md
  AD->>ER: runner.run(argv=agent -p …, timeout=600s)
  ER->>CA: spawn detached pgid
  Note over CA: processo vivo ~10 min (cold start + trabalho)
  ER->>CA: SIGTERM→SIGKILL (timeout)
  ER-->>AD: status=timeout code=TIMEOUT
  AD-->>SE: NormalizedAdapterResult timeout
  SE->>DB: recordTokenLedger(latency≈600410)
  SE->>DB: VALIDATING → BLOCKED (adapter:TIMEOUT)
  SE-->>CLI: started=true mso=BLOCKED
  CLI-->>U: Delivery / Session bloqueada
```

---

## 2. Diagrama de sequência — fluxo-alvo (decisão M00; build M01–M08)

```mermaid
sequenceDiagram
  autonumber
  actor U as Operador
  participant CLI as evolve CLI/TUI
  participant WR as Work Runtime canónico
  participant DB as StateDb
  participant SCH as Scheduler (v3/parallel)
  participant EX as Executor (native|adapter)
  participant ER as ExecutionRunner

  U->>CLI: intent estreito (ex.: só M00)
  CLI->>WR: open Work + GoalContract + TaskGraph
  WR->>DB: TX/intenção-commit (multi-store reconcile)
  U->>CLI: confirmar Plan (MSO)
  CLI->>WR: authorize + decompose → Tasks
  WR->>DB: Tasks PENDING; Session DECOMPOSING→DELEGATING
  SCH->>DB: listReadyTasks / scheduleReadyTasks
  SCH->>WR: create Attempt (novo id; mesmo Work/Task)
  WR->>EX: invoke Attempt (timeout por Attempt; heartbeat)
  EX->>ER: run (stdio file-backed + progress events)
  alt timeout Attempt
    ER-->>EX: TIMED_OUT + kill tree
    EX->>DB: Attempt FAILED; Task IN_PROGRESS|BLOCKED tipado
    WR->>DB: Session RECOVERING (não colapsar consent/timeout)
    WR-->>CLI: handoff package verificável
  else sucesso Attempt
    ER-->>EX: ok + evidence refs
    EX->>DB: Attempt SUCCEEDED; evidence
    WR->>DB: VALIDATING → True-Full-Pass só com validator
  end
```

---

## 3. Diff incidente → alvo (resumo)

| Dimensão | Incidente | Alvo |
|---|---|---|
| Escopo do kick | Plano V5.1 inteiro | Task/Attempt unitária |
| Await | Síncrono 600s no processo TUI | Async + Session retomável (ADR-V51-012) |
| Timeout | Um teto para tudo | Por Attempt + política (matriz) |
| Stdio | Memória no circuit path | File-backed + ledger de progresso |
| Work reuse | Novo work_id a cada kick | Work estável; novos Attempts |
| BLOCKED | Bucket único | Reason class + recovery path |
| Dirty tree | Ignorado no kick | Gate/aviso antes de delegate |
| Handoff | Ausente pós-TIMEOUT | Pacote verificável (M07/M08) |
