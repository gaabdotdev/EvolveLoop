# EvolveLoop V6.1 — Universal Orchestration Backend

**ADR de referência:** [`docs/v6/adr/ADR-003-universal-orchestration-backend.md`](./adr/ADR-003-universal-orchestration-backend.md) (revisa `ADR-001`; preserva `ADR-002`, `ADR-V3-0001`, `ADR-V3-0008`).

---

## 1. Arquitetura

O EvolveLoop permanece o **orquestrador determinístico** (Goal Analysis, Planning, Task Decomposition, Scheduler, MSO, StateDb SQLite WAL, Tool Broker, Policy Engine, Evidence Validator e Recovery).

Os mecanismos de inteligência e execução conectam-se ao Core através de uma camada única e intercambiável:

```text
USER
  → EVOLVE CLI / TUI (`evolve`, `evolve provider`, `evolve model`, `evolve config`)
  → USER CONFIGURATION (`~/.evolveloop/config.json` + `~/.config/evolveloop/secrets.env` 0600 + env overrides)
  → OrchestratorBackendRegistry (`orchestrator/src/v3/backends/registry.ts`)
  → Selected OrchestratorBackend (`cursor` | `antigravity` | `openrouter` | custom)
  → EVOLVELOOP CORE (`shell-start-execution.ts`, `run-circuit.ts`, MSO, StateDb, TokenLedger, Evidence Validator)
```

### Diferenciação Honesta de `execution_kind`

| Backend | `execution_kind` | Mecanismo | Controle de Loop & Tools | Requisitos de Segurança |
|---|---|---|---|---|
| **Cursor** (`cursor`) | `cli_harness` | CLI externo (`cursor-agent` / `agent` / `cursor agent`) via `ExecutionRunner` | Harness externo (flags inspecionadas de `--help`) | `EVOLVELOOP_HARNESS_CONSENT=true` |
| **Antigravity** (`antigravity`) | `cli_harness` | CLI externo (`agy` / `antigravity`) via `ExecutionRunner` | Harness externo (flags inspecionadas de `--help`, modelos de `agy models`) | `EVOLVELOOP_HARNESS_CONSENT=true`; **sem fallback para Cursor** |
| **OpenRouter** (`openrouter`) | `api_runtime` | HTTP API (`/models`, `/chat/completions`) | Controlado pelo EvolveLoop Core (incluindo `tools`/`tool_calls`, `AbortController` e contabilidade de tokens) | API key em env ou `~/.config/evolveloop/secrets.env` (`0600`) |

---

## 2. Comandos CLI

### Primeira execução (`evolve`)
Quando `~/.evolveloop/config.json` ainda não existe (e nenhum override `EVOLVELOOP_BACKEND` foi definido), o CLI abre o seletor:

```text
EVOLVELOOP
Universal Orchestration Engine

Select your orchestration backend:

[1] Cursor
[2] Antigravity
[3] OpenRouter

Choose backend:
```

### Gerenciamento posterior (sem reinstalar)

```bash
# Listar backends registrados, disponibilidade e capacidades
evolve provider list
evolve provider list --format json

# Selecionar ou trocar backend (interativo ou por flags)
evolve provider select
evolve provider select cursor --model default
evolve provider select antigravity --model gemini-4-neon-high --mode auto
evolve provider select openrouter --api-key "<KEY>" --model openai/gpt-4o-mini

# Health check do backend ativo ou específico
evolve provider health
evolve provider health antigravity

# Inspecionar, descobrir ou trocar modelo do backend ativo
evolve model
evolve model list
evolve model set anthropic/claude-3.5-sonnet

# Preferências unificadas (inclui backend ativo sem expor segredos)
evolve config show
```

---

## 3. Persistência e Segurança

- **Configuração:** `~/.evolveloop/config.json` (schema v2, `chmod 0600`, override `EVOLVELOOP_USER_CONFIG_PATH`).
  - Campos: `schema_version`, `active_backend`, `execution_kind`, `model`, `backend_params`, `credential_ref`, `updated_at`.
  - **Proibição de segredos em JSON:** `saveUserConfig` lança `SECURITY_VIOLATION` se houver `api_key`, `token`, `secret` ou `password`.
  - **Migração automática:** configurações legadas (`schema_version: 1` ou contendo `api_key`) são migradas automaticamente — a chave é movida para `~/.config/evolveloop/secrets.env` (`0600`) e removida do `config.json`.
- **Segredos:** `~/.config/evolveloop/secrets.env` (`chmod 0600`). Precedência: variável de ambiente (`EVOLVELOOP_OPENROUTER_API_KEY` > `OPENROUTER_API_KEY`) > `secrets.env`.
- **Sobrescritas de ambiente:** `EVOLVELOOP_ORCHESTRATOR_BACKEND` / `EVOLVELOOP_BACKEND`, `EVOLVELOOP_MODEL`, `EVOLVELOOP_OPENROUTER_MODEL`.
- **Fail-closed:** nenhum backend indisponível é substituído silenciosamente por outro backend nem por `MockProvider`.

---

## 4. Extensão para Futuros Backends

Para adicionar novos backends (Claude Code, Codex, OpenAI, etc.) **sem modificar o Core**:

1. Implemente a interface `OrchestratorBackend` (`orchestrator/src/v3/backends/types.ts`), declarando honestamente todas as 12 capacidades em `getCapabilities()`.
2. Registre o adaptador em `OrchestratorBackendRegistry` via `registry.register(new MeuBackend())`.
3. O Core (`shell-start-execution.ts`, `run-circuit.ts`, `evolve provider`, `evolve model`) consumirá o novo backend automaticamente pelo contrato universal.
