# ADR-002: Deterministic Core e Single Ownership de Estado

**Status:** Aprovado para V6  
**Data:** 24 de novembro de 2026  
**Contexto:** Meta M00 — Auditoria Arquitetural  

---

## 1. Contexto do Problema

Durante a evolução do EvolveLoop, observou-se a proliferação de máquinas de estado concorrentes (MSO, Attempt Lifecycle, Session State, Delivery Status, Task Graph). Em certos momentos, a MSO marcava uma sessão como `BLOCKED` enquanto o processo ainda estava rodando, ou a TUI exibia diffs do workspace como falha de entrega sem conexão direta com o objetivo do contrato.

Isso violava o princípio de previsibilidade e tornava o diagnóstico de falhas excessivamente complexo.

---

## 2. Decisão Arquitetural

1. **Separação Rígida entre Core Determinístico e Agência Adaptativa:**
   - O Core (StateDB SQLite, Evidence Bus, Verifier, Policy Engine) é 100% determinístico e opera sem dependência de LLM.
   - A Agência (raciocínio, geração de código, decomposição) opera dentro do espaço delimitado pelo Core.
2. **Single Ownership:**
   - Toda tabela e campo de estado possui um único subsistema com permissão de escrita.
   - A TUI e a CLI são estritamente *Views* (projeções somente leitura) do estado armazenado no SQLite WAL.
3. **Regra de Ouro de Verificação Mantida:**
   - O veredito de uma entrega (`PASS` ou `FAIL`) é exclusivamente computado pela presença de registros brutos de verificação (`VerificationRecords`) no disco com código de saída 0. Nenhuma declaração em linguagem natural do modelo é aceita como prova de conclusão.

---

## 3. Consequências

- Eliminação de divergências de estado e "split-brain" entre a interface visual e o banco de dados.
- O diagnóstico de qualquer bloqueio pode ser inspecionado com uma simples query SQL no `.evolveloop/state.db`.
