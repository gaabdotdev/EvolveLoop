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

## TaskFlow / DevPulse / StockFlow live

**NÃO EXECUTADOS** com `--live` / OpenRouter / verificação completa.

Qualquer PASS futuro deve incluir Brief congelado, evidências VERIFIED/ACCEPTED, tokens reported vs estimated, e comparação com baseline V6.4 quando existir.
