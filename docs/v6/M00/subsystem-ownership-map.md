# Mapa de Ownership dos Subsistemas — EvolveLoop V6 Baseline (M00)

**Princípio Fundamental V6 (Seção 4.2):** *Single Ownership, Multiple Views.*  
Cada entidade de dados, estado operacional e invariante possui exatamente **um** subsistema responsável por sua mutação. Nenhuma mutação pode ocorrer por múltiplos caminhos concorrentes.

---

## 1. Tabela de Ownership por Domínio de Estado

| Entidade / Recurso de Estado | Dono Único Canônico (Single Owner) | Provedor de Leitura (Views) | Proibições Rígidas |
|---|---|---|---|
| **GoalContract** | `GoalContractStore` (`orchestrator/src/v3/goal-contract/`) | TUI, CLI, MSO Engine, Evaluator | Nenhuma CLI externa pode alterar critérios ou escopo |
| **Work & Attempt Lifecycle** | `ExecutionKernel` (`orchestrator/src/v3/agent-runtime/`) | StateDB, TUI, Handoff Manager | Proibido transitar estados via chamada síncrona não registrada |
| **StateDB (SQLite WAL)** | `PersistenceMinStore` (`orchestrator/src/v3/persistence-min/`) | CLI status, History, Doctor, MSO | Proibido acesso SQL concorrente sem passar pelo store |
| **Evidence Records & Delivery** | `EvidenceBus` (`orchestrator/src/v3/governance-complete/`) | DeliveryVerifier, TUI, PO-Review | Proibido marcar PASS sem evidência bruta verificada no disco |
| **Policies & Permissions** | `GovernancePolicyEngine` (`orchestrator/src/v3/governance-foundation/`) | ExecutionRunner, ToolBroker | Proibido bypass de checagem de sandbox ou paths sensíveis |
| **Tool Execution & Redaction** | `ToolBroker` (`orchestrator/src/v3/tool-broker/`) | AgentRuntime, MCP Client | Nenhuma tool pode ser chamada sem redaction de segredos |
| **Skill Manifests & Discovery** | `SkillsEngine` (`orchestrator/src/v3/skills-engine/`) | CLI `evolve skills`, Subagentes | Proibido uso de skill com manifesto inválido ou ausente |
| **Context & Knowledge Vault** | `KnowledgeBackend` (`orchestrator/src/knowledge/`) | ContextPacker, /wiki, /mem | Proibido hardcode de caminhos pessoais em perfil ou repo |

---

## 2. Eliminação de Concorrência e Split-Brain

Na auditoria da V5.1, foram identificados 3 pontos de conflito de autoridade que devem ser sanados na V6:

1. **MSO Session vs Work Lifecycle:**
   - *Problema:* A MSO (`mso_sessions`) mantinha estados (`INIT`, `LOADING_GOALS`, `VALIDATING`, `BLOCKED`) concorrentes com o ciclo de vida de `Work` e `Attempt` (`PENDING`, `RUNNING`, `SUCCEEDED`, `FAILED`).
   - *Decisão V6:* O `ExecutionKernel` é o dono único do ciclo de execução. A MSO atua estritamente como *controller determinístico de alto nível*, consumindo eventos emitidos pelo kernel.

2. **Harness Spawner vs Native Runtime:**
   - *Problema:* O módulo `circuit/` tentava disparar o harness via CLI, enquanto o `agent-runtime/` já continha estruturas nativas.
   - *Decisão V6:* O runtime nativo com chamada direta HTTP aos provedores de modelo (Ollama / FreeLLMAPI) é a engine prioritária. O harness via CLI externa passa a ser mero fallback opcional degradado.

3. **Duplicação de Stores de Governança:**
   - *Problema:* Existência de `governance-foundation/` e `governance-complete/` operando separadamente.
   - *Decisão V6:* Fusão sob um único subsistema unificado `Governance & Verification Engine`.
