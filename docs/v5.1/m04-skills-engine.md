# M04 — Skills Engine portável e independente de host

**Status:** implementado (PASS)  
**Data:** 2026-11-24  
**Spec:** § M04 (~990–1092)  
**Deps:** M00, M01, M09A, M08A, M03, M02 PASS

---

## 1. Objetivo

Transformar Skills em pacotes nativos e canónicos do EvolveLoop no diretório `skills/<skill-id>/`, reutilizáveis por múltiplos runtimes (Agent Runtime nativo, Cursor, Claude Code, Antigravity) sem dependência obrigatória de um editor ou diretório `.cursor/skills/` como fonte da verdade.

---

## 2. Inventário dos 25 pacotes migrados (SSOT: `skills/`)

Todos os 25 pacotes existentes foram migrados sem perda de conteúdo, referências, templates, scripts ou evals:

| ID | Nome | Role | Risk | Entrypoint | References | Templates | Scripts | Evals | Status |
|---|---|---|---|---|---|---|---|---|---|
| `adr` | adr | plan | low | SKILL.md | Sim | Sim | Não | Sim | Preservado |
| `agent-architecture-mining` | agent-architecture-mining | explore | low | SKILL.md | Sim | Sim | Não | Sim | Preservado |
| `agent-authoring` | agent-authoring | exec | low | SKILL.md | Sim | Sim | Não | Sim | Preservado |
| `architect` | architect | plan | low | SKILL.md | Sim | Não | Não | Sim | Preservado |
| `backend` | backend | exec | medium | SKILL.md | Não | Não | Não | Sim | Preservado |
| `code-reviewer` | code-reviewer | critic | low | SKILL.md | Não | Não | Não | Sim | Preservado |
| `database` | database | exec | medium | SKILL.md | Sim | Sim | Não | Sim | Preservado |
| `debugger` | debugger | exec | low | SKILL.md | Sim | Não | Não | Sim | Preservado |
| `devops` | devops | exec | high | SKILL.md | Sim | Sim | Não | Sim | Preservado |
| `documentation` | documentation | librarian | low | SKILL.md | Não | Não | Não | Sim | Preservado |
| `failure-analyst` | failure-analyst | critic | low | SKILL.md | Não | Não | Não | Sim | Preservado |
| `frontend-pro` | frontend-pro | exec | low | SKILL.md | Sim | Sim | Sim | Sim | Preservado |
| `graphify` | graphify | explore | low | SKILL.md | Não | Não | Não | Não | Preservado |
| `orquestrar` | orquestrar | plan | low | SKILL.md | Sim | Não | Não | Sim | Preservado |
| `planner` | planner | plan | low | SKILL.md | Não | Não | Não | Sim | Preservado |
| `po-review` | po-review | gate | low | SKILL.md | Sim | Não | Não | Sim | Preservado |
| `prd` | prd | plan | low | SKILL.md | Sim | Sim | Não | Sim | Preservado |
| `researcher` | researcher | explore | low | SKILL.md | Não | Não | Não | Sim | Preservado |
| `security` | security | gate | high | SKILL.md | Sim | Não | Não | Sim | Preservado |
| `skill-authoring` | skill-authoring | exec | low | SKILL.md | Sim | Sim | Não | Não | Preservado |
| `testing` | testing | gate | medium | SKILL.md | Sim | Sim | Não | Sim | Preservado |
| `validator` | validator | gate | low | SKILL.md | Não | Não | Não | Sim | Preservado |
| `wiki` | wiki | librarian | low | SKILL.md | Sim | Não | Sim | Sim | Preservado |
| `wiki-carpaccio` | wiki-carpaccio | exec | low | SKILL.md | Não | Não | Sim | Não | Preservado |
| `wiki-mem` | wiki-mem | librarian | low | SKILL.md | Não | Não | Não | Sim | Preservado |

**Total de arquivos preservados:** 305 arquivos intactos em `skills/` + manifests canónicos `skill.json` em cada pacote.

---

## 3. Arquitetura do Skills Engine (`orchestrator/src/v3/skills-engine/`)

| Módulo | Papel |
|---|---|
| `types.ts` | Definição dos tipos canónicos: `SkillManifest`, `SkillPackage`, `SkillDiscoveryReport`, `SkillValidationResult`, `SkillPolicy`, `SkillUsageRecord` |
| `manifest.ts` | Validação de schema v1.0.0, parsing de frontmatter YAML, fallback gracioso |
| `engine.ts` | Descoberta agnóstica de host, cache de pacotes, checagem de capabilities, filtragem por workspace policy e auditoria de uso |
| `exporter.ts` | Exportação para hosts externos (Cursor, Claude Code, Antigravity) e sincronização determinística |
| `conformance.ts` | Verificação de conformidade e runner de evals de regressão |
| `index.ts` | Barrel de exportações públicas |

---

## 4. Princípio de Isolamento: Instrução vs Autoridade

Conforme exigido pela especificação M04 e pelo Policy Engine M09A:
1. Uma Skill é puramente instrucional; **não possui autoridade própria**.
2. Manifests declaram `required_capabilities`, mas a Skill **não pode auto-conceder permissões**.
3. O `SkillsEngine.checkCapabilities` valida se o ambiente/executor possui as capabilities antes da invocação; precondições não atendidas bloqueiam a execução de forma fail-closed.
4. O Policy Engine (M09A) continua sendo o único árbitro de segurança via `authorizeInvoke`.

---

## 5. Superfície CLI

Comandos implementados via `evolve skills`:
```bash
evolve skills list                           # Lista skills descobertas com validação
evolve skills inspect <id>                   # Detalha manifest, arquivos e status
evolve skills validate [<id>]                # Valida integridade (manifest + arquivos)
evolve skills export <id> --host <host>      # Exporta pacote para host compatível
evolve skills sync-cursor                    # Sincroniza canonical skills/ -> .cursor/skills/
```

---

## 6. Checklist de Aceite

| Critério | Estado | Evidência |
|---|---|---|
| Todos os 25 pacotes inventariados | PASS | Tabela de inventário e 25 diretórios em `skills/` |
| Todo conteúdo útil preservado | PASS | 305 arquivos espelhados sem truncamento |
| Core carrega Skills sem exigir Cursor ou `.cursor/skills` | PASS | `SkillsEngine` descobre `skills/` diretamente |
| Novas Skills descobertas sem alteração no Core | PASS | Descoberta dinâmica em diretórios configurados |
| Manifest inválido rejeitado com erro claro | PASS | Teste unitário `rejects invalid or missing schema_version` |
| Recursos externos ausentes reportados como pré-condições não atendidas | PASS | Teste `reports missing capabilities as unsatisfied preconditions` |
| Nenhuma Skill consegue elevar permissões | PASS | Teste `skills cannot self-grant authority or override policy` |
| Exportador de host não é fonte de verdade | PASS | `skills/` é SSOT; `.cursor/skills/` é destino derivado |
| Evals críticos possuem resultado reproduzível | PASS | Teste `verifies skill conformance and executes eval cases` |
