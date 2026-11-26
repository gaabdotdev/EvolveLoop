# EvolveLoop V5.1 — Migration Plan (M00)

## Princípios

1. Preservar `.evolveloop/` e schemas StateDb existentes.  
2. Não reintroduzir stubs V5.  
3. Toda mudança de schema: versão, forward migration, fixture antiga, rollback/recuperação.  
4. Skills: copiar/espelhar antes de remover `.cursor/skills` como fonte.

## Fase A — Baseline (M00/M01)

| Item | Ação | Compat |
|---|---|---|
| Inventário/ADRs + path TIMEOUT | docs/v5.1/* (M00 **PASS** 2026-11-24) | n/a |
| ADR-V51-012/013 | sync vs async; decomp/checkpoint/recovery/isolamento | guia M01+; sem schema break ainda |
| Permissões delegação | validar conjunto final | comportamento mais estrito (segurança) |
| Dry-run adapters | sem CLI | mais permissivo no dry-run; real inalterado |
| CI | Node 22 + build | runners <22.5 fora de suporte |
| Módulos V5 deleted | permanecer retired | testes V5 removidos |
| Kick síncrono 600s | manter até supervisor async (M03/M07); intents estreitos operacionais | Session BLOCKED+TIMEOUT comportamento atual documentado |

## Fase B — Governança mínima (M09A) + estabilização

- Congelar approvals/consent como gate antes de novas superfícies de execução.  
- Classificar testes: unit / integration+dist / host-capability.  
- Reconciliador mínimo para Work open multi-store (intenção/commit).

## Fase C — Contratos e Skills (M03/M04)

- Formalizar Executor contract nos drivers.  
- Criar `skills/` canónico; exportadores para Cursor.  
- Manter `.cursor/skills` como mirror até gate M04.

## Fase D — Runtime nativo + Tools/MCP (M05/M06)

- Agent Runtime usando ModelProviders reais.  
- Tool Broker → deterministic providers.  
- MCP client real ou capability explicitamente unavailable.

## Fase E — Adapters / Continuity / Governance completa (M07–M09B)

- Capabilities honestas pause/cancel/recover por adapter.  
- Persistência/retomada Attempt.  
- Evidence + audit end-to-end.

## Fase F — CLI UX + release (M10/M11)

- Help/docs V5.1.  
- Fresh install sem vendors.  
- Release gates com evidência.

## Dados persistidos — política

| Artefato | Local típico | Migração |
|---|---|---|
| state.db | `.evolveloop/state.db` | migrations versionadas em state-db/schema |
| agent registry JSON | data-dir agents | additive fields only |
| process sessions | process-sessions/ | keep; status enum estável |
| harness-prompts | harness-prompts/ | keep |
| Goal/TaskGraph files | via V3DataPaths | keep paths |

**Rollback:** não apagar stores antigos; feature flags / dual-read quando schemas mudarem.

## Riscos de migração

| Risco | Mitigação |
|---|---|
| Working tree com deletes V5 não commitados | Tratar como intentional Retire; commit só sob pedido |
| Testes que assumiam dry-run blocked | Atualizados M01-E |
| Node 20 CI regressão | Revertido para 22.5+ |
