# ADR-005: EvolveLoop V6.3 — Command Center sobre o runtime existente

**Status:** Aceito para o incremento UX-M00/M01 desta branch  
**Data:** 10 de dezembro de 2026  
**Branch:** `feat/v6.3-command-center-ux`  
**Base:** `d265f4f450b90c7409138a2bb7e799d2fea56f87` (`test/v6.2-full-pipeline-benchmarks`)  
**Preserva:** ADR-003 §2.4 (StateDB é o dono do estado corrente), ADR-004 (V6.2), o daemon UDS em `orchestrator/src/v3/daemon/uds.ts`, a TUI Ink e o measurement plane

## Contexto

A wiki não tem contrato para o Command Center (scout `EvolveLoop V6.3 command center` em 2026-12-10: `no_hits`, BM25 degradado, embedder ausente). A decisão abaixo segue o código.

O que já existe e não será substituído:

- TUI Ink (`orchestrator/src/cli/tui/`), com janela de atividade de no máximo 5 eventos.
- Shell com `Ctrl+P` = pausa/retoma, `Ctrl+C` = interrupção, `Ctrl+D` = detach. Com o daemon ligado, o detach não cancela runs.
- Daemon UDS em `<workspace>/.evolveloop/runtime.sock`, vários clientes, desconexão não cancela runs.
- StateDB (`mso_sessions` e o restante do Core) como estado corrente.
- Measurement plane (`orchestrator/src/telemetry/measurement-plane/`) como telemetria. Não há um segundo sistema de métricas.

## Decisão

1. **Estado corrente e histórico são sistemas diferentes.** O StateDB continua dono do estado. O `ExecutionEventLog` (JSONL, `schema_version` 1, `sequence` monotônico) é só histórico. A UI não grava no StateDB e não concede autoridade.
2. **A TUI continua em Ink.** Não há troca de stack. Mouse, paleta visual, cinco áreas e grafo textual não entram neste incremento.
3. **O daemon ganha um modo opcional.** Sem `auth_token`, o protocolo antigo permanece. Com token, `hello` é obrigatório, o socket fica `0600`, e `mode: "monitor"` não pode `run_start`, `run_complete` nem `inbox_publish`. `subscribe` replay a partir de `after_sequence`. O cliente não pode injetar `execution_event`.
4. **Quem grava o evento é o daemon**, para o ciclo de vida que ele próprio observa (`runtime.started`, `runtime.stopped`, `run.started`, `run.completed`, `client.attached`, `client.detached`). Os demais tipos do schema existem para o Core emitir depois. Este incremento não liga os estágios do orquestrador ao log.
5. **Ctrl+P não vira paleta.** O atalho reservado da paleta é `Ctrl+K`. O filtro da paleta existe; o atalho ainda não está ligado no stdin.
6. **Projeções puras** (timeline, ETA, atenção, densidade, paleta) só formatam dados recebidos. Sem completed/total/elapsed observáveis, a ETA é exatamente `ETA unavailable`.

## Fora deste incremento

Dashboard de agentes, aprovações novas, diff ao vivo, grafo, inspector de performance, modos visual full/compact/minimal aplicados ao Ink, recuperação de processo após reboot, e ponte dos eventos de provider/Docker/verificação. Ver `docs/v6/V6.3/STATUS.md`.

## Consequências

- Testes antigos do daemon que não passam token continuam válidos.
- Um replay do JSONL reconstrói o histórico de vida do socket, não o estado interno de um worker.
- Heartbeats podem ser descartados quando o índice quente está cheio. Eventos críticos são gravados no disco. O índice em memória tem teto; o ficheiro JSONL cresce.
- A janela de deduplicação por `event_id` também tem teto. Um id expulso dessa janela pode ser anexado outra vez.
