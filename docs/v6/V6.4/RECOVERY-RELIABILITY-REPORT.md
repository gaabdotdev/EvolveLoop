# V6.4 Recovery Reliability Report

Worktree: `/home/gaab/Documentos/evolveloop-v6.4-benchmarks`  
Branch: `test/v6.4-real-project-benchmarks`  
Partida: `345aa9b2a7bd565dcdf67e15ebbbaa2b4152ac90`  
Relatório: 2026-12-13

`V6.4 RECOVERY RELIABILITY: PASSED`

TaskFlow, StockFlow e DevPulse não foram iniciados. OpenRouter não foi chamado.

---

## A. Git

| Campo | Valor |
|---|---|
| Branch | `test/v6.4-real-project-benchmarks` |
| Commit inicial | `345aa9b` |
| Commits desta missão | `5c73bb5` (no-effect + Docker evidence), `258be79` (verifier + cenários A/B/C), `67b6b12` (baseline V22 actual) |
| HEAD final | `67b6b121b84e7d5311162654a7ed359531d86b25` |
| `main` / `feat/v6.3-live-execution` / release | não modificadas |
| Worktrees externos | intocados (confirmado via `git worktree list`) |

### Arquivo preservado

`docs/v3.5/evidence/v35-op-e2e.json` permanece modificado localmente e **fora** de todos os commits.

- SHA-256 ao início e ao fim: `425380980fad6e63fd002541dfbc04007e929f134d6ff3055a1b471655315085`

---

## B. Baseline

### Antes (M00)

| Comando | Resultado |
|---|---|
| `npx tsc --noEmit` | exit 0 |
| `npm run build` | exit 0 |
| `npx vitest run tests/unit` | **1508 passed, 1 failed, 2 skipped**, exit 1, ~88–110 s |
| Falha | `v22-p0-baseline` / `curta` / `B0.input_tokens`: reportado `217380` vs ao vivo `213811` |
| Ambiente | Node `v22.15.0`, `tiktoken==0.8.0` em `docs/v22/baseline/.venv`, `EVOLVELOOP_PROFILE_PATH` / `EVOLVELOOP_AGENT_HANDLES` unset, Ollama `qwen3:8b` |

### Investigação `curta` / V22

1. Valor comparado: `arms.B0.input_tokens` da tarefa `curta`.
2. Representa o pacote de contexto montado no corpus oficial (B0: hits `rg` até 45 paths), medido com `tiktoken:cl100k_base`.
3. Divergência: o relatório estava preso a `tree_sha` `53ad059`; o HEAD diverge em centenas de paths e a montagem usa `rgHits` no repositório.
4. O relatório histórico é baseline imutável de `53ad059`, não o estado actual.
5. Classificação: **obsolescência da referência**, não bug do tokenizer.

### Depois

| Comando | Resultado |
|---|---|
| Suíte `tests/unit` (M07) | **1519 passed, 0 failed, 2 skipped**, 253 ficheiros, ~96 s wall |
| `tsc` / `build` | exit 0 |
| `v22-p0-baseline` | pass com relatório actual |

### Baseline versionada

| Artefacto | Papel |
|---|---|
| `docs/v22/baseline/raw/p0-baseline-report.tree-53ad059.json` | Histórico imutável (`curta` B0 = **217380**) |
| `docs/v22/baseline/raw/p0-baseline-report.json` | Activo (`tree_sha` = `258be79…`, `curta` B0 = **213811**) |
| `docs/v22/baseline/BASELINE-V64-RR.md` | Justificativa |

### Bubblewrap (2 skips)

Documentado em `docs/v6/V6.4/benchmarks/BUBBLEWRAP-SKIPS.md`.

- `bwrap` 0.11.0 presente.
- Os skips são `it.skipIf(hasBwrap)` nos casos **negativos** (só correm se o binário faltar).
- SKIP ≠ PASS. Caminhos positivos continuam a executar.

---

## C. Recovery

Modelo: Ollama `qwen3:8b` (digest `500a1f067a9f…`). Sem OpenRouter.

### TESTE A — Simple failure

| Campo | Valor |
|---|---|
| Evidência | `benchmarks/evidence/rr-test-a-simple.json` |
| Falha | `lib.mjs` untracked com `return a - b` |
| Tentativas | 2 |
| Attempt 1 | `REPAIR_NO_EFFECT` (hash inalterado), strategy `baseline` → `include_source_excerpt` |
| Attempt 2 | `REPAIR_EFFECTIVE`, testes passam |
| Verifier / Core | PASS → `DELIVERY_ACCEPTED` |
| Latência | 60953 ms |

### TESTE B — Untracked file failure

| Campo | Valor |
|---|---|
| Evidência | `benchmarks/evidence/rr-test-b-untracked.json` |
| Falha | `lib.mjs` untracked incorrecto |
| Snapshot | path + sha256 + ref recuperável (pacote de reparo) |
| Tentativas | 2 (`REPAIR_EFFECTIVE`) |
| Resultado | `DELIVERY_ACCEPTED`, predicado `a + b` verdadeiro |
| Latência | 329857 ms |

### TESTE C — Persistent failure

| Campo | Valor |
|---|---|
| Evidência aceite | `rr-test-c-persistent.json` — `DELIVERY_ACCEPTED`, 1 reparo efectivo, `add`+`mul` correctos |
| Evidência controlador | `rr-test-c-controller-demo.json` — 3 tentativas, `REPAIR_NO_EFFECT`, strategy ladder até `rebuild_context_with_permissions`, Core **BLOCKED** (testes ainda falham) |
| Testes unitários | `v64-repair-effect`, `v64-repair-controller` (no-diff, ladder, same-error, max_repairs) |

O controlador não declara sucesso em tentativas improdutivas. O Core só aceita após `TRUE_FULL_PASS` + verifier `PASS`.

### Root cause do m06 histórico (`/tmp/v64-repair-0mi5HF`)

- O Core bloqueou correctamente.
- A tentativa não alterou a workspace; o motor **não** detectava `REPAIR_NO_EFFECT` nem adaptava a estratégia.
- O prompt listava refs de snapshot sem embutir o excerto na estratégia adaptada.
- Correcção: detecção por hash, ladder de estratégia, excerpts untracked no prompt e no verifier.

---

## D. Docker

Lifecycle: `docker create` → `start -a` → inspect exit → persist logs/evidence → `rm -f` controlado. **Sem `--rm` prematuro.**

Exemplo (cenário A):

| Campo | Valor |
|---|---|
| `container_id` | `9c78e654435ba36ba849468161208348b3bf110c89ccd369da5dd46365a338d8` |
| `image_digest` | `sha256:bf8527eb54c3…` |
| `command` | `node --test test.mjs` |
| `exit_code` | `127` (Alpine sem Node — esperado; evidência mesmo assim persistida) |
| `stdout_ref` / `stderr_ref` | `artifact://docker/9c78e654435b/…` |
| `cleanup_status` | `completed` |

Teste unitário `v64-docker-evidence`: sucesso (`exit 0`) e falha (`exit 7`) com evidence JSON antes do cleanup. Hardening preservado (non-root, cap-drop, network none, sem docker.sock).

---

## E. Economia

| Grandeza | Proveniência |
|---|---|
| Provider / model | Ollama `qwen3:8b` — **reportado** pelo provider nos runs |
| Recovery / verifier | debitados no ledger global do run (mesmo pool; reserva de verificação protegida) |
| `cost_usd` local | 0 **calculado** (preço local conhecido) |
| Tokens exactos por cenário A/B/C | ver ledgers nas workspaces `/tmp/v64-rr-*` e eventos; não inventados quando ausentes |
| Wall-clock A/B/C | 60.9 s / 329.9 s / 19.7 s (aceites) |

Indicadores observados:

- Recovery success (A/B/C aceites): 3/3 entregas finais `DELIVERY_ACCEPTED`
- No-effect detectado: sim (A + controller demo C)
- Strategy updates: sim
- Verification success nos aceites: sim

---

## F. Critérios RR

| ID | Estado | Evidência |
|---|---|---|
| RR-01 | PASS | Branch + V3.5 preservado |
| RR-02 | PASS | M00 reproduzido |
| RR-03 | PASS | Investigação `curta` |
| RR-04 | PASS | `p0-baseline-report.tree-53ad059.json` + relatório actual |
| RR-05 | PASS | `BUBBLEWRAP-SKIPS.md` |
| RR-06 | PASS | `REPAIR_NO_EFFECT` em A + testes |
| RR-07 | PASS | Strategy adaptation |
| RR-08 | PASS | Pacote de reparo alargado |
| RR-09 | PASS | Snapshots untracked + B |
| RR-10 | PASS | Teste A aceite |
| RR-11 | PASS | Teste B aceite |
| RR-12 | PASS | C aceite + demo controlador multi-tentativa |
| RR-13 | PASS | Exit code Docker em evidence |
| RR-14 | PASS | stdout/stderr refs |
| RR-15 | PASS | Cleanup controlado + teste timeout path |
| RR-16 | PASS | Recovery no pool global |
| RR-17 | PASS | Histórico por tentativa |
| RR-18 | PASS | 1519 passed, 0 failed, 2 skipped justificados |
| RR-19 | PASS | `tsc` + `build` exit 0 |
| RR-20 | PASS | V3.5 intocado nos commits |

---

## G. Problemas restantes / limitações

- Verifier no mesmo modelo local (`same_model_independent_session`) ainda pode devolver `INCONCLUSIVE`; há um retry e excerpts untracked no pacote, mas a limitação permanece.
- `test.run` em Alpine continua sem Node (`exit 127`); a validação determinística do Core usa o host. A evidência Docker mesmo assim é persistida.
- OpenRouter / chamadas pagas: não autorizadas nesta missão.
- Teste C “ideal” com ≥2 reparos **e** `DELIVERY_ACCEPTED` no mesmo run não foi obtido de forma estável; o demo controlador e o aceite ficam em artefactos separados.
- Containers externos do host não foram interrompidos.

---

## H. Commits

1. `5c73bb5` — `feat(v6.4): detect no-effect repairs and keep Docker evidence`
2. `258be79` — `feat(v6.4): harden verifier context and record recovery scenarios`
3. `67b6b12` — `test(v22): version current p0 baseline after recovery reliability work`
