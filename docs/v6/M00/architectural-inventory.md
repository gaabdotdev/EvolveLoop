# Inventário Arquitetural — EvolveLoop V6 Baseline (M00)

**Data:** 24 de novembro de 2026  
**Baseline de Origem:** EvolveLoop V5.1 (Consolidado após metas M00–M12)  
**Total de Arquivos no Orquestrador:** 579 arquivos TypeScript / JSON  
**Total de Skills Canónicas:** 25 skills padronizadas sob `skills/` e espelhadas em `.cursor/skills/`  

---

## 1. Mapeamento Estrutural dos Subsistemas (`orchestrator/src/`)

| Subsistema / Diretório | Propósito Arquitetural | Estado Operacional | Classificação V6 |
|---|---|---|---|
| `orchestrator/src/v3/runtime-contracts/` | Definição canônica de tipos e contratos de runtime (Work, Task, Attempt, Session, State) | Implementado e testado (M03) | **Keep / Core** |
| `orchestrator/src/v3/agent-runtime/` | Ciclo de vida de execução de agentes nativos e isolamento de contexto | Implementado (M05) | **Extend (tornar engine primária)** |
| `orchestrator/src/v3/persistence-min/` | Persistência transacional SQLite com modo WAL, journal e outbox | Implementado e testado (M08A) | **Consolidate (StateDB único)** |
| `orchestrator/src/v3/continuity-handoff/` | Recuperação off-line, handoff transacional entre sessões e restart | Implementado e testado (M08B) | **Keep / Core** |
| `orchestrator/src/v3/tool-broker/` | Broker unificado de ferramentas, redaction de segredos e autorização de tools | Implementado e testado (M06) | **Keep / Core** |
| `orchestrator/src/v3/mcp-runtime/` | Integração de servidores MCP (Model Context Protocol) com isolamento | Implementado e testado (M06) | **Consolidate** |
| `orchestrator/src/v3/skills-engine/` | Descoberta, validação de manifests `skill.json` e exportação de skills | Implementado e testado (M04) | **Keep / Core** |
| `orchestrator/src/v3/governance-foundation/` | Autorização, políticas RBAC e registro de decisões | Implementado e testado (M09A) | **Consolidate com M09B** |
| `orchestrator/src/v3/governance-complete/` | Evidence Bus unificado, verificação L0-L4 e delivery gates honestos | Implementado e testado (M09B) | **Keep / Core** |
| `orchestrator/src/v3/external-adapters/` | Drivers para processos externos e bridges de ferramentas | Implementado e testado (M07) | **Refactor (tornar secundário)** |
| `orchestrator/src/v3/circuit/` | Disparadores síncronos de harnesses externos (`cursor-agent`/`antigravity`) | Legado V4/V5 | **Replace (Origem dos bloqueios)** |
| `orchestrator/src/v3/execution-runner/` | Executor de processos isolados com sandbox Bubblewrap (`bwrap`) | Implementado com gaps | **Refactor (Desacoplar bwrap de dev)** |
| `orchestrator/src/cli/` | Superfície de linha de comando (`evolve`) e TUI em Ink (`App.tsx`) | Implementado e testado (M10) | **Refactor (Eliminar dependência de CLI externa)** |
| `orchestrator/src/v22/` | Benchmarks legados, Caveman, compactor e fixtures | Histórico V2.2 | **Remove / Arquivar** |

---

## 2. Inventário do Ecossistema de Skills (`skills/`)

Todas as 25 skills possuem manifestos normativos `skill.json` e arquivos `SKILL.md`:

| Categoria PDA | Skills Cadastradas |
|---|---|
| **Plan (Planeamento)** | `adr`, `architect`, `orquestrar`, `planner`, `prd` |
| **Exec (Execução)** | `backend`, `database`, `debugger`, `devops`, `frontend-pro`, `skill-authoring`, `agent-authoring`, `wiki-carpaccio` |
| **Gate (Governança e Verificação)** | `po-review`, `security`, `testing`, `validator` |
| **Explore (Exploração e Descoberta)** | `agent-architecture-mining`, `graphify`, `researcher` |
| **Critic (Adversarial e Diagnóstico)**| `code-reviewer`, `failure-analyst` |
| **Librarian (Memória e Grounding)** | `documentation`, `wiki`, `wiki-mem` |

---

## 3. Interfaces de Entrada e Scripts Globais

- **CLI Canônica:** `bin/evolve` (symlink em `~/.local/bin/evolve`) acoplado ao orquestrador.
- **Orquestrador Job Runner:** `~/.local/bin/agents-orch`.
- **Script de Instalação Global:** `scripts/install-agents-global.sh`.
- **Configurações do Usuário:**
  - `~/.cursor/agents.env`: Variáveis de ambiente e caminhos de vaults (`WIKI_ROOT`).
  - `~/.config/evolveloop/profile.yaml`: Perfil de execução ativo (`host-max`).
  - `~/.cursor/hooks.json`: Integração com hooks do editor Cursor e Orca.
