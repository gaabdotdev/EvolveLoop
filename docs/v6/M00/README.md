# EvolveLoop V6 — Meta M00: Auditoria, Baseline e Definição Arquitetural

Este diretório contém a entrega completa e exaustiva da **Meta M00** da geração V6 do EvolveLoop, estabelecendo a realidade técnica empírica do sistema sem alucinação de progresso.

---

## 📁 Índice dos Entregáveis M00

1. **[Análise de Incidente: Bloqueio Sistemático de Entrega](file:///home/gaab/orca/workspaces/EvolveLoop/seagrass/docs/v6/M00/incident-analysis-delivery-blocked.md)**
   - Diagnóstico forense com queries do `.evolveloop/state.db` explicando exatamente por que o sistema travava em `BLOCKED` e `adapter:EXIT_NONZERO`.
2. **[Inventário Arquitetural Completo](file:///home/gaab/orca/workspaces/EvolveLoop/seagrass/docs/v6/M00/architectural-inventory.md)**
   - Mapeamento detalhado dos 579 arquivos do orquestrador, 25 skills canónicas e interfaces de entrada.
3. **[Mapa de Ownership dos Subsistemas](file:///home/gaab/orca/workspaces/EvolveLoop/seagrass/docs/v6/M00/subsystem-ownership-map.md)**
   - Definição do dono único de escrita para cada tabela, estado e invariante, eliminando split-brain.
4. **[Matriz de Rastreabilidade e Classificação](file:///home/gaab/orca/workspaces/EvolveLoop/seagrass/docs/v6/M00/v6-requirements-traceability-matrix.md)**
   - Classificação formal dos componentes em *Keep, Consolidate, Refactor, Replace, Extend, Remove*.
5. **[Baseline de Qualidade, Performance, Custos e UX](file:///home/gaab/orca/workspaces/EvolveLoop/seagrass/docs/v6/M00/quality-performance-baseline.md)**
   - Registro de 173 testes automatizados passando (100%), tempos de resposta do SQLite WAL e fraquezas de UX.
6. **[Relatório de Riscos e Dívidas Técnicas](file:///home/gaab/orca/workspaces/EvolveLoop/seagrass/docs/v6/M00/technical-debt-and-risk-register.md)**
   - Mapeamento das dívidas críticas (acoplamento de CLI externa, isolamento Bubblewrap em dev) e plano de mitigação.
7. **Architecture Decision Records (ADRs):**
   - **[ADR-001: Runtime Nativo vs CLI Harness](file:///home/gaab/orca/workspaces/EvolveLoop/seagrass/docs/v6/M00/adr/ADR-001-native-runtime-vs-cli-harness.md)**: Substituição do modelo frágil de subprocessos externos por chamadas HTTP in-process.
   - **[ADR-002: Deterministic Core e Single Ownership](file:///home/gaab/orca/workspaces/EvolveLoop/seagrass/docs/v6/M00/adr/ADR-002-deterministic-core-single-ownership.md)**: Separação estrita entre persistência determinística e raciocínio de IA.
8. **[Roadmap de Implementação V6](file:///home/gaab/orca/workspaces/EvolveLoop/seagrass/docs/v6/M00/implementation-roadmap.md)**
   - Planeamento sequenciado das fases V6 orientado por critérios de saída comprovados no mundo real.
