# EvolveLoop V6.4 — ciclo fechado e catálogo de especialistas

ADR: `docs/v6/adr/ADR-006-v64-autonomous-specialist-orchestration.md`.  
Branch: `feat/v6.4-autonomous-specialist-orchestration`.  
Base: `5ba27d6609c91f6272e98a49d160ee6bd7e059c1`.  
Worktree: `/home/gaab/Documentos/evolveloop-v6.4`.

A árvore `/home/gaab/Documentos/EvolveLoop` permanece em `feat/v6.3-live-execution`. Não há merge e `main` não foi tocada.

Um critério só fica fechado quando o teste correspondente passou. Presença de ficheiro não chega.

O worktree de benchmark `test/v6.4-real-project-benchmarks` tem o relatório `docs/v6/V6.4/MATURITY-GATE-REPORT.md`. O Maturity Gate permanece `NOT PASSED` (histórico). A sprint de Recovery Reliability está em `docs/v6/V6.4/RECOVERY-RELIABILITY-REPORT.md` e está `PASSED` (2026-12-13, HEAD `67b6b12`). OpenRouter não foi chamado. TaskFlow, StockFlow e DevPulse não começaram.

## O que o caminho autorizado faz agora

`startAuthorizedExecution` continua a criar a sessão MSO, a gravar o prompt da tentativa 0 e a chamar o backend. O retorno do backend deixa a sessão em `VALIDATING` e entra em `settleAuthorizedDelivery`.

- Sem comando de build, typecheck, lint ou teste, a entrega fica `BLOCKED`. `package.json` sem esses scripts já não passa.
- Com validação `TRUE_FULL_PASS`, a sessão vai a `TRUE-FULL-PASS` e o resultado é `DELIVERY_ACCEPTED`.
- Uma falha recuperável transita `VALIDATING → DELEGATING → WAITING_AGENTS`, grava um prompt novo e volta a validar. A sessão MSO é a mesma. O ficheiro do prompt anterior não é reescrito.
- `require_independent_review` sem um PASS de outro agente e de outra sessão bloqueia, quando o chamador não liga o verificador. O mesmo executor não é chamado para “reparar” essa ausência. A TUI e o REPL passam `enable_ai_verifier`. Nesse caso o Core pede um veredito a uma sessão local separada e só aceita `PASS`.
- Uma sessão deixada em `VALIDATING` pode ser retomada. Se a validação já passa, não há nova chamada ao provider.
- OpenRouter passa pelo loop de tools do Core. Cada turno usa `GlobalTokenEconomyGateway.invoke` com `bypass_cache`. Argumentos JSON incompletos não são executados. Tool desconhecida ou recusada pela Capability Authority também não. O limite por omissão é 4 iterações.
- Cursor e Antigravity continuam a ser um processo. O stdout deles é observação de harness. Tool calls internas não viram evento `agent.tool.*`. Tokens ausentes ficam `null`.
- `Ctrl+P` não foi reatribuído.

A continuação é `logical_resume`. Nenhum adaptador declara `nativeResume`.

## Agency Agents

Importado em 2026-12-12 para `orchestrator/third_party/agency-agents/`. Aviso em `THIRD_PARTY_NOTICES.md`.

| Facto | Valor |
|---|---|
| ZIP SHA-256 | `16814208194a05fddebf6dcf391d2f4dac4549a7868c0feb76ddf937c7fe032b` |
| Ficheiros copiados pelo importador | 286 |
| Perfis markdown nas 18 divisões | 283 |
| `install.sh` / `convert.sh` | não executados |

`evolve specialists`, `evolve teams` e `evolve run` leem esse catálogo e o estado da workspace. O composer usa só o índice L0. O corpo L2 é lido para o perfil escolhido. Um perfil não concede tools.

## Critérios

| ID | Estado | Evidência |
|---|---|---|
| V64-01 | fechado no M00 | ADR-006 |
| V64-02 | fechado no M00 | limitações reproduzidas em `5ba27d6` |
| V64-03 | fechado no contrato | `unknown` e `evidence` em `BackendCapabilityDescriptor`; `sessionCapabilities` |
| V64-04 | fechado | retoma de `VALIDATING` no mesmo `session_id`, teste de shell |
| V64-05 | fechado como não suportado | os três adaptadores ficam `nativeResume: unsupported` |
| V64-06 | fechado | prompt de reparo diz `logical_resume` e que o prompt anterior não muda |
| V64-07 | fechado no collector | `observeExecution` |
| V64-08 | fechado | exit, duração, stdout e stderr entram como factos com proveniência |
| V64-09 | fechado no stub | loop nativo: uma resposta, tools em série, JSON inválido, tool recusada, limite, tokens `null` |
| V64-10 | fechado | tool call de harness fica `unknown`, não `agent.tool.started` |
| V64-11 | fechado | o segundo prompt leva a falha, o comando e a hipótese |
| V64-12 | fechado num ciclo | primeira validação falha, a segunda passa, uma sessão |
| V64-13 | fechado | o `session_id` da retoma e do reparo é o da sessão original |
| V64-14 | parcial | `max_repairs` por omissão é 2 e assinatura repetida bloqueia; não houve teste que esgote o orçamento de tokens do reparo |
| V64-15 | fechado | `DELIVERY_ACCEPTED` só depois de `TRUE_FULL_PASS` |
| V64-16 | fechado | `VALIDATING` chama o validador em vez de devolver a revisão ao operador |
| V64-17 | fechado | OpenRouter e Antigravity com `package.json` sem scripts ficam `BLOCKED`; revisão independente em falta também bloqueia um validador que diria passe |
| V64-18 | fechado | intervenção grava contrato `version + 1` e mantém a versão 1 |
| V64-19 | fechado | `writeImmutablePrompt` não substitui a tentativa 0 |
| V64-20 | fechado no M00 | 283, não 268 |
| V64-21 | fechado | `LICENSE` MIT, hash do ZIP, data e contagem no aviso |
| V64-22 | fechado | L0 no índice, L2 só do perfil seleccionado |
| V64-23 | fechado | segunda importação do corpus vendido: `copied: 0` |
| V64-24 | fechado | objetivo sem pontuação suficiente não escolhe perfil |
| V64-25 | fechado | objetivo curto fica com um perfil; o resto do catálogo não entra no plano |
| V64-26 | fechado | preset `startup-mvp` activa só o grupo `always`, com tecto de 3 |
| V64-27 | parcial | perfil, modelo e provider são objectos diferentes; o plano não escolhe modelo nem harness |
| V64-28 | fechado | `profileGrantsTools()` é `false`; campos `tools` e `permissions` viram aviso |
| V64-29 | fechado | o composer não recebe o corpo; `loadSpecialistL2` lê um ficheiro |
| V64-30 | parcial | o loop nativo cria o pool com reserva 0,15 e chama o gateway; a matemática da reserva não foi repetida aqui |
| V64-31 | fechado no JSONL existente | `verification.*`, `recovery.started`, `run.completed` e `agent.tool.completed` no log da workspace |
| V64-32 | fechado nos testes locais | `v64-closed-loop`, `v64-tool-loop`, `v64-specialists`, mais `v61-universal-backend-integration` e `v0-shell-start-execution` |
| V64-33 | parcial | o reparo corre no caminho autorizado com provider HTTP local e validador injectado; não houve reparo de um repositório real |
| V64-34 | parcial | a composição corre sobre os 283 perfis; esses perfis não executaram uma tarefa |
| V64-35 | parcial | o teste compara o índice L0 seleccionado com a soma dos corpos; não houve benchmark de qualidade, tempo ou chamada paga |
| V64-36 | parcial | `tsc --noEmit` e `npm run build` passaram. A suíte `tests/unit` teve 1480 passes. Sete falhas ficaram de fora deste diff: `tiktoken` Python ausente (4), perfil do host `host-max` (1), Agent Handles já ligado no host (2). Depois do build, `--help` e o teste do dist de sqlite passaram |
| V64-37 | fechado neste ficheiro | limitações abaixo |

## Limitações que continuam

- Não há retomada da conversa nativa do Cursor, do Antigravity ou do OpenRouter.
- O harness não reporta as tools que correu por dentro.
- Sem `enable_ai_verifier`, a revisão independente exigida pelo contrato continua a procurar um PASS já registado. Com a flag, há uma chamada local; o modelo do worker e o do verificador podem ser o mesmo, e isso fica registado.
- O pacote de reparo guarda snapshots de ficheiros untracked até 64 KiB e entra com esses bytes no hash. Um teste descartável corrige `lib.mjs` a partir do snapshot. Ainda não houve um reparo em que o modelo lesse o snapshot e alterasse o ficheiro.
- OpenRouter não está configurado. Não houve chamada paga. O ciclo de tools ao vivo foi Ollama `qwen3:8b`, não OpenRouter.
- Não houve chamada paga, e2e num repositório de produto, nem benchmark de tempo.
- `Ctrl+P` continua a ser pausa.

## Testes desta fatia

`npx vitest run tests/unit/v64-closed-loop.test.ts tests/unit/v64-tool-loop.test.ts tests/unit/v64-specialists.test.ts tests/unit/v61-universal-backend-integration.test.ts tests/unit/v0-shell-start-execution.test.ts` — 25 passed.

`npx tsc --noEmit` e `npm run build` — exit 0.

## Remediação na branch de benchmark

A branch `test/v6.4-real-project-benchmarks` parte de `18ab947` num worktree próprio. A medição está em `docs/v6/V6.4/benchmarks/BASELINE.md`. A linha V64-36 acima é o resultado da branch de funcionalidade; não foi copiada como resultado deste worktree.

O pacote de reparo desta branch grava o diff rastreado e o hash git. `v64-repair-evidence` e `v64-closed-loop` passaram juntos: 10 testes. `tsc --noEmit` exit 0.

Neste checkout, com o ambiente do host, as mesmas sete falhas voltaram. Três ficaram classificadas como contaminação ambiental e os testes passaram a fixar o estado inicial. Quatro eram o `tiktoken` ausente. Com o venv documentado, a suíte `tests/unit` ficou em 1491 passed, 1 failed e 2 skipped. A falha restante é `retomada` contra o relatório preso a `53ad059`. Esse relatório não foi reescrito.

O gate de maturidade está em `docs/v6/V6.4/MATURITY-GATE-REPORT.md`. Não está aprovado. TaskFlow, StockFlow e DevPulse não começaram.

## Recovery Reliability (benchmark branch)

Relatório: `docs/v6/V6.4/RECOVERY-RELIABILITY-REPORT.md`.

- `REPAIR_NO_EFFECT` + adaptação de estratégia implementados.
- Docker create→collect→cleanup sem `--rm` prematuro.
- Baseline V22 actual versionada; histórico `53ad059` preservado em `p0-baseline-report.tree-53ad059.json`.
- Cenários reais A/B/C com Ollama `qwen3:8b`: Core `DELIVERY_ACCEPTED`.
- Suíte unitária pós-missão: 1519 passed, 0 failed, 2 skipped (bubblewrap negativos).
