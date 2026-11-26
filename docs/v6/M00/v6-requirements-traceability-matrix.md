# Matriz de Rastreabilidade de Requisitos V6 e Classificação Técnica (M00)

**Classificações Oficiais:**
- **Keep:** Implementado, estável, com cobertura de testes e mantido como está.
- **Consolidate:** Funcionalidade duplicada ou dispersa em múltiplos módulos; unificar em um ponto canônico.
- **Refactor:** Contrato correto, mas implementação necessita ajustes de robustez, desacoplamento ou simplificação.
- **Replace:** Abordagem técnica atual comprovadamente falha ou inadequada; substituir por nova arquitetura.
- **Extend:** Fundação sólida presente, mas necessita de novas capacidades mandatórias para atender à V6.
- **Remove:** Código legado, código morto ou arquitetura depreciada a ser deletada.

---

## 1. Matriz de Requisitos por Domínio V6

| Seção / Domínio V6 | Requisito Principal | Componente Atual (V5.1) | Classificação | Justificativa / Destino |
|---|---|---|---|---|
| **7. CORE** | Deterministic Core & Invariantes de Estado | `persistence-min/`, `state.db` | **Keep / Consolidate** | SQLite WAL e schema robusto já implementados na M08A/M09B. Consolidar tabelas legadas. |
| **8. RUNTIME** | Operação sem dependência de CLI externa | `circuit/`, `cursor-adapter.ts` | **Replace** | **Causa raiz dos travamentos.** Substituir invocação frágil de `cursor-agent` por Kernel nativo HTTP. |
| **8. RUNTIME** | Lifecycle de Attempts, checkpoint e recovery | `agent-runtime/`, `continuity-handoff/` | **Extend** | Adicionar checkpoint de passos intermediários e streaming de eventos. |
| **9. PLANNING** | Execução adaptativa e decomposição DAG | `v3/goal-contract/`, `.cursor/skills/planner` | **Extend** | Integrar planner ao Execution Kernel com DAG dinâmica. |
| **10. AGENT** | Especialização em papéis PDA e colaboração | `skills/` (25 skills canónicas) | **Keep** | As 25 skills cobrem 100% dos papéis (Plan, Exec, Gate, Explore, Critic, Librarian). |
| **11. CONTEXT** | Context Engineering, compressão e cache | `brevity-caveman.ts`, `prompt-cache-http.ts` | **Consolidate** | Unificar módulos isolados de V2.2 em um ContextPacker canônico no runtime nativo. |
| **12. MEMORY** | Memória episódica de sessão e Wiki | `knowledge/`, `wiki-mem`, `WIKI_ROOT` | **Keep** | Vault KarpathyWiki e hooks funcionais preservados e testados. |
| **13. EFFICIENCY** | Token Economy e orçamentos rígidos | `token_ledger` em `persistence-min/` | **Extend** | Implementar enforcement de corte de tokens em tempo de streaming. |
| **14. MODEL** | Multi-provider agnóstico (Ollama / FreeLLMAPI) | `adapters/drivers/cli-process.ts` | **Refactor** | Mudar de chamada CLI para cliente HTTP nativo com retries exponenciais. |
| **15. CAPABILITY** | Unified Capability Fabric e Tool Broker | `tool-broker/`, `mcp-runtime/` | **Keep** | Redaction de segredos e autorização de tools aprovados no gate M06. |
| **16. UX** | TUI transparente e status honesto | `cli/tui/`, `cli/evolve.ts` | **Refactor** | Remover bloqueios automáticos falsos por erro de CLI; exibir progresso real de passos. |
| **18. VERIFICATION**| Verificação honesta L0–L4 e Evidence Bus | `governance-complete/evidence-bus.ts` | **Keep** | Regra `adapter ok ≠ PASS` é o coração da governança honesta e deve ser mantida. |
| **20. OBSERVABILITY**| Failure Observatory e taxonomia de falhas | `failure-analyst`, `decision-log.ts` | **Consolidate** | Centralizar logs de decisão e telemetria de falhas no Event Journal. |
| **21. SECURITY** | Least authority e sandbox sob demanda | `execution-runner/runner.ts`, `bwrap` | **Refactor** | Permitir desativar Bubblewrap em ambiente de desenvolvimento local (`bwrap OFF`). |
| **Legado V2.2** | Fixtures de benchmark antigas | `orchestrator/src/v22/` | **Remove** | 1.800 linhas de código legado que não participam do ciclo ativo do produto. |

---

## 2. Sumário da Distribuição

- **Keep:** 5 subsistemas (Persistência WAL, 25 Skills, KnowledgeBackend, ToolBroker, EvidenceBus).
- **Consolidate:** 3 subsistemas (Governança duplicada, Context Packer, Failure Logging).
- **Refactor:** 3 subsistemas (Model HTTP Client, TUI Status/UX, Sandbox Bwrap flexível).
- **Replace:** 1 subsistema crítico (**Harness de CLI Externa**).
- **Extend:** 3 subsistemas (Agent Runtime nativo, DAG adaptativa, Token streaming).
- **Remove:** 1 diretório legado (`v22/`).
