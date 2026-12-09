# ADR-004: EvolveLoop V6.2 — Zero-Waste Token-Efficient Multi-Agent Orchestration

**Status:** Aceito (V6.2)  
**Data:** 09 de dezembro de 2026  
**Base:** V53 + V6.1 (`ADR-003` Universal Orchestration Backend)  
**Preserva:** `ADR-002` (Deterministic Core & Single Ownership), `ADR-003` (Universal Orchestration Backend), `ADR-V3-0001` (Explicit Provider Execution Modes), `ADR-V3-0008` (CLI Harness Consent)  

---

## 1. Contexto e Auditoria do Baseline

A auditoria do repositório sobre a V6.1 identificou:
- **24 utilitários em `orchestrator/src/v3/token-economy/`** (slicing, symbol-map, prune-retrieved, lazy-tools, prefix-pinning, patch-cache, crystallizer, stdout-filter, node-budget, ledger-aggregate, honest-telemetry), porém desconectados de um gateway único de inferência.
- **`orchestrator/src/v3/sandbox/`** com `SandboxBackend` (`bubblewrap`, `unavailable`) e `SandboxManager`, mas sem backend Docker local.
- **`orchestrator/src/v3/parallel/`** com `BackpressureController`, `scheduler.ts` e `file-ownership-lock.ts`, mas sem `Economic Delegation Gate` nem `Adaptive Stopping Engine`.
- **`orchestrator/src/v3/budget/`** com rollup hierárquico, mas sem `Verification Budget Reserve` protegida nem `Predictive Token Budgeting`.

---

## 2. Decisão Arquitetural

Organizar a V6.2 em **quatro planos** sob propriedade única do EvolveLoop Core (`ADR-002`):

1. **Control Plane (Host / Core):**
   - `GlobalTokenEconomyGateway` obrigatório para toda inferência nativa (`No LLM by default`).
   - `ContextCompiler` por papel com `Progressive Context Expansion` (L0–L3) e `Context Trust & Injection Firewall`.
   - `HierarchicalBudgetPool` com `verification_reserve_ratio` (default 15%), `Predictive Token Budgeting` e reconciliação real.
   - `MultiLayerCacheManager` (L1–L4) com invalidação por hashes de inputs/diff/critérios/ambiente + `ArtifactStore` para troca de referências compactas + `Output Economy`.
   - `DynamicWorkerScheduler` com `Economic Delegation Gate`, `BackpressureController` e `Adaptive Stopping Engine`.
   - `Token Economy Feedback Loop` conservador em modo shadow com governança e rollback.
2. **Inference Plane (Híbrido Local-First):**
   - `HybridModelRouter` + `ModelIntelligenceStore` (local-first via Ollama; escalação auditável para OpenRouter/cloud com evento explícito; seleção por custo por critério aceito e qualidade observada, com guarda de amostra mínima).
   - Preserva distinção entre Model Providers HTTP (`api_runtime`) e Agent Harnesses externos (`cli_harness` — Cursor/Antigravity), cuja observabilidade interna é classificada honestamente (`reported` | `estimated` | `unknown`/`partially_observed`).
3. **Execution Plane (Docker Sandbox):**
   - `DockerSandboxBackend` compatível com `SandboxBackend` (mantendo `bubblewrap` disponível), com execução non-root, `--cap-drop=ALL`, `--security-opt=no-new-privileges`, `--read-only` + `tmpfs`, limites de CPU/RAM/PIDs, `--network none` por padrão, workspace isolado e credenciais mantidas estritamente no host.
   - Fail-closed sem fallback silencioso para execução no host quando Docker é exigido.
4. **Verification Plane (Sempre Obrigatório):**
   - Pipeline determinístico + verificação obrigatória por IA via `GlobalTokenEconomyGateway` usando a reserva de verificação protegida.
   - Verificador em modo read-only, sem acesso à conversa privada do worker, emitindo `VerificationRecord` estruturado vinculado aos hashes de diff, critérios, ambiente e evidências.
   - Evidência objetiva sempre prevalece sobre opinião do modelo.

---

## 3. Consequências e Limitações

- **Positivas:** controle transversal e mensurável de tokens, custo, computação e latência por critério aceito; isolamento real de workers em Docker; eliminação de delegação antieconômica e loops infinitos; proteção contra prompt injection em dados do repositório.
- **Limitações honestas:** chamadas internas de harnesses externos (`cursor`, `antigravity`) continuam opacas quando o CLI não reporta usage; o Docker não substitui Policy Engine nem Capability Authority; métricas de calibração com amostra pequena são marcadas `low_confidence`.
