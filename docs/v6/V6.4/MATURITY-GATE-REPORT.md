# V6.4 Maturity Gate

Worktree: `/home/gaab/Documentos/evolveloop-v6.4-benchmarks`  
Branch: `test/v6.4-real-project-benchmarks`  
Partida: `289fce6e018860e4e1f9eb067b063b552e0c49f9`  
Commits deste gate: `e324e12`, `fb97240`  
Relatório: 2026-12-12

`V6.4 MATURITY GATE: NOT PASSED`

TaskFlow, StockFlow e DevPulse não foram iniciados.

O checkout de partida estava limpo à excepção de `orchestrator/node_modules` (symlink, fora do git). Durante a suíte apareceu uma alteração local em `docs/v3.5/evidence/v35-op-e2e.json`. Foi preservada e não entra neste trabalho.

## Estado inicial

A medição anterior ao código deste gate está em `docs/v6/V6.4/benchmarks/M00-maturity-2026-12-12.md`.

- `tsc --noEmit`: exit 0.
- Testes dirigidos: 94 passed, exit 0, 33,11 s.
- `tests/unit`: 1493 passed, 1 failed, 2 skipped, exit 1, 48,20 s. A falha é `curta` (relatório 22027, ao vivo 21723) contra o relatório de `53ad059`. O relatório não foi reescrito.
- Os dois skips de bubblewrap existem porque `bwrap` 0.11.0 está instalado. São os casos que só correm quando o binário falta.

## Problemas e causas

- O provider Ollama não enviava `think: false`. Com `qwen3:8b`, `/api/generate` pode devolver `response` vazio.
- `startAuthorizedExecution` usava `native_tools ?? []`. A TUI e o REPL não passavam tools.
- O loop tratava o candidato como cloud, com preço 0, `local_first: false` e `bypass_cache: true`.
- `composeTeam` aceitava `max_members` acima de 3.
- O pacote de reparo guardava nomes untracked e não o conteúdo. O hash não os incluía.
- `appendLoopEvent` abria outro `ExecutionEventLog`. Duas instâncias podiam repetir o sequence.
- `run_start` só gravava a execução em memória e não chamava um executor. Um processo morto não ficava `interrupted`.
- OpenRouter continua sem credencial e sem tecto financeiro. Não foi chamado.

## Mudanças

- `OllamaModelProvider.invoke` envia `think: false` e continua a ler `prompt_eval_count` e `eval_count`.
- `workspaceNativeTools()` implementa `fs.read`, `fs.list`, `fs.search`, `fs.write`, `fs.patch`, `git.status`, `git.diff`, `shell.exec` e `test.run`. `shell.exec` e `test.run` usam `DockerSandboxBackend` com argv. `bash`/`sh`/`docker` são recusados antes do sandbox. Segredos (`.env`, `secrets.env`, `id_rsa`, `.pem`) não são lidos. O shell autorizado usa estas tools quando o chamador não passa uma lista.
- `price_known: false` num candidato cloud faz o gateway gravar `cost_usd: null` e `cost_class: "unknown"`. Um preço 0 conhecido continua a ser 0. Se há `max_cost_usd` e o preço é desconhecido, a chamada bloqueia.
- O pool do shell autorizado usa reserva de verificação 0,15 e reserva de recovery 0,10. A de recovery só existe quando o pool a pede. O default antigo, sem essa fatia, mantém-se.
- `ALWAYS_ON_CAP` é 3. `max_members: 9` continua a devolver três.
- Quando o objectivo selecciona perfis, o prompt da tentativa 0 recebe o L2 desses perfis e `scheduleSpecialistTeam` cria tarefas no scheduler paralelo. Um perfil não concede tools.
- `enable_ai_verifier` na TUI e no REPL pede um veredito numa sessão `verifier-…`. Sem a flag, o comportamento anterior permanece. O Core só aceita `PASS`.
- Untracked até 64 KiB ganha snapshot, sha256 e entra no hash com HEAD, diff, porcelain e caminho da workspace. O corpo não vai para o prompt.
- `ExecutionEventLog.append` toma um lock e relê o último sequence. `appendLoopEvent` usa o log partilhado do caminho. O daemon publica pelo mesmo `onAppend`.
- `run_start` persiste `runtime-runs.json`, recusa `run_id` duplicado e, se houver `executor`, chama-o. No arranque, um run que ainda estava `running` passa a `interrupted` com `runtime.recovered`. Não há retomada do processo.

## Provas ao vivo

`docs/v6/V6.4/benchmarks/evidence/m01-ollama.json`

- Provider `ollama`, modelo `qwen3:8b`, status `ok`, texto `pong`.
- Tokens reportados: 23 de entrada, 2 de saída. `cost_usd` null. `cost_provenance` `reported`.
- Latência 2621 ms. Sem mock.

`docs/v6/V6.4/benchmarks/evidence/m02-ollama-tools.json`

- O modelo pediu `fs.read` em `note.txt`. A tool devolveu o marcador. A frase final do modelo inventou outro texto.

`docs/v6/V6.4/benchmarks/evidence/m02-ollama-write.json`

- Turno 1: `fs.read`. Turno 2: `fs.write` em `out.txt`. `wrote_marker: true`.
- Isto é Ollama local mais `workspaceNativeTools`. Não é OpenRouter.

`docs/v6/V6.4/benchmarks/evidence/m09-pipeline.json`

- Workspace descartável `/tmp/v64-gate-ZTIzqk`. Contrato `gc-cf5607a61a`. Backend `ollama`, modelo `qwen3:8b`.
- Três especialistas correram tools: `engineering-backend-architect` (`fs.read`, `fs.patch`), `engineering-frontend-developer` (`fs.read`, `fs.write`, `test.run`), `engineering-uswds-developer` (`fs.read`, `fs.write`, `test.run`).
- `lib.mjs` passou de `return a - b` para `return a + b`. `npm test` no host fez a validação determinística `TRUE_FULL_PASS`.
- Verifier `qwen3:8b`, sessão `verifier-mso-bd97a92b-b0fc-4848-a74f-6ec129266148`, veredito `PASS`, limitação `same_model_independent_session`. O Core aceitou. `repair_attempts` 0. Latência 24396 ms.
- Ledger com papéis `worker` e `verifier`. `cost_usd` 0 e `cost_class` `calculated`: o preço local conhecido é zero. Não é custo desconhecido.

`docs/v6/V6.4/benchmarks/evidence/m03-verifier-fail.json`

- Chamada real. Veredito `FAIL`. `acceptance_checks[0].met` false. Mesma limitação de modelo. 4861 ms. Esta chamada não passou pelo Core.

`docs/v6/V6.4/benchmarks/evidence/m06-repair-cycle.json`

- Workspace `/tmp/v64-repair-0mi5HF`. O teste falhou (`expected` 5, `actual` -1 no ciclo anterior com stdout no prompt). Houve `recovery.started` e uma nova invocação.
- O ficheiro untracked continuou `return a - b`. `repair_attempts` 1. Entrega `BLOCKED`. O modelo não corrigiu o ficheiro novo.
- `test.run` entra em `DockerSandboxBackend` com `--rm`. Não ficou container para inspeccionar. O exit do container não foi gravado na evidência.

## Testes deste diff

Antes da suíte completa posterior:

- `tsc --noEmit` e `npm run build`: exit 0.
- `v64-maturity-integration`, `v64-repair-evidence`, `v64-tool-loop`, `v64-closed-loop`, `v64-specialists`, `v63-daemon-command-center`, `v1-orch-01-daemon-uds`, `v62-zero-waste-gateway`, `v0-shell-start-execution`: 41 passed.

O teste de produto descartável em `v64-repair-evidence` cria `lib.mjs` untracked com `a - b`, o `node --test` falha, o snapshot contém esse corpo, o teste escreve `a + b` e o segundo `node --test` passa. Quem aplica a correcção é o teste, não um modelo.

Suíte `tests/unit` desta árvore, log `/tmp/v64-m00-unit-final.log`, duração 49,55 s, exit do vitest 1:

- Ficheiros: 1 failed, 249 passed (250).
- Testes: 1 failed, 1508 passed, 2 skipped (1511).
- A falha é `v22-p0-baseline`, tarefa `curta`, `B0.input_tokens`: o relatório guardado tem 217380 e a medição ao vivo tem 213811. O relatório preso a `53ad059` não foi reescrito.
- Os dois skips continuam a ser os casos negativos de bubblewrap, porque `bwrap` está instalado.

## Critérios

| ID | Estado | Evidência |
|---|---|---|
| MG-01 | PASS | `M00-maturity-2026-12-12.md`, logs `/tmp/v64-m00-*.log`, HEAD `289fce6` |
| MG-02 | PASS | `v64-maturity-integration` isola dois roots e o env da campanha. Não houve dois processos vitest ao mesmo tempo em dois worktrees |
| MG-03 | PASS | `evidence/m01-ollama.json` |
| MG-04 | BLOCKED | OpenRouter sem credencial e sem tecto. Nenhuma chamada paga |
| MG-05 | PASS | `startAuthorizedExecution` com backend `ollama` executou `fs.read`, `fs.patch`, `fs.write` e `test.run`. Evidência `m09-pipeline.json`. A TUI Ink não foi conduzida |
| MG-06 | PASS | Veredito ao vivo `PASS` e aceitação do Core em `m09-pipeline.json`. Veredito ao vivo `FAIL` em `m03-verifier-fail.json`, sem passar pelo Core. Limitação `same_model_independent_session` |
| MG-07 | PASS | `engineering-backend-architect` e `engineering-frontend-developer` executaram tools no mesmo run. O terceiro, `engineering-uswds-developer`, também correu |
| MG-08 | PASS | `max_members: 9` fica em 3; o grupo on-demand não entra. Teste em `v64-maturity-integration` |
| MG-09 | PASS | `scheduleSpecialistTeam` arranca os três always-on e não arranca o quarto. No pipeline ao vivo os perfis escolhidos também executaram tools |
| MG-10 | PASS | Hash com HEAD, diff, porcelain, caminho e snapshots. Teste `v64-repair-evidence` |
| MG-11 | PASS | O corpo untracked está no snapshot e fora do prompt |
| MG-12 | FAIL | O ciclo em `m06-repair-cycle.json` guardou o snapshot de `lib.mjs` e o stdout da asserção. O modelo não trocou `a - b` por `a + b`. O Core bloqueou |
| MG-13 | PASS | `m09-pipeline.json` debita `worker` e `verifier` no mesmo ledger. O run de reparo debitou `recovery` em `global-token-ledger.json` da workspace |
| MG-14 | PASS | Worker de 900 tokens num pool de 1000 com reserva 0,15 é recusado. O verifier passa. Teste do pool |
| MG-15 | PASS | Duas instâncias do mesmo JSONL produzem sequences 1, 2 e 3 |
| MG-16 | PASS | `appendLoopEvent` chega ao `onAppend` do log que o daemon usa. O teste não abriu um segundo cliente subscrito |
| MG-17 | PASS | `run_start` com `executor` grava `run.completed` |
| MG-18 | PASS | `v63-daemon-command-center` continua a deixar o run activo depois do detach |
| MG-19 | PASS | Um run `running` no ficheiro, após novo `start`, fica `interrupted` e emite `runtime.recovered`. O processo não é retomado |
| MG-20 | PASS | No run real, tokens reportados pelo Ollama e `cost_class` `calculated` com preço local conhecido 0. Custo desconhecido continua `null` / `unknown` no teste do gateway. Não foi apresentado como zero |
| MG-21 | IN_PROGRESS | O pipeline de `m09-pipeline.json` cobre intake, especialistas, tools, validação, verifier e aceitação. `test.run` usa Docker com `--rm`. O exit do container não foi guardado |
| MG-22 | FAIL | Houve falha, `recovery.started` e nova invocação. O ficheiro novo não foi corrigido e o Core não aceitou. Ver `m06-repair-cycle.json` |
| MG-23 | PASS | O run ao vivo registou `verification.started` e `TRUE_FULL_PASS` antes do verifier |
| MG-24 | PASS | `run.completed` com `DELIVERY_ACCEPTED` depois do verifier `PASS` em `m09-pipeline.json` |
| MG-25 | FAIL | `tsc` via `npm run build` exit 0. Suíte `/tmp/v64-m00-unit-final.log`: 1508 passed, 1 failed (`curta` 217380 vs 213811), 2 skipped, exit 1, 49,55 s. O relatório V22 não foi reescrito |

## Limitações

- MG-04 permanece bloqueado até haver autorização e tecto para uma chamada paga. Não foi procurada nem inventada uma chave.
- Cursor e Antigravity continuam opacos. Este gate não os conta como zero.
- O sandbox Docker por omissão não foi aliviado. `test.run` dentro de `alpine` não tem Node. O ciclo ao vivo não precisou de container: `fs.read` e `fs.write` são no workspace, com a jail de caminho.
- A suíte unitária não faz chamadas pagas. As completions ao vivo foram scripts fora do `npm test`.
- O gate não está aprovado. TaskFlow, StockFlow e DevPulse não começaram.
- Dois probes antigos (`v2-int-02`, `v3-mem-04`) ainda vêem `generate` vazio quando não passam pelo provider com `think: false`. Esses testes ficaram verdes pelo caminho de fallback.
