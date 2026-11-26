# EvolveLoop V5.1 — M09B Governança Completa, Evidence Bus e Delivery Gate

**Status:** PASS  
**Data:** 2026-11-24  
**Testes:** `npm run test:m09b` (8 passed)

## 1. Princípios e Arquitetura Implementada

1. **Evidence Bus Unificado (`EvidenceBus`):**
   - Tipagem canônica de evidência em 5 níveis formais:
     - `L0_CLAIM`: Alegações textuais puras de agentes (insuficientes para aprovação técnica).
     - `L1_LOGS`: Saídas e logs de terminal com redação sanitizada de segredos.
     - `L2_EXEC_EXIT`: Execuções de comandos de verificação (`vitest`, `tsc`, `lint`) com exit code 0.
     - `L3_DIFF_ARTIFACT`: Diffs do git e artefatos verificados no disco.
     - `L4_OPERATOR_SIGN`: Assinatura ou revisão formal de operador humano.
   - Redação automática e proativa de tokens (`Bearer`), chaves de API (`sk-...`, `ghp_...`) e parâmetros de credenciais em qualquer evidência inserida no barramento.

2. **Hierarchical Budget Guard (`BudgetGuard`):**
   - Proteção estrita contra loops infinitos de agentes e estouro de recursos financeiros ou computacionais.
   - Monitoramento de chamadas de ferramentas (`max_tool_invocations`), tokens (`max_tokens`), custo estimado (`max_cost_usd`) e tempo de execução (`max_duration_ms`).
   - Bloqueio imediato (`fail-closed`) ao atingir qualquer um dos limites configurados.

3. **Delivery Gate Baseado em Provas (`DeliveryGate`):**
   - O veredito de conclusão de uma tarefa é estritamente condicionado à satisfação dos critérios com evidências de nível igual ou superior ao exigido (`required_evidence_level`).
   - Alegações verbais sem evidência associada são rejeitadas com `blocking_reasons` detalhadas.
   - Suporte a exceções formais aprovadas exclusivamente por operadores humanos (`EXCEPTION_APPROVED`), exigindo identificação do aprovador e justificativa auditada.

## 2. Componentes Entregues

- `orchestrator/src/v3/governance-complete/types.ts`: Definições de evidência, budgets e delivery.
- `orchestrator/src/v3/governance-complete/evidence-bus.ts`: Implementação do Evidence Bus com redação e cálculo de evidência máxima.
- `orchestrator/src/v3/governance-complete/budget-guard.ts`: `BudgetGuard` hierárquico com fail-closed.
- `orchestrator/src/v3/governance-complete/delivery-gate.ts`: `DeliveryGate` com verificação de critérios e exceções.
- `orchestrator/src/v3/governance-complete/index.ts`: Re-exportação limpa.
- `orchestrator/tests/unit/v51-m09b-governance-complete.test.ts`: Suite de 8 testes unitários cobrindo o barramento, guardas e gates.
