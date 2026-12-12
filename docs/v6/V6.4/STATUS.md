# EvolveLoop V6.4 — auditoria M00

ADR: `docs/v6/adr/ADR-006-v64-autonomous-specialist-orchestration.md`.  
Branch: `feat/v6.4-autonomous-specialist-orchestration`.  
Base: `5ba27d6609c91f6272e98a49d160ee6bd7e059c1`.  
Worktree: `/home/gaab/Documentos/evolveloop-v6.4`.

A árvore `/home/gaab/Documentos/EvolveLoop` permanece em `feat/v6.3-live-execution`, com a fatia de telemetria Ink por commitar. Essa fatia não está nesta branch. Não há merge e `main` não foi tocada.

Legenda: **reproduzido** foi visto no código desta base. **existe noutro caminho** há módulo, e o shell autorizado não o usa. **não feito** não há integração V6.4.

## O que o caminho autorizado faz hoje

`startAuthorizedExecution` faz um `backend.execute`, grava o ledger e transita a sessão MSO para `VALIDATING` porque o backend voltou. Com status `ok`, devolve a mensagem para o operador rever o diff. Não corre `runEvidenceValidator`. Não continua a sessão.

Se a sessão ficou em `VALIDATING`, a chamada seguinte recusa-se: só reentra a partir de `INIT`, `TRUE-FULL-PASS` ou `BLOCKED`.

| Backend | O que o `execute` observa | O que não observa | Continuidade |
|---|---|---|---|
| OpenRouter | Um JSON de `/chat/completions`. Tokens se `usage` vier. `tool_calls` se a mensagem os trouxer. Cancelamento por `AbortController` enquanto o pedido está no mapa | Streaming (o código pede JSON, não SSE). Execução das tools. Workspace. Sessão HTTP depois do `finally` | Nova invocação teria de ser montada pelo Core. O adaptador não a faz |
| Cursor | stdout, stderr, exit, PID owned, prompt gravado em `.evolveloop/harness-prompts/` | Tool calls internas. Tokens (`null`, `UNAVAILABLE`). Conversa interna do CLI | Processo novo. O `session_id` é local |
| Antigravity | O mesmo padrão, binário `agy`, sem fallback para Cursor | O mesmo | O mesmo |

`GlobalTokenEconomyGateway` não está no shell. O ledger da execução autorizada é escrito depois do retorno.

`ExecutionEventLog` não é escrito pelo shell. A ADR-005 já dizia que os estágios do orquestrador não emitem o JSONL.

`Ctrl+P` continua pausa, com `SIGSTOP` só quando há processo owned e a identidade confere. Não há protocolo de mudança de escopo versionada.

## Agency Agents

Medido em 2026-12-12. Diretório e ZIP são o mesmo conteúdo. O diretório não é um repositório git.

| Facto | Valor |
|---|---|
| ZIP SHA-256 | `16814208194a05fddebf6dcf391d2f4dac4549a7868c0feb76ddf937c7fe032b` |
| Licença | MIT, Copyright (c) 2025 AgentLand Contributors |
| Divisões em `divisions.json` | 18 |
| Runbooks | 4, slugs todos resolvidos |
| Perfis com `name:` nas 18 divisões | 283 |
| Stems duplicados nessas divisões | 0 |
| Contagem 268 do documento de metas | Não reproduzida nesta fonte |

`integrations/` é saída de conversão, não divisão. Os scripts de instalação não foram executados.

## Critérios V64

| ID | Estado | Evidência |
|---|---|---|
| V64-01 | reproduzido neste registo | esta ADR e este ficheiro |
| V64-02 | reproduzido por leitura do controlo em `5ba27d6` | tabela da ADR-006. Sem corrida live paga nesta auditoria |
| V64-03 | existe noutro caminho | `BackendCapabilities` declara suporte, sem `unknown` e sem evidência por capacidade no sentido da V6.4 |
| V64-04 | não feito | a sessão MSO existe; não há continuação a partir de `VALIDATING` |
| V64-05 | não feito | nenhum adaptador retoma conversa nativa |
| V64-06 | decidido, não implementado | ADR-006 §1 |
| V64-07 .. V64-18 | não feito | collector, tool loop, repair, delivery gate e intervenção de escopo |
| V64-19 | parcial | o prompt do harness é um ficheiro novo por `session_id`; não há versão de contrato para intervenção |
| V64-20 | reproduzido | contagens acima |
| V64-21 .. V64-36 | não feito | importação, resolver, composer, orçamento, testes e benchmarks da V6.4 |
| V64-37 | parcial | limitações desta base estão nesta página; o motor ainda não mudou |

## Ordem seguinte

1. Ligar `startAuthorizedExecution` a `runEvidenceValidator` e permitir continuar a mesma sessão MSO depois de uma falha. Sem isto, `VALIDATING` continua a ser um beco.
2. Loop de tool calls do OpenRouter no Core, com o gateway da V6.2, argumentos completos e o Tool Broker.
3. Collector com proveniência, sem inventar tool events de harness.
4. Importar os 283 perfis para L0/L1/L2, com `THIRD_PARTY_NOTICES.md`, sem correr `install.sh`.

Cada passo precisa de teste. Presença de ficheiro não fecha o critério.
