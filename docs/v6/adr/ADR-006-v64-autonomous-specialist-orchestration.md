# ADR-006: EvolveLoop V6.4 — sessão lógica, entrega verificada e catálogo de especialistas

**Status:** Aceito para M00. Nenhum código de motor foi alterado neste registo.  
**Data:** 12 de dezembro de 2026  
**Branch:** `feat/v6.4-autonomous-specialist-orchestration`  
**Base:** `5ba27d6609c91f6272e98a49d160ee6bd7e059c1` (`feat/v6.3-command-center-ux`)  
**Preserva:** ADR-002 (Core dono do estado), ADR-003 (backend universal), ADR-004 (gateway e verificação obrigatória), ADR-005 (StateDB vs JSONL, Ctrl+P = pausa)  
**Fonte do pedido:** documento de metas V6.4 entregue pelo utilizador. As hipóteses desse documento foram relidas no código desta base.

## Contexto

O caminho que o `evolve` usa para uma execução autorizada é `startAuthorizedExecution` em `orchestrator/src/v3/evolve-shell/shell-start-execution.ts`. Nesta base ele:

1. Exige um plano confirmado.
2. Recusa reentrar se a última sessão MSO não estiver em `INIT`, `TRUE-FULL-PASS` ou `BLOCKED` (linhas 165–177).
3. Cria uma sessão MSO nova, avança até `DELEGATING` e faz um único `await backend.execute` (linha 405).
4. Grava o ledger com os tokens que o resultado trouxer, inclusive `null`.
5. Transita para `VALIDATING` com razão `backend_returned` (linhas 446–451).
6. Se o status do backend for `ok`, devolve o controlo ao operador com o texto para rever o diff e correr testes (linhas 457–476). Não chama `runEvidenceValidator`. Não há segundo `execute`. Não há pacote de reparo.

`rg` em `orchestrator/src/v3/evolve-shell` nesta base não encontra `runEvidenceValidator` nem `GlobalTokenEconomyGateway`.

O comentário na linha 458 cita a regra da ADR-002: status `ok` não é `TRUE-FULL-PASS`. O código cumpre a metade negativa. Não cumpre a metade positiva: a validação não corre, e a sessão fica em `VALIDATING`. Uma nova chamada de `startAuthorizedExecution` encontra essa sessão e recusa-se a continuar.

Há outros `VALIDATING` que não são este ciclo:

- `GlobalOpsService.tick` promove `VALIDATING` a `QUEUED` com razão `validation_ok_queued` (`orchestrator/src/v3/ops/global-ops-service.ts`, por volta da linha 443). Isso é admissão de workflow, sem testes.
- `evolve circuit run` chama `runV0Circuit`, e esse circuito chama `runEvidenceValidator` (`orchestrator/src/cli/evolve.ts`, grupo `circuit`). É um comando à parte. Não é o caminho do shell autorizado.
- `MandatoryVerificationEngine` existe dentro de `V62MultiAgentOrchestrator`. Nesta base o construtor aparece em teste (`orchestrator/tests/unit/v62-docker-e2e-benchmark.test.ts`), não no shell.

Wiki: scout e search de 2026-12-12 para V6.4 / `VALIDATING` devolveram `no_hits`, confiança baixa, BM25 degradado (embedder ausente). Pack EvolveLoop inexistente. O código prevalece.

## Hipóteses do documento, nesta base

| Hipótese | Resultado | Evidência |
|---|---|---|
| A execução autorizada chama `backend.execute` e espera o retorno | Confirmada | `shell-start-execution.ts:405` |
| O retorno não abre um ciclo de corrigir, testar e continuar | Confirmada | retorno único em `VALIDATING`; sem segundo `execute` |
| `VALIDATING` do shell não está ligado a uma verificação que reprova e reencaminha | Confirmada para o shell. O validador existe noutro comando | `evolve circuit run` vs shell |
| Harness CLI só expõe stdout, stderr e exit | Confirmada em `5ba27d6` | capacidades `streaming: unsupported` e `tool_calling: partial` em Cursor e Antigravity; tokens `null` |
| OpenRouter devolve tool calls e não fecha o loop | Confirmada | um `POST /chat/completions`; `tool_calls` vão no resultado; o shell não os lê nem reenvia |
| Exit 0 ou `status: ok` viram entrega aceite | Refutada como aceitação | o shell não transita para `TRUE-FULL-PASS`. A entrega também não é rejeitada por evidência: para em `VALIDATING` e pede revisão manual |

A árvore de trabalho em `/home/gaab/Documentos/EvolveLoop` (`feat/v6.3-live-execution`, mesmo SHA, ficheiros por commitar) acrescenta `onEvent` e flush de stdout para a TUI. Não altera o retorno único nem liga o validador. Essa fatia não entra nesta branch.

## Decisão

### 1. Uma sessão lógica, a que já existe

A sessão lógica é a sessão MSO no StateDB (`session_id`, `work_id`, `goal_contract_id`, fencing). Não se cria um segundo repositório de sessão.

`logicalResume` passa a ser permitido a partir de `VALIDATING`: a mesma `session_id` recebe uma nova invocação com contexto de reparo. `nativeResume` só se regista quando o adaptador continuar a mesma conversa do provider. Uma invocação nova com o mesmo `session_id` MSO é continuidade lógica, e o evento tem de dizer isso.

O `session_id` que o OpenRouter gera (`or-<uuid>`) e apaga de `activeControllers` no `finally` não é sessão nativa. O de Cursor/Antigravity (`cursor-<uuid>`, `agy-<uuid>`) identifica o processo e o ficheiro de prompt. Não retomam a conversa interna do harness.

### 2. Capacidades no contrato que já existe

`BackendCapabilities` em `orchestrator/src/v3/backends/types.ts` permanece o contrato. Não há um segundo mapa de capacidades.

O enumerado actual é `supported | partial | unsupported`. A V6.4 acrescenta `unknown`. `partial` continua a ser o valor já persistido; na documentação da V6.4 lê-se como parcialmente suportado. Não se renomeia `partial` neste incremento, para não partir os testes dos adaptadores.

Cada capacidade nova ou reclassificada leva nota e a fonte da evidência (help da CLI, resposta HTTP, ou ausência de API). O nome do provider não concede suporte.

A nota actual do OpenRouter, “tool calls fully governed by Core / ToolBroker”, descreve a forma do payload, não o caminho do shell. Enquanto o shell não executar o loop, a capacidade efectiva desse caminho é `partial`: a resposta pode trazer `tool_calls`; ninguém as executa.

### 3. Entrega só depois do validador que já existe

`startAuthorizedExecution` deixa de terminar em `VALIDATING` com um pedido de revisão manual quando o backend devolve `ok`.

A ordem passa a ser a do documento, reutilizando peças:

1. Resultado e diff recolhidos.
2. `runEvidenceValidator` (determinístico, fora da sessão do agente).
3. Se o contrato exigir revisão independente, `MandatoryVerificationEngine` via `GlobalTokenEconomyGateway`, em leitura, com a reserva de verificação.
4. Falha determinística não é anulada por parecer positivo do modelo.
5. `TRUE-FULL-PASS` só depois desses gates. Caso contrário: classificação da falha, pacote mínimo de reparo, continuação da mesma sessão lógica, dentro de orçamento e de tentativas.

`evolve circuit run` não é substituído por um terceiro validador. O shell passa a usar o mesmo `runEvidenceValidator`.

### 4. Loop de ferramentas nativo no Core, não escondido no adaptador

`OpenRouterOrchestratorBackend.execute` continua a ser uma conclusão HTTP. O ciclo — validar argumentos completos, consultar autoridade, executar no Tool Broker, devolver o resultado, pedir a conclusão seguinte — fica no controlador da sessão e cada inferência passa por `GlobalTokenEconomyGateway.invoke`. O shell, hoje, regista o ledger depois do facto e não chama o gateway.

Harness CLI não emite `tool.started`. Saída de processo é `harness_output` / `process_observation`. Diff é `filesystem_observation`. Tokens ausentes continuam `null` e `cost_provenance: UNAVAILABLE`, nunca zero.

### 5. Eventos no log que já existe

Novos factos da V6.4 entram no `ExecutionEventLog` da ADR-005. Não há outro bus. O shell desta base não escreve nesse JSONL; a TUI recebe linhas por `write`. Ligar o shell ao log é trabalho de integração, não um log novo.

`Ctrl+P` continua pausa (`pauseJourneyTask` / `SIGSTOP` em processo owned). A V6.4 não o reatribui. Intervenção de escopo é evento versionado sobre o contrato; não reescreve o prompt já gravado em `.evolveloop/harness-prompts/`.

### 6. Catálogo de especialistas à parte do perfil observacional

`orchestrator/src/v3/agent-profiles/` guarda métricas observadas por agente e tipo de tarefa. Não é catálogo de instruções. O catálogo L0/L1/L2 da V6.4 é outro módulo. L2 só entra no contexto do perfil escolhido. Um perfil não concede ferramenta, segredo, sandbox nem aceitação.

### 7. Agency Agents: o que foi medido

Diretório `/home/gaab/Downloads/agency-agents-main` e ZIP `/home/gaab/Downloads/agency-agents-main.zip` foram comparados em 2026-12-12. Não é um checkout git. Não há commit para citar.

- ZIP SHA-256: `16814208194a05fddebf6dcf391d2f4dac4549a7868c0feb76ddf937c7fe032b` (2 011 480 bytes).
- Conjunto de ficheiros igual. Nenhum ficheiro partilhado com hash diferente.
- Licença: MIT, copyright 2025 AgentLand Contributors, ficheiro `LICENSE`.
- `divisions.json`: 18 divisões. `integrations/` e `strategy/` não são divisões, como o próprio ficheiro diz.
- `strategy/runbooks.json`: 4 runbooks (`startup-mvp`, `enterprise-feature`, `marketing-campaign`, `incident-response`). Todos os slugs resolvem para um stem de agente nas 18 divisões.
- Agentes com frontmatter `name:` dentro das 18 divisões: **283**. Stems duplicados: 0.
- O documento de metas dizia 268. Essa contagem não se reproduz neste ZIP nem neste diretório. A contagem de trabalho é 283.
- Há mais 1 Markdown com `name: Backend Architect` em `integrations/mcp-memory/`, stem diferente. É saída de conversão, não entra nos 283.
- Scripts em `scripts/install.sh` e `scripts/convert.sh` não foram executados.

A importação futura copia o aviso de copyright para `THIRD_PARTY_NOTICES.md`, guarda hash e caminho, e não trata o corpo do perfil como instrução de sistema.

## Fora deste registo

Não há Session Manager novo, collector, repair loop, tool loop, catálogo importado, comandos `evolve specialists` nem benchmarks. A matriz está em `docs/v6/V6.4/STATUS.md`.

A branch `feat/v6.3-live-execution` e os ficheiros por commitar em `/home/gaab/Documentos/EvolveLoop` ficam onde estão. `main` não é alterada. Não há merge.

## Consequências

- O primeiro código da V6.4 liga o shell ao validador e à continuação da mesma sessão MSO. Sem isso, catálogo de especialistas não fecha o ciclo.
- Reclassificar a capacidade de tool calling do OpenRouter no caminho do shell evita que a nota actual seja lida como loop já feito.
- A contagem 283 substitui 268 em testes do importador. Um teste fixo em 268 falharia contra esta fonte.
