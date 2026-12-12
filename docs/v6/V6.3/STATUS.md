# EvolveLoop V6.3 — estado do Command Center

Baseline desta branch: `d265f4f450b90c7409138a2bb7e799d2fea56f87`.  
ADR: `docs/v6/adr/ADR-005-v63-command-center.md`.

Legenda: **implementado** tem código e teste neste incremento. **parcial** reutiliza código anterior ou cobre só uma fatia. **planejado** não foi escrito. **não suportado** neste incremento, com alternativa quando existe.

| Tema | Estado | Onde |
|---|---|---|
| Unified Event Stream | implementado (schema, JSONL, sequence, dedup, replay, backpressure, redaction) | `orchestrator/src/v3/command-center/execution-events.ts` |
| Runtime IPC | parcial. UDS existente + `hello` / `subscribe` / monitor opcionais. Sem porta de rede | `orchestrator/src/v3/daemon/uds.ts` |
| Persistent runtime | parcial. O daemon já sobrevive ao detach do cliente. Não há processo supervisor novo nem retomada após reboot | daemon UDS |
| Session management | parcial. Comandos e StateDB anteriores. Sem session switcher novo | — |
| Live execution | parcial. A TUI mostra o Command Center no ecrã inicial e durante a execução. A timeline só lista eventos já gravados no JSONL. Os estágios do orquestrador ainda não emitem esses eventos | `cli/tui/CommandCenter.tsx`, `view.ts` |
| Agent dashboard | planejado | — |
| Mouse | não suportado neste incremento. Teclado do shell anterior continua | `keybindings.ts` |
| Keyboard / command palette | parcial. Filtro puro. Atalho reservado `Ctrl+K`, não ligado. `Ctrl+P` continua pausa | `palette.ts`, `docs/v0/CLI-KEYBINDINGS.md` |
| Global search | planejado | — |
| Attention / human-in-the-loop | parcial. Classificação do evento. O painel de aprovação Ink anterior não foi ligado a este log. A UI não aprova nada | `attention.ts`, `ApprovalPanel.tsx` |
| Checkpoint / workspace / diff | planejado. Git e worktrees existentes não ganharam vista nova | — |
| Execution graph / comunicação | planejado | — |
| Performance / tokens / ETA / comparação | parcial. ETA só com completed, total e elapsed. Sem inspector e sem comparação de runs | `eta.ts` |
| Diagnostic center | planejado | — |
| Permission inspector | planejado. A UI não concede permissão | — |
| Interactive / headless / monitor | parcial. TUI Ink e shell sem TTY já existiam. Monitor é o modo read-only do socket, sem ecrã próprio. `formatEventsNdjson` só serializa eventos | daemon + `timeline.ts` |
| Layout full / compact / minimal | parcial. `resolveTerminalDensity` não está aplicado ao Ink. O layout atual continua `resolveLayoutMode` | `layout-density.ts` |
| Design system | planejado. Paleta do spec não foi aplicada ao Ink | — |

## Critérios V63

| ID | Estado | Evidência |
|---|---|---|
| V63-01 .. V63-05 | ver relatório Git da branch | commits e `git status` |
| V63-06 | implementado | esta ADR |
| V63-07 .. V63-09 | implementado no log JSONL | `v63-execution-events.test.ts`, `v63-daemon-command-center.test.ts` |
| V63-10 .. V63-17 | não concluído | timeline/paleta são funções; a TUI não as mostra |
| V63-18 | parcial | detach anterior + eventos de vida do socket |
| V63-19 .. V63-35 | não concluído | — |
| V63-36 | parcial | TUI Ink anterior, sem as cinco áreas |
| V63-37 | parcial | shell sem TTY anterior; sem modo JSON novo de execução |
| V63-38 | parcial | `hello` com `mode: "monitor"` no socket |
| V63-39 .. V63-42 | não concluído | sem teste de carga da TUI, sem regressão de segurança além do token local, sem e2e de orquestração |

## Limitações

- O log não substitui o StateDB nem o measurement plane.
- Heartbeats (`runtime.heartbeat`, `agent.heartbeat`, `agent.idle`, `agent.file.read`) podem ser descartados quando o índice quente está cheio. Não são gravados nesse caso.
- O replay lê o JSONL inteiro para a memória da chamada. Não há índice secundário.
- A deduplicação por `event_id` vale dentro da janela (`idWindow`, no mínimo `maxRetained`).
- Nenhum estágio do orquestrador emite ainda estes eventos. Uma execução real não aparece sozinha na timeline.
- Não há métrica de latência de render medida neste incremento.
