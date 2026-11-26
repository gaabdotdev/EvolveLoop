# M02 — Descoberta de ambiente, dependências e configuração

**Status:** implementado  
**Data:** 2026-11-24  
**Spec:** § M02 (~780–874)  
**Precedência:** código verificado > este doc; conflitos → GAP.

## Fontes / grounding

- Spec M02 em `EvolveLoop_V5.1_Metas_Especificacao`
- ADR-V51-001 (CLI própria; vendors opcionais), ADR-V51-005 (Core vs provider), ADR-V51-011 (Node ≥ 22.5)
- Wiki pack EvolveLoop: `PACK_NOT_FOUND` / BM25 `no_hits` (degradado) — contratos da spec + código

## Objetivo

Descobrir e explicar o ambiente de execução, separar **Core** de **capabilities opcionais**, e consolidar configuração por escopo com provenance — sem instalar pacotes nem invocar agentes.

## Módulo canónico

| Peça | Path |
|---|---|
| Barrel | `orchestrator/src/v3/environment/` |
| Discovery | `discoverEnvironment()` |
| Capability report | `buildEnvironmentDoctorReport()` / `formatCapabilityMatrix()` |
| Schema + validate | `validateEvolveConfigObject()` / `defaultEvolveConfig()` |
| Migração | `migrateEvolveConfig()` (sem overwrite automático) |
| Resolve + provenance | `resolveEvolveConfig()` / `explainConfigValue()` |
| Secrets | pointers `env` \| `file_pointer`; `redactSecrets` |
| Doctor bridge | `runtimeDoctor` anexa `environment` |

## Core vs opcional

| Classe | Exemplos | Ausência |
|---|---|---|
| **Core** | Node ≥ 22.5.0, workspace writable / `.evolveloop` | Bloqueia diagnóstico Core |
| **Opcional** | Git, Python, bwrap, Docker, agent CLIs, Wiki, MCP, model endpoints | Degrada só a capability dependente |

## CLI

```bash
evolve runtime doctor          # inclui environment (capability matrix)
evolve config inspect          # camadas + provenance
evolve config inspect <key>    # origem de um valor
evolve config validate
evolve config migrate          # dry-run; sem overwrite silencioso
evolve setup                   # first-run (já existente; credentials 0600)
```

## Precedência de configuração

```
defaults < user < project < workspace < work < task < cli
```

Override CLI **não** eleva permissões — Policy Engine (M09A) permanece autoridade.

## Segredos

- Proibido valor plaintext em config versionada
- Formato: `secrets.<id>: { kind: "env", name: "VAR" }`
- Relatórios/doctor mostram presença/ausência, nunca o valor

## Migração

- `schema_version` actual: **1**
- Unversioned → v1: mapeia `agent_handles` → `preferences.agent_handles`; preserva desconhecidos em `_unknown`
- Schema mais novo que o suportado → erro acionável (sem downgrade silencioso)
- Secrets plaintext → erro (intervenção explícita)

## Critérios de aceite

| Critério | Estado |
|---|---|
| Instalação nova sem CLIs de agentes passa Core | **PASS** (testes injectáveis) |
| Ausência de Python não impede início | **PASS** (optional) |
| Ausência de Git só afeta capabilities Git | **PASS** (optional) |
| Dependência incompatível com versão + impacto | **PASS** (Node < 22.5) |
| doctor não instala nem invoca agente | **PASS** (`safety` + sem `auth status`) |
| Utilizador descobre origem de valor | **PASS** (`config inspect`) |
| Secrets fora de saídas comuns | **PASS** (redact + pointers) |
| Config inválida → erro acionável sem overwrite | **PASS** |

## Comandos de evidência

```bash
cd orchestrator && npm run build
cd orchestrator && npm run test:m02
```

## Fora de escopo (conforme spec)

- Instalador universal de toolchains
- Gestão de pacotes do SO
- Prometer toolchains sem testes de capability
