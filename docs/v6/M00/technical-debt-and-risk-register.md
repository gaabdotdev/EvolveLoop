# Relatório de Riscos e Dívidas Técnicas — EvolveLoop V6 (M00)

**Data:** 24 de novembro de 2026  
**Severidade Geral da Base:** Moderada no Core / Crítica na Camada de Execução Externa

---

## 1. Dívidas Técnicas Identificadas

### DT-01: Dependência de Subprocesso CLI Externo (Crítica)
- **Localização:** `orchestrator/src/v3/circuit/antigravity-adapter.ts`, `cursor-adapter.ts`.
- **Descrição:** O motor delega a inteligência de execução a uma ferramenta de terminal externa (`cursor-agent`/`antigravity`) via `spawn`.
- **Impacto:** O orquestrador não tem controle do loop de raciocínio, não recebe streaming de tokens, e qualquer problema de TTY ou autenticação externa derruba o processo como `EXIT_NONZERO`.
- **Ação V6:** M02 — Substituição obrigatória pelo Agent Runtime nativo com chamadas diretas HTTP à API do modelo.

### DT-02: Isolamento Concorrente Excessivo (Bubblewrap em Dev) (Alta)
- **Localização:** `orchestrator/src/v3/execution-runner/runner.ts`.
- **Descrição:** O sandbox Bubblewrap é ativado por padrão mesmo em modo de desenvolvimento local, sem opção simples de bypass (`bwrap OFF`).
- **Impacto:** Bloqueia acesso a sockets locais de APIs, variáveis de ambiente de autenticação e caminhos necessários do host.
- **Ação V6:** M21 — Adicionar flag de configuração explícita `sandbox.mode: off | soft | bwrap`, com `soft` ou `off` como padrão para dev local.

### DT-03: Duplicação de Estruturas de Governança (Média)
- **Localização:** `governance-foundation/` vs `governance-complete/`.
- **Descrição:** Separação artificial criada durante as metas M09A e M09B da V5.1.
- **Impacto:** Dispersão de tipos e schemas de decisão em dois diretórios paralelos.
- **Ação V6:** M01 — Unificação canônica sob `orchestrator/src/v3/governance/`.

### DT-04: Código Morto Legado da Geração V2.2 (Baixa)
- **Localização:** `orchestrator/src/v22/` (24 arquivos, 1.800 linhas).
- **Descrição:** Módulos de benchmark antigos, fixtures e testes de Caveman já substituídos pelo pipeline formal.
- **Impacto:** Poluição visual e ruído em buscas no repositório.
- **Ação V6:** M01 — Remoção segura após arquivamento no histórico git.

---

## 2. Registro de Riscos Arquiteturais

| ID | Descrição do Risco | Probabilidade | Severidade | Estratégia de Mitigação V6 |
|---|---|---|---|---|
| **R-01** | **Fadiga de Especificação (Architecture Trap):** Continuar criando regras e documentos sem testar o loop de execução básico. | **ALTA** | **CRÍTICA** | Regra de ouro da V6: Nenhuma meta avança sem um teste ponta a ponta funcional de execução real. |
| **R-02** | **Alucinação de PASS:** Agente declarar sucesso sem teste passando de verdade. | Baixa | Alta | Preservar a regra inegociável `adapter ok ≠ PASS; PASS só com verificação exit 0`. |
| **R-03** | **Esgotamento de Contexto/Tokens:** Tarefas longas estourarem a janela de contexto de modelos locais (Ollama). | Alta | Média | M11/M13 — Mecanismo de compactação ativa e handoff episódico via `continuity-handoff`. |
| **R-04** | **Incompatibilidade de Ambiente Host:** O sistema rodar apenas em uma máquina específica do autor. | Média | Alta | Testes parametrizados de ambiente (M02) garantem ausência de caminhos `/home/gaab` fixos no código público. |
