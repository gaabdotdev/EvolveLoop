# EvolveLoop V5.1 — M07 External Adapters Opcionais e Governados

**Status:** PASS  
**Data:** 2026-11-24  
**Testes:** `npm run test:m07` (9 passed)

## 1. Princípios Fundamentais Implementados

1. **Presence is Not Consent (Regra Inviolável):**
   - A presença de binários externos de agentes no host (`cursor-agent`, `claude`, `codex`, `agy`) classifica o adaptador exclusivamente no estado `discovered`.
   - Nenhum adaptador pode ser invocado no estado `discovered` ou `not_installed`.
   - Transição para `ready` requer autorização e consentimento explícito por escopo de workspace através do `ConsentManager`.

2. **Desacoplamento Assíncrono (`AsyncAdapterBridge`):**
   - Elimina os bloqueios síncronos legados de 600 segundos no loop principal da TUI.
   - O disparo de execução de um adaptador gera um registro de execução vinculado ao `attempt_id`.
   - Permite cancelamento cooperativo instantâneo via `bridge.cancelExecution(attemptId)`.

3. **Manifestos Honestos (`CANONICAL_ADAPTER_MANIFESTS`):**
   - Adapters declaram suas reais capacidades e flags de governança.
   - Proibida a simulação de estados fictícios como "pausa nativa" para adaptadores CLI que apenas suportam encerramento de processo (`supports_pause: false`).

## 2. Componentes Entregues

- `orchestrator/src/v3/external-adapters/types.ts`: Estados formais de ciclo de vida (`not_installed`, `discovered`, `configured`, `consented`, `ready`, `degraded`, `blocked`, `disabled`), manifestos e interfaces de execução.
- `orchestrator/src/v3/external-adapters/manifests.ts`: Manifestos padronizados para Cursor, Claude Code, Codex e Antigravity.
- `orchestrator/src/v3/external-adapters/consent.ts`: `ConsentManager` com concessão, auditoria, restrição por workspace e revogação imediata.
- `orchestrator/src/v3/external-adapters/registry.ts`: `ExternalAdapterRegistry` governado com regras fail-closed.
- `orchestrator/src/v3/external-adapters/bridge.ts`: `AsyncAdapterBridge` com integração ao Policy Engine (M09A `authorizeInvoke`).
- `orchestrator/tests/unit/v51-m07-external-adapters.test.ts`: Suite com 9 testes automatizados.
