# Benchmarks V6.5

## Smoke StockFlow (dry_run) — 2026-12-18

| Campo | Valor |
|---|---|
| Projecto | `/home/gaab/Documentos/StockFlow` |
| Objectivo Brief | Reforçar testes de controlo de estoque |
| Modo | CHAT → BUILD handoff + `startAuthorizedExecution` **dry_run** |
| Workers / especialistas | 0 (dry_run para em DELEGATING) |
| Tokens | não aplicável (sem provider live nesta corrida) |
| Tempo total | **703 ms** |
| Resultado | handoff_ok=true, build_ok=true, outcome=running |
| Critérios de aceitação de produto | **não avaliados** (dry_run sem implementação) |

**Isto não é um benchmark de qualidade de entrega.** Prova apenas o caminho V6.5→V6.4 no workspace StockFlow.

## StockFlow live (cursor cli_harness) — 2026-12-18

| Campo | Valor |
|---|---|
| Projecto | `/home/gaab/Documentos/StockFlow` (sem `.git`) |
| Session | `mso-84f38381-6b82-4ab7-b6ab-7237669e7f9f` |
| Work | `work-ea74c61d` / process `cursor-db2d3f51-098a-45dc-89c2-7a78530b07a4` |
| Goal contract | `gc-from-bb-fa25218c-1704-4ff3-9c82-42bc40866d74-v3` |
| Objectivo | Adicionar `test_new_product_initial_balance_is_zero` em `tests/test_services.py` |
| Backend | `cursor` · `cli_harness` |
| Verificação | `listVerificationCommands` → `.venv/bin/python -m pytest` |
| Diff gate | **skipped** (`skip_diff_gate=true` — workspace sem git) |
| Resultado Core | **`TRUE-FULL-PASS` / `DELIVERY_ACCEPTED`** |
| Evidência | `.evolveloop/execution-events.jsonl` seq 6–7 (`verification.completed`, `run.completed`) |
| Artefacto | teste presente e verde (`pytest …::test_new_product_initial_balance_is_zero`) |

### Honestidade do caminho

1. O agent `cursor-agent` implementou o teste; o processo pai `evolve` morreu e a Session ficou em `WAITING_AGENTS` com process record `running` e PID morto.
2. Reconciliação: `ProcessSessionStore.reconcile` → `exited` (`reconcile:pid_gone`); transição legal até `VALIDATING`; `settleAuthorizedDelivery`.
3. Primeira tentativa de settle falhou com `SYMLINK_OR_PATH_ESCAPE` (shim `.venv/bin/python` → `/usr/bin/python3`). Corrigido no `ExecutionRunner` (allowlist estreita `.venv/bin/*`).
4. Segunda settle: pytest OK → **DELIVERY_ACCEPTED** (`2026-12-18T15:13:15Z`).
5. Script one-shot: `orchestrator/scripts/reconcile-stockflow-live.ts` (não é o caminho happy-path do shell; documenta o gap de orphan parent).

**Não é TRUE-FULL-PASS end-to-end sem intervenção:** houve orphan + fix de shim + settle manual. O Core, porém, validou deterministicamente e aceitou.

## TaskFlow / DevPulse live

**NÃO EXECUTADOS** com `--live` / OpenRouter / verificação completa.

## Gaps remanescentes para benchmark campanha

- Happy-path: pai `evolve` deve sobreviver ao harness ou auto-reconciliar PID gone → `VALIDATING` → settle.
- StockFlow sem git: diff gate não aplicável; projectos com git devem correr gate completo.
- TaskFlow + DevPulse live ainda por correr.
