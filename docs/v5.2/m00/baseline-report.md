# Baseline Técnica, Build, Testes, CI e Proveniência — Meta M00 (V5.2)

**Data da auditoria:** 2026-11-24  
**HEAD:** `2cae282ad1736d81ea4ee10597182faddb45a538` (`feat(v4/v5): remediate runtime integrity and land V5 foundation`)  
**Branch:** `main` (`origin/main`)  
**Node.js:** `v22.15.0` (atende `engines.node >= 22.5.0` em [package.json](file:///home/gaab/orca/workspaces/EvolveLoop/seagrass/orchestrator/package.json#L59-L61))

---

## 1. Métricas Reais do Repositório (Contagem Direta)

| Métrica | Valor medido | Comando / Fonte |
|---|---|---|
| Arquivos no workspace (`maxdepth 3`, excl. `.git` e `node_modules`) | `950` | `find . -maxdepth 3 -not -path '*/.git/*' -not -path '*/node_modules/*' \| wc -l` |
| Arquivos `.ts` / `.tsx` em `orchestrator/src/` | `579` | `find orchestrator/src -name "*.ts" -o -name "*.tsx" \| wc -l` |
| Arquivos `.ts` em `orchestrator/tests/` | `266` | `find orchestrator/tests -name "*.ts" \| wc -l` |
| Arquivos `SKILL.md` em `skills/` e `.cursor/skills/` (`maxdepth 2`) | `50` | `find skills .cursor/skills -maxdepth 2 -name "SKILL.md" \| wc -l` |
| Alterações rastreadas no working tree (`git diff --stat`) | `220 files changed, 2422 insertions(+), 18088 deletions(-)` | `82 M`, `129 D`, `9 A` |
| Entradas totais em `git status --porcelain` | `306` | `82 M` + `129 D` + `9 A` + `86 ??` (untracked) |

---

## 2. Execução Reproduzível de Build e Testes (`orchestrator/`)

**Comando exato executado:**
```bash
cd orchestrator && npm run build && npx vitest run --reporter=basic
```

- **Exit code:** `1` (falha na suíte Vitest após build limpo)
- **Build (`tsc`):** `PASS` (0 erros de compilação TypeScript)
- **Vitest (`v2.1.9`):**
  - **Test Files:** `7 failed | 253 passed (260)`
  - **Tests:** `20 failed | 1498 passed | 2 skipped (1520)`
  - **Duração:** `58.55s`

### 2.1 Detalhamento dos 7 Arquivos / 20 Testes Falhando

| Arquivo de Teste | Qtd Falhas | Causa Real Observada no Output |
|---|---|---|
| `tests/unit/continuity-handoff.test.ts` | 1 | `GoalContractError: refused placeholder criteria: c1` em [store.ts:65](file:///home/gaab/orca/workspaces/EvolveLoop/seagrass/orchestrator/src/v3/goal-contract/store.ts#L65) |
| `tests/unit/execution-bridge.test.ts` | 2 | `GoalContractError: refused placeholder criteria: c1` em `store.ts:65` |
| `tests/unit/v33-consent-ownership.test.ts` | 2 | `GoalContractError: refused placeholder criteria: c1` em `store.ts:65` |
| `tests/unit/v33-integral.test.ts` | 7 | `GoalContractError: refused placeholder criteria: c1` em `store.ts:65` |
| `tests/unit/v33-resilience.test.ts` | 6 | `GoalContractError: refused placeholder criteria: c1` em `store.ts:65` |
| `tests/unit/v22-p0-baseline.test.ts` | 1 | `AssertionError: curta: expected 22027 to be 22041` (drift de contagem de tokens no corpus) |
| `tests/unit/v22-p0-compaction.test.ts` | 1 | `AssertionError: expected 22120 to be 21860` (drift de contagem de tokens na compactação) |

---

## 3. Reconciliação: "173 Testes 100% Verde" vs Suíte Completa vs CI

1. **Origem da métrica de 173 testes:**
   - Os scripts `test:m01` até `test:m12` em [package.json](file:///home/gaab/orca/workspaces/EvolveLoop/seagrass/orchestrator/package.json#L23-L36) executam um subconjunto filtrado de **16 arquivos** (`14` arquivos `v51-m*.test.ts` + `agent-registry.test.ts` + `adapter-drivers.test.ts`).
   - A soma exata dos testes desses 16 arquivos na execução atual é:  
     `18 + 3 + 4 + 15 + 22 + 16 + 7 + 8 + 9 + 10 + 8 + 27 + 8 + 5 + 9 + 4 = 173` testes (`100%` aprovados).
   - **Conclusão:** A afirmação de "173 testes aprovados" refere-se exclusivamente ao recorte `test:m01..m12`, **não** à suíte completa do repositório (`1520` testes, dos quais `20` falham).

2. **Reconciliação com [ci.yml](file:///home/gaab/orca/workspaces/EvolveLoop/seagrass/.github/workflows/ci.yml):**
   - **Gatilho:** A CI roda apenas em `pull_request` e `push` para `release/**` e `cursor/**` (não dispara em commits diretos em `main`).
   - **Node:** A matriz atual em `ci.yml` especifica apenas `node-version: ["22"]` (verificando `>=22.5`). Falhas anteriores reportadas em Node 22/24 não são reproduzidas por Node 24 na configuração atual porque Node 24 não consta na matriz de `ci.yml`.
   - **Comando da CI:** `npm test -- --exclude 'tests/unit/v1-gate-prod.test.ts'` (mais `npm run test:bench`, `pytest` em `agent-setup/`, `test_index.py`, `scripts/v23/test_readiness.py` e `validate-v22-tokens.sh`).
   - **Sandbox (`host-capability`):** Job separado em `ci.yml:104-163` verifica `command -v bwrap`; quando ausente no runner hospedado, emite `blocked_by_environment` e encerra com `exit 0` para não mascarar limitação ambiental como prova de capacidade.

---

## 4. Proveniência dos 220 Arquivos Alterados (e 86 Untracked)

O working tree sujo (`220 files changed` rastreados + `86 ??` não rastreados) precede a Meta M00 da V5.2 e resulta de trabalho não commitado acumulado no ciclo V5.1 (timestamps de `2026-11-24 14:01` a `15:58`):

1. **Remoções (`129 D`):** Remoção em massa de `docs/v5/*` (`M00`..`M10`), `orchestrator/tests/unit/v5-m*.test.ts`, `orchestrator/src/v3/agent-orchestration/*`, `orchestrator/src/v3/agent-studio/*`, `orchestrator/src/cli/mode-surface.ts` e `orchestrator/src/cli/work-surface.ts`.
2. **Modificações (`82 M`):** Atualizações em `orchestrator/src/cli/*`, `orchestrator/src/cli/tui/*`, `orchestrator/src/v3/*`, `docs/v4/*` e `.github/workflows/ci.yml`.
3. **Adições staged (`9 A`):** `docs/v5.1/execution-plan.md`, `docs/v5.1/m09a-governance-foundation.md`, `orchestrator/tests/unit/v51-m09a-governance-foundation.test.ts`, entre outros.
4. **Untracked (`86 ??`):** Diretórios completos da V5.1 (`orchestrator/src/v3/agent-runtime/`, `mcp-runtime/`, `tool-broker/`, `skills-engine/`, `governance-complete/`, `continuity-handoff/`, `external-adapters/`, `persistence-min/`, `runtime-contracts/`, `self-hosting/`), `docs/v5.1/*`, `docs/v6/*`, `skills/`, `.cursor/skills/*/skill.json` e o diretório anômalo `orchestrator/${ORCHESTRATOR_JOBS_DIR:-$ORCHESTRATOR_ROOT/`.
