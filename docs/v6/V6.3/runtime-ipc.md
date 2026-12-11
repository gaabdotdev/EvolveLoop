# Runtime IPC (V6.3)

**Estado:** parcial. O transporte continua o Unix domain socket do daemon V1. Não há listen em TCP.

## Socket

Caminho por omissão: `<workspace>/.evolveloop/runtime.sock`. Depois do `listen`, o daemon tenta `chmod 0600`.

Sem `auth_token`, o protocolo anterior (`ping`, `status`, `run_start`, `run_complete`, `inbox_publish`) fica igual. Os testes `v1-orch-01` e o inbox sync não precisam de `hello`.

## Com token

1. Qualquer comando antes de `hello` com o token certo responde `unauthorized`.
2. `hello` aceita `mode`: `control` (omissão) ou `monitor`.
3. `monitor` não pode `run_start`, `run_complete` nem `inbox_publish` (`monitor_readonly`). Pode `ping`, `status` e `subscribe`.
4. `subscribe` com `after_sequence` responde `subscribe_ok` e depois frames `execution_event` sem o id do pedido, para os listeners do cliente.
5. Vários clientes podem subscrever. Nenhum deles passa a ser dono do StateDB. O detach continua a anular `owner_client_id` e a deixar o run no mapa.

Protocolo: `DAEMON_PROTOCOL_VERSION` = 1.

## O que isto não é

- Não recupera um processo morto.
- Não autentica um cliente remoto em rede.
- Não é um segundo daemon ao lado do coordenador em `orchestrator/src/v3/coordinator/daemon.ts`. Esse coordenador não foi alterado.
