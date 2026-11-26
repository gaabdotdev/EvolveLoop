# Roadmap de Implementação V6 e Critérios de Saída (M00)

**Data:** 24 de novembro de 2026  
**Estratégia Central:** *Engine-First, Governance-Second.*  
Nenhuma meta futura será considerada concluída sem passar por um teste real ponta a ponta funcional de ponta a ponta, sem simulações ou mocks onde a integração real for exigida.

---

## 1. Fases de Execução da Geração V6

```
Fase 1: Motor Real & Desbloqueio (M01 → M02)
   │  ↳ Fim da dependência de CLI externa; chamada direta HTTP.
   ▼
Fase 2: Contratos & Tooling Nativo (M03 → M06)
   │  ↳ Runtime determinístico, ToolBroker in-process, Skills.
   ▼
Fase 3: Governança, Memória & Eficiência (M08 → M13)
   │  ↳ StateDB WAL consolidado, Wiki/Knowledge, Token Economy.
   ▼
Fase 4: Experiência, TUI & Self-Hosting (M16 → M23)
   │  ↳ Observabilidade em tempo real, TUI sem bloqueios espúrios.
```

---

## 2. Detalhamento das Metas Imediatas

### Fase 1: Motor Real e Desbloqueio Operacional (Crítica)
- **M01 — Deterministic Core e Integridade:**
  - Consolidar StateDB, eliminar tabelas órfãs e remover o diretório legado `v22/`.
  - *Critério de Saída:* Transições de estado 100% transacionais no SQLite sem divergência de status.
- **M02 — Execution Kernel e Agent Runtime Nativo:**
  - Implementar o loop ReAct nativo com chamadas diretas HTTP para Ollama (`http://localhost:11434`) ou FreeLLMAPI (`http://localhost:3001/v1`).
  - Executar tools básicas de filesystem e terminal diretamente no processo.
  - *Critério de Saída Obrigatório:* O sistema deve resolver um teste real ("Criar arquivo e executar teste Jest") do início ao fim via CLI `evolve` sem travar em `BLOCKED` e sem invocar `cursor-agent`.

### Fase 2: Tooling e Especialização de Agentes
- **M04 — Skills Engine & Catálogo Canônico:**
  - Conectar as 25 skills existentes ao runtime nativo.
- **M06 — Tool Broker & Redaction In-Process:**
  - Garantir que toda chamada de ferramenta passe pelo broker com redaction de segredos de ambiente.

### Fase 3: Governança e Transparência de UX
- **M09 — Evidence Bus & Delivery Gate:**
  - Garantir que `evolve delivery validate` só conceda `PASS` mediante prova física de execução.
- **M16 — Experiência CLI / TUI:**
  - Atualizar a tela Ink TUI para exibir o fluxo de pensamentos e ferramentas do modelo em tempo real, eliminando a tela estática de "Entrega bloqueada".
