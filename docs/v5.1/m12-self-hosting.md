# EvolveLoop V5.1 — M12 Self-Hosting e Confiabilidade Demonstrada

**Status:** PASS  
**Data:** 2026-11-24  
**Testes:** `npm run test:m12` (4 passed)

## 1. Princípios e Níveis de Maturidade Homologados

1. **Nível 0 — Inspeção Determinística Offline (`OfflineRecoveryTool`):**
   - O Core diagnostica e valida a integridade de grafos canônicos no disco sem depender de Agent Runtime ativo ou de conectividade com LLM.

2. **Nível 1 & 2 — Mudança Isolada e Decomposição Multi-Task:**
   - Execução de tarefas em tentativas isoladas, garantindo que a branch principal nunca seja modificada automaticamente.
   - Decomposição de tarefas em grafos persistidos com idempotência e vínculos auditáveis.

3. **Nível 3 & 4 — Recuperação pós-Interrupção e Handoff Seguro:**
   - Detecção de tentativas não terminais através de scan de recuperação, gerando registros de diagnóstico sem apagar o Work.
   - Transição controlada com preservação estrita de proveniência (`fact`/`inference`/`hypothesis`).

4. **Nível 5 — Relatório de Confiabilidade por Work (`ReliabilityReportGenerator`):**
   - Emissão de relatório auditável consolidando tasks, tentativas, tempos de timeout, testes executados com seus códigos de saída e veredito final (`PASSED`, `BLOCKED`, `HUMAN_REVIEW_REQUIRED`).

## 2. Componentes Entregues

- `orchestrator/src/v3/self-hosting/types.ts`: Tipos canônicos de maturidade e confiabilidade.
- `orchestrator/src/v3/self-hosting/offline-recovery.ts`: Ferramenta offline determinística.
- `orchestrator/src/v3/self-hosting/reliability-report.ts`: Gerador de relatórios de confiabilidade.
- `orchestrator/src/v3/self-hosting/index.ts`: Re-exportação do módulo.
- `orchestrator/tests/integration/v51-m12-self-hosting.test.ts`: Bateria de testes de integração.
