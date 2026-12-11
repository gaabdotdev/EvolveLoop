# Unified Event Stream (V6.3)

**Estado:** implementado como histórico JSONL. Não é o estado corrente.

## Dono de cada coisa

| Sistema | Papel |
|---|---|
| StateDB | Estado corrente da sessão e dos vereditos. A UI não escreve aqui. |
| Measurement plane | Telemetria já existente. Continua no lugar. |
| `ExecutionEventLog` | Histórico append-only para replay do Command Center. |

Ficheiro: um JSONL escolhido por quem cria o log. O daemon recebe a instância em `event_log`. Sem isso, `subscribe` responde `event_log_unavailable`.

## Evento

`schema_version` é 1. `sequence` começa em 1 e só aumenta quando o evento é gravado. O timestamp não ordena. `summary` e metadados passam por `redactSecrets` / `sanitizeDeep` antes do disco.

Tipos aceites: a lista em `EXECUTION_EVENT_TYPES`. Tipos fora da lista são rejeitados. `client.attached` e `client.detached` são extensão deste schema para o ciclo de vida do socket; não vêm do spec de produto como nomes de estágio.

## Replay e pressão

- `replay(afterSequence)` devolve eventos com `sequence` maior que o cursor, ordenados por `sequence`.
- Linha JSON inválida ou schema errado incrementa `corruptCount` e é ignorada.
- O mesmo `event_id` dentro da janela devolve `duplicate` e não avança a sequence.
- Com o índice quente cheio, eventos descartáveis não são escritos (`dropped` / `backpressure`). Eventos críticos são escritos e o índice em memória corta os mais antigos.

O daemon, quando tem log, grava apenas o que ele observa: arranque e paragem do socket, attach e detach de cliente, `run.started` e `run.completed` em resposta ao protocolo. O cliente que enviar `execution_event` recebe `execution_event_client_forbidden`.
