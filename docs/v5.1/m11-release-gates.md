# EvolveLoop V5.1 — M11 Integração Ponta a Ponta e Release Gates

**Status:** PASS  
**Data:** 2026-11-24  
**Testes:** `npm run test:m11` (9 passed)

## 1. Relatório de Homologação dos Cenários de Release

1. **Cenário 1 — Instalação Mínima Autônoma:**
   - Inicialização e verificação de ambiente (`discoverEnvironment`) sem requerer CLIs de agentes externos ou providers LLM remotos. `core_ok: true`.

2. **Cenário 2 — Falha Explícita sem Model Provider:**
   - Solicitação de inferência sem provider vinculado falha com código auditável `NO_MODEL_OR_EXECUTOR_AVAILABLE`, sem travar processo e sem falsear conclusão.

3. **Cenário 3 — Runtime Nativo com Governança e Policy Engine:**
   - Loop agêntico autônomo executa com sucesso sob autoridade estrita, auditando chamadas e limitando iterações.

4. **Cenários 4 & 5 — Governança de Adapters Externos (Presença ≠ Consentimento):**
   - Binário presente no host inicia exclusivamente no estado `discovered`. Execução é bloqueada como `fail-closed` até emissão explícita de consentimento por workspace.

5. **Cenário 6 — Continuidade e Recuperação Pós-Falha:**
   - Falha ou timeout de Attempt preserva a identidade e o estado do Work. O `RecoveryManager` realiza scan e cria sucessores sem corrupção de dados.

6. **Cenário 7 — Skills Portáveis:**
   - 25 pacotes de skills canônicos em `skills/` descobertos e validados dinamicamente sem modificação no código Core.

7. **Cenário 8 — Segurança Negativa e Controle de Acesso:**
   - Tentativa de ampliação de grants no handoff é interceptada e bloqueada pelo `HandoffPackageBuilder`.

8. **Cenário 9 — Verificação de Entrega Baseada em Evidências:**
   - O `DeliveryGate` rejeita alegações verbais (`L0_CLAIM`) e exige provas técnicas comprovadas de terminal (`L2_EXEC_EXIT` ou `L3_DIFF_ARTIFACT`).

9. **Cenário 10 — Recuperação Manual em Desastre:**
   - Geração de pacote e relatório legível em Markdown para inspeção e retomada por operadores humanos.

## 2. Componentes Entregues

- `orchestrator/tests/integration/v51-m11-release-gates.test.ts`: Bateria de testes de integração e release gates.
- Script de teste `"test:m11"` integrado ao `package.json`.
