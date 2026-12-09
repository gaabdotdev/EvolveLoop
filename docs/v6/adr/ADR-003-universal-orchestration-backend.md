# ADR-003: Universal Orchestration Backend (Revisão da ADR-001)

**Status:** Aceito (V6.1)  
**Data:** 09 de dezembro de 2026  
**Supersede / Revisa:** `ADR-001` (Native Runtime vs CLI Harness — V6 M00)  
**Preserva:** `ADR-002` (Deterministic Core e Single Ownership de Estado), `ADR-V3-0001` (Explicit Provider Execution Modes), `ADR-V3-0008` (CLI Harness Drivers e Consentimento)  
**Contexto:** EvolveLoop V6.1 — Universal Orchestration Backend  

---

## 1. Contexto e Análise da ADR-001

A `ADR-001` (V6 M00) determinou a substituição dos harnesses de CLI externos (`cursor-agent`, `antigravity`) por um Agent Runtime estritamente nativo in-process, rebaixando CLIs externas a adaptadores opcionais não-essenciais.

A análise dessa decisão em face dos objetivos do produto EvolveLoop V6.1 revelou:

1. **Validade parcial da ADR-001:**
   - A crítica original à falta de controle fino e observabilidade dentro de CLIs externas permanece factualmente verdadeira.
   - O runtime nativo HTTP para provedores de inferência (como OpenRouter) continua essencial para controle completo de modelo, tool calling governado pelo Core, cancelamento via `AbortController` e contabilidade de tokens.
2. **Limitação estratégica da ADR-001:**
   - Tratar o runtime nativo como único caminho principal acopla o EvolveLoop a um único modo de execução e impede o usuário de escolher, pelo próprio CLI, harnesses de agente já instalados e autenticados na máquina (`Cursor`, `Antigravity/agy`) ou provedores de inferência via API (`OpenRouter`) com igual cidadania.
   - Além disso, o acoplamento anterior levou a desvios perigosos no código legado (ex.: `AntigravityCircuitAdapter` e `antigravityDriver` fazendo fallback silencioso para `cursor-agent`).

---

## 2. Decisão Arquitetural

Esta ADR **revisa e supersede a ADR-001**, estabelecendo o **Universal Orchestration Backend (`OrchestratorBackend`)** como abstração única de integração entre o Core do EvolveLoop e o mecanismo de inteligência/execução escolhido pelo usuário:

### 2.1 Contrato Universal sem Falsas Abstrações

O Core não conhece detalhes específicos de Cursor, Antigravity ou OpenRouter. Ele interage exclusivamente com `OrchestratorBackend` via `OrchestratorBackendRegistry`, distinguindo explicitamente dois tipos de execução (`execution_kind`):

| `execution_kind` | Backends iniciais | Controle de raciocínio & ferramentas | Requisitos de segurança |
|---|---|---|---|
| `api_runtime` | `openrouter` (futuro: OpenAI, Anthropic, etc.) | Controlados pelo Core/Runtime do EvolveLoop | Credencial segura em `~/.config/evolveloop/secrets.env` (`0600`) ou env; nunca salva em texto aberto no JSON |
| `cli_harness` | `cursor`, `antigravity` (futuro: Claude Code, Codex) | Executados dentro do processo do harness externo via `ExecutionRunner` | Consentimento explícito `EVOLVELOOP_HARNESS_CONSENT=true` (`ADR-V3-0008`); flags verificadas no executável real |

### 2.2 Declaração Honesta de Capacidades

Cada adaptador deve declarar explicitamente o nível de suporte (`supported` | `partial` | `unsupported`) para:
`model_selection`, `model_discovery`, `health_check`, `streaming`, `tool_calling`, `workspace_access`, `execution`, `cancellation`, `usage_tracking`, `token_accounting`, `authentication`, `session_management`.

Capacidades não comprovadas em harnesses externos **não** podem ser declaradas como `supported`.

### 2.3 Proibição de Fallback Silencioso

- O `OrchestratorBackendRegistry` opera **fail-closed**: se o backend selecionado estiver indisponível, sem autenticação ou sem consentimento, o Core retorna erro categorizado (`unavailable`, `config_error`, `auth_error`, `consent_required`) com ação corretiva explícita.
- **É proibido** substituir Antigravity por Cursor (ou qualquer backend por outro, ou por `MockProvider` em execução real) silenciosamente.

### 2.4 Precedência e Preservação da ADR-002

Não existem duas arquiteturas concorrentes:

1. **Precedência de Execução:** `USER CONFIG (~/.evolveloop/config.json, env overrides)` → `OrchestratorBackendRegistry` → `OrchestratorBackend` selecionado.
2. **Single Ownership Preservado (`ADR-002`):**
   - O Core determinístico (`StateDb` SQLite WAL, MSO, `Policy Engine`, `Capability IR`, `Scheduler`, `ToolBroker`, `Evidence Bus`, `Evidence Validator`) permanece único proprietário do estado de execução e dos vereditos.
   - O backend selecionado nunca altera estado da MSO diretamente e nunca substitui o `Evidence Validator`: retorno `ok` do backend não equivale a `TRUE-FULL-PASS`.
   - A troca de backend pelo usuário (`evolve provider select` / `evolve model`) não corrompe sessões, contratos (`GoalContract`) ou histórico persistido no `StateDb`.

### 2.5 Persistência e Segredos

- Configuração do usuário persistida em `~/.evolveloop/config.json` (schema versionado `schema_version: 2`, permissão `0600`).
- **Segredos nunca são armazenados em texto aberto em `config.json`.** O arquivo guarda apenas `credential_ref` (ex.: nome da variável e caminho do cofre `secrets.env`).
- Configurações legadas (`schema_version: 1` ou contendo `api_key`) são migradas explicitamente: a chave é movida para `~/.config/evolveloop/secrets.env` (`0600`) e removida do `config.json`.

---

## 3. Consequências e Limitações

### Positivas
- Independência de fornecedor: novos backends (Claude Code, Codex, OpenAI, modelos locais) podem ser registrados no `OrchestratorBackendRegistry` sem alterar o Core.
- Escolha, troca e troca de modelo diretamente via CLI (`evolve`, `evolve provider list|select|health`, `evolve model`, `evolve config`).
- Eliminação definitiva do fallback silencioso `antigravity → cursor-agent`.
- Separação honesta entre capacidades de provedores HTTP (`api_runtime`) e CLIs externas (`cli_harness`).

### Limitações Conhecidas e Consequências
- **Observabilidade em CLIs externas (`cursor`, `antigravity`):** o Core não intercepta o raciocínio interno nem faz mediação de ferramentas internas do processo externo; a governança nesses casos atua nas fronteiras (consentimento, workspace, timeout, redaction de stdout/stderr, cancelamento de PID próprio e verificação independente pós-execução via `Evidence Validator`).
- **Contabilidade de tokens em CLIs externas:** salvo quando reportado explicitamente pelo CLI, `tokens_in`/`tokens_out`/`cost_usd` permanecem `null` com `cost_provenance: "UNAVAILABLE"` (nunca inventados).
- **Dependência da versão local do CLI:** argumentos de invocação de `cursor-agent` / `agy` dependem das flags suportadas pela versão instalada, sendo inspecionados dinamicamente via `--help` em tempo de execução.
