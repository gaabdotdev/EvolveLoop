# Baseline da campanha V6.4

Medida em 2026-12-12, antes de TaskFlow, StockFlow e DevPulse. Números abaixo saíram de comandos locais. Onde não houve medição, o campo fica `indisponível`.

Wiki: scout `EvolveLoop V6.4 benchmark` devolveu `no_hits`, confiança baixa, BM25 degradado. Não há pack EvolveLoop. O código deste checkout prevalece.

## Código

| Campo | Valor |
|---|---|
| Commit de partida | `18ab94766bb79f5b2cf49e1c515ca4f5ceb13315` |
| Mensagem | `feat(v6.4): accept delivery only after validation and vendor specialists` |
| Branch | `test/v6.4-real-project-benchmarks` |
| Worktree | `/home/gaab/Documentos/evolveloop-v6.4-benchmarks` |
| Árvore de release | `feat/v6.4-autonomous-specialist-orchestration` no mesmo SHA, não modificada |
| Árvore suja | `/home/gaab/Documentos/EvolveLoop` continua em `feat/v6.3-live-execution` (`5ba27d6`) |
| `main` | não modificada |
| Node | `v22.15.0` (`engines`: `>=22.5.0`) |
| Python | `3.13.5` |
| Lockfile | `orchestrator/package-lock.json` igual ao da árvore de trabalho |
| `node_modules` | symlink local para o checkout principal; não entra no git |
| Build | `npm run build` (`tsc`) exit 0 neste worktree |

`npx vitest run` dos cinco ficheiros V6.4, ainda com o ambiente do host e sem o venv do tokenizer:

- `v64-closed-loop`, `v64-tool-loop`, `v64-specialists`, `v61-universal-backend-integration`, `v0-shell-start-execution` passaram nesse lote.
- O lote completo desses onze ficheiros: 70 passed, 7 failed. As sete falhas estão classificadas abaixo.

Suíte `tests/unit` neste worktree, com o venv `tiktoken==0.8.0` já instalado e com os testes de perfil e handles isolados, herdando ainda o ambiente do host:

- 246 ficheiros passaram, 1 falhou (247).
- 1491 testes passaram, 1 falhou, 2 skipped (1494).
- Duração do processo: 51,49 s. O tempo somado dos testes no relatório do Vitest é 202,17 s e não é o wall-clock.
- A única falha é `v22-p0-baseline`, tarefa `retomada`, descrita abaixo.
- Os dois skipped estão em `v1-sec-01-bwrap-wrapper` e `m20-sandbox-bwrap-active`. O motivo de cada skip está agora em `docs/v6/V6.4/benchmarks/BUBBLEWRAP-SKIPS.md`.

Actualização 2026-12-13 (Recovery Reliability): a falha `curta`/`B0.input_tokens` (217380 vs 213811) foi classificada como obsolescência do relatório preso a `53ad059`. O histórico ficou em `docs/v22/baseline/raw/p0-baseline-report.tree-53ad059.json`. O relatório activo foi regenerado; ver `docs/v22/baseline/BASELINE-V64-RR.md` e `docs/v6/V6.4/RECOVERY-RELIABILITY-REPORT.md`.
- O número 1.480 da branch de funcionalidade não é este resultado.

Nesse mesmo run, o teste de Laya consultou o Ollama local. `GET /api/tags` respondeu; `generate` voltou `chars=0` e o teste ficou `UNAVAILABLE`. Não foi uma completion paga.

## As sete falhas

Reproduzidas neste checkout, com `EVOLVELOOP_PROFILE_PATH` e `EVOLVELOOP_AGENT_HANDLES` herdados do host. Não são as duas falhas de `dist` que já tinham passado depois do build na branch de funcionalidade.

### tiktoken — problema de dependência, mais um cadeado antigo

O módulo de medição é `requireTiktokenCounts` em `orchestrator/src/context/tokenizer.ts`. Sem `tiktoken`, lança `tiktoken measurement refused proxy fallback` e não usa o proxy `PROXY:whitespace_split`. Esse proxy existe só no caminho opcional `resolveTokenizer` / `countTokens`.

A instalação está documentada: `docs/v22/baseline/requirements.txt` pede `tiktoken==0.8.0`, e `scripts/ensure-baseline-tokenizer.sh` cria `docs/v22/baseline/.venv`. O `pretest` de `npm test` corre esse script. Um `vitest` directo não corre. O worktree novo não tinha o venv, e o `python3` do sistema não importa `tiktoken`.

Depois do script, o venv importa `cl100k_base`. Três testes passaram: recusa do proxy, compactação e handoff. O quarto, `runs B0 (V2) vs V2.2 with N>=3`, mediu e falhou noutro ponto: `retomada` V2.2 `input_tokens` ao vivo `22040`, relatório commitado `22097`.

O relatório está preso a `tree_sha` `53ad05911118408d48f334bf991fb299e7c2d5b2`. Os 21 caminhos gravados de `retomada` não diferem entre esse commit e `HEAD`. O `HEAD` difere desse commit em 573 caminhos. O teste também exige que `git diff` desse SHA até `HEAD` contenha só os três JSON de relatório. Essa condição não se verifica aqui. A montagem V2.2 faz busca no repositório (`rgHits`), por isso a contagem não é só o hash desses 21 ficheiros. As tarefas anteriores do mesmo run bateram com o relatório, logo não é um desvio global do tokenizer.

O relatório commitado não foi reescrito. A baseline V22 original fica como está.

Classificação: dependência em falta para as quatro recusas de importação; limitação conhecida no cadeado do relatório `retomada` / `tree_sha`, visível só com o tokenizer instalado.

### host-max — contaminação ambiental

`resolveProfilePath()` devolve `EVOLVELOOP_PROFILE_PATH` antes de `$AGENTS_ROOT/profiles/default.yaml`. No host esse caminho é `~/.config/evolveloop/profile.yaml`, `id: host-max`. O teste `loads profiles/default.yaml when AGENTS_ROOT set` só apagava o override no `afterEach`.

Com `EVOLVELOOP_PROFILE_PATH` e `EVOLVELOOP_AGENT_HANDLES` retirados do ambiente, `knowledge-backend`, `v41-p1-handles-approvals` e `remed-m6-full-integration` passaram: 42 testes. O perfil do host não foi alterado. A política de sandbox não foi afrouxada.

Classificação: contaminação ambiental. O teste é que não fixava o estado inicial. O perfil `host-max` é configuração do host, não um bug do produto.

### Agent Handles — contaminação ambiental

`EVOLVELOOP_AGENT_HANDLES=true` no ambiente do processo. A precedência em `resolveAgentHandlesPreference` é ambiente, depois a config da workspace, depois o perfil, depois `false`. O perfil do host também tem `preferences.agent_handles.enabled: true`.

O teste da lista vazia não limpava o ambiente e não apontava um perfil. O teste “Handles OFF” escrevia `enabled: false` na workspace, mas o ambiente continuava a ganhar. Não houve evidência, nestes testes, de um handle ligado dentro do registry temporário: a asserção que falhou foi `handles_enabled`. Com o ambiente limpo, os mesmos testes passaram antes da correcção, o que afasta vazamento de registry entre eles.

Os testes passam a guardar e repor o ambiente. A lista vazia usa `profiles/default.yaml`, onde handles estão desligados. O caso OFF da workspace apaga a variável e exige `source: workspace`. Um teste novo fixa que `EVOLVELOOP_AGENT_HANDLES=true` continua a vencer uma workspace desligada. Handles não foram desligados no host.

Classificação: contaminação ambiental. Não é bug de isolamento do registry nestes casos.

## Inferência

Não houve completion. A chave não foi impressa. `GET /v1/models` no proxy local não é uma chamada de chat.

| Papel | O que está configurado | O que foi verificado |
|---|---|---|
| Notas do perfil do host | modelo local `qwen3:8b` | Ollama `0.30.9` em `127.0.0.1:11434`; `GET /api/tags` devolve `qwen3:8b` |
| Endpoint compatível | `EVOLVELOOP_FREELLMAPI_URL=http://127.0.0.1:3001/v1`, modelo `auto` | Sem chave: HTTP 401. Com a chave local: HTTP 200, 329 ids. O id `auto` não foi resolvido para um modelo concreto |
| OpenRouter | URL e modelo comentados em `agents.env`; chave ausente de `secrets.env` e do ambiente | Não chamado. Disponibilidade: não configurado |
| Cursor | binário `3.24.18` | Não foi lançada sessão. O código declara harness, sem contabilidade de tokens, `nativeResume` não suportado |
| Antigravity | `agy` `1.5.30` | Não foi lançada sessão. O código declara harness e `nativeResume` não suportado |
| Workers e verifiers | sem modelo escolhido para esta campanha | `indisponível` até uma execução real |
| `AGENTS_ROOT` do host | worktree `seagrass`, não este benchmark | Uma execução futura tem de apontar o motor deste worktree sem gravar isso em `agents.env` |

## Infraestrutura

| Campo | Valor |
|---|---|
| OS | Linux `6.12.88+deb13-amd64` x86_64 |
| CPU | AMD Ryzen 5 5500, 12 CPUs lógicos, 2 threads por núcleo |
| RAM | `MemTotal` 32756112 kB; `MemAvailable` 20828292 kB no momento da leitura; swap 12093436 kB |
| Docker | cliente e servidor `26.1.5`, 12 CPUs, 33542258688 bytes, overlay2 |
| Containers a correr | `sejafodacom-postgres-1`, `sejafodacom-redis-1`, `sef-engine-postgres`, `sef-engine-redis`, `freellmapi`. Nenhum é workspace EvolveLoop |
| Limite de sandbox Docker no código | 1 CPU, `512m`, 128 PIDs, rede `none`, user `65534:65534`, raiz read-only, tmpfs `/tmp` 64m. Sem fallback silencioso para o host |
| Timeout do execution runner | 60000 ms quando o pedido não traz outro valor |

## Orçamento

Não há tecto financeiro no perfil do host. Não foi inventado um dólar disponível.

| Campo | Valor | Origem |
|---|---|---|
| Pool do loop nativo de tools | 200000 tokens | `tool-loop.ts`, só quando esse caminho constrói o pool |
| Reserva de verificação | 0,15 do `max_tokens` do pool | `DEFAULT_VERIFICATION_RESERVE_RATIO` |
| Reserva nesse pool de 200000 | 30000 tokens | `ceil(200000 * 0.15)` |
| Reparos | `max_repairs` por omissão 2 | `settle.ts` |
| Orçamento de tokens do reparo esgotado | não provado | V64-14 continua parcial |
| Tecto de custo | `indisponível` | o perfil não declara `max_cost_usd` |
| Tempo de campanha configurado | `indisponível` | as metas de 8, 15 e 12 minutos são referência do pedido, não um limite do motor |
| Referência histórica de ~18 minutos | não remedida | não entra como baseline comparável |

O candidato sintético do loop grava `cost_per_1k_*` a 0. Isso não é um preço medido nem um orçamento.

## Pacote de reparo

Na medição inicial, `buildRepairContext` entregava `affected: []` e só incluía diff se o chamador passasse `diff_excerpt`. Não havia hash nem referência ao diff integral.

O commit seguinte nesta branch passa a gravar o `git diff HEAD` rastreado em `.evolveloop/repair-diffs/`, com excerto no prompt, caminhos `ficheiro:linha`, nomes de untracked sem o corpo, e um SHA-256 de `HEAD` + diff armazenado + `git status --porcelain`. Fora de um repositório git o hash fica `unavailable`, não zero. O teste `v64-repair-evidence` cobre isso. O corpo do repositório não vai no prompt. O relatório V22 e o perfil do host não foram alterados.
