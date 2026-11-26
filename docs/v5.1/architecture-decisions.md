# EvolveLoop V5.1 — Architecture Decisions (M00)

**Status:** decisões formais do inventário M00 (2026-11-22; auditoria path TIMEOUT 2026-11-24)  
**Precedência:** código verificado > este doc; conflitos → GAP ou ADR de alteração.  
**Path audit:** [execution-path-audit.md](./execution-path-audit.md) · [sequence-incident.md](./sequence-incident.md)

---

## ADR-V51-001 — CLI própria é o produto; vendors são adapters

**Decisão:** A interface obrigatória é `evolve` (CLI + TUI embutida). Cursor, Claude Code, Codex, Antigravity e futuros agentes **não** são requisito de instalação nem runtime padrão.

**Consequências:** Discovery ≠ authorization; `EVOLVELOOP_HARNESS_CONSENT` permanece fail-closed. Ausência de vendor degrada só capabilities que dependem dele.

---

## ADR-V51-002 — Fonte canónica de Work / Task / Attempt

**Decisão:** `StateDb` (`orchestrator/src/v3/state-db`) é a fonte canónica de identidade e estado durável de Work, Task, Attempt, events e evidence rows. GoalContract + TaskGraph + WorkLedger são stores satélite com papéis específicos (critérios, plano, ledger), não autoridades concorrentes de lifecycle.

**Consequências:** Não reintroduzir `PersistentWorkRuntime` V5 sem ligar exclusivamente a StateDb e invariantes de bind. Criação multi-store exige intenção/commit ou transação (M01/M08).

---

## ADR-V51-003 — Plano canónico = TaskGraph (+ Capability IR como IR de execução)

**Decisão:** O plano de produto (dependências de Task) é o **TaskGraph**. Capability IR / Execution Engine permanece como representação de execução de capabilities/jobs, não como segundo grafo de Work.

**Consequências:** Tradução formal TaskGraph → IR quando necessário; proibido dois grafos divergentes sem ponte versionada.

---

## ADR-V51-004 — Scheduler canónico

**Decisão:** `v3/parallel` (`scheduleReadyTasks` / `listReadyTasks`) é o scheduler de Tasks prontas a conservar. Schedulers V5 (`agent-orchestration`) permanecem **retired**. Políticas de prioridade/budget aplicam-se via budget/ops antes do dispatch.

**Consequências:** Novos schedulers só via ADR; adapters não agendam Work por conta própria.

---

## ADR-V51-005 — Core vs provider/adapter

| No Core | Fora do Core (provider/adapter) |
|---|---|
| CLI, StateDb, Coordinator, TaskGraph, GoalContract, Agent Registry, Approvals/Policy, Continuity, deterministic tool implementations sob broker | Harness CLIs, MCP servers, Model HTTP backends, host-specific skill exporters |

**Decisão:** Model inference e MCP invoke são providers; Agent Runtime nativo (M05) é Core.

---

## ADR-V51-006 — Tools: Broker sobre deterministic providers

**Decisão:** Não recriar stubs `shell.exec` / `fs.read` paralelos. Tool Broker (M06) expõe `providers/deterministic/*` (+ MCP) com schema, policy e audit únicos.

---

## ADR-V51-007 — Model catalog chama ModelProvider reais

**Decisão:** `model-catalog` descreve; `model-providers` (Ollama, FreeLLMAPI, …) invocam. Registry V5 retirado. Health/ready só após probe real.

---

## ADR-V51-008 — Skills portáveis

**Decisão:** Fonte canónica futura: `skills/` no repo (M04). `.cursor/skills` permanece compat/export até migração completa. Formato: pacote com `SKILL.md` + manifest portável (não `cursor-skill` como identidade).

---

## ADR-V51-009 — Contrato de adapters externos

**Decisão:** Adapters implementam o Runtime/Executor contract da spec §4.4 com capabilities declaradas por operação (`pause` ≠ `cancel`). Protocolo: driver registry atual (`AgentAdapterDriver`) versionado; evolução sem alias semântico.

---

## ADR-V51-010 — Compatibilidade e retirement V5

**Decisão:** Módulos V5 já apagados na working tree (`work-runtime`, `tool-registry`, `model-registry`, `agent-studio`, `governance` V5, `verification` V5, `experience`, `extensions`, docs/`docs/v5`) permanecem **retired**. Reintrodução só com implementação real + testes + honesty de capability. Docs V4.x permanecem até M10 atualizar help/UX.

**Janela de compat:** fluxos V4.3 CLI/TUI preservados; paths `.evolveloop/` preservados.

---

## ADR-V51-011 — Node ≥ 22.5.0

**Decisão:** `engines.node = >=22.5.0` por dependência de `node:sqlite` em StateDb. CI usa Node 22 + `npm run build` antes dos testes que consomem `dist/`.

---

## ADR-V51-012 — Execução síncrona versus assíncrona

**Contexto:** O kick `startAuthorizedExecution` faz um único `await adapter.invoke({ timeout_ms: 600_000 })` no processo da TUI/CLI. O incidente `mso-f8e5e8a8-…` ficou ~600s em `WAITING_AGENTS` e terminou `BLOCKED`/`TIMEOUT` — sem heartbeat, sem Attempts reutilizáveis, sem retoma.

**Decisão:**

1. **Curto / determinístico / circuit offline:** execução **síncrona** via `ExecutionRunner` (como hoje) é aceitável.  
2. **Delegação agêntica longa (harness ou Agent Runtime nativo):** modelo **assíncrono** — Session MSO avança para `WAITING_AGENTS`, o processo UI **não** segura o await de minutos; Attempt corre sob supervisor com timeout/heartbeat próprios.  
3. O path síncrono de 600s no shell permanece **compatibilidade transitória** até M03/M07 entregarem o supervisor assíncrono; não é a arquitetura-alvo.

**Consequências:** TUI deve observar Session/Attempt (poll/events), não bloquear o event loop de UX no invoke longo. Cancel operador mapeia para kill de Attempt, não só “sair do await”.

---

## ADR-V51-013 — Decomposição, checkpoint, recovery e isolamento de workspace

**Contexto:** Spec M00 exige ADR explícito; incidente mostrou missão monolítica + tree dirty + Session presa em WAITING sem reconciler.

**Decisão:**

| Tema | Norma |
|---|---|
| **Decomposição** | Goal Contract → TaskGraph (Tasks) → **Attempts** (1..N por Task). Proibido tratar M00–M11 como um único Attempt. Scheduler (`v3/parallel`) escolhe Tasks ready; não recria Work por retry. |
| **Checkpoint** | Cada Attempt persiste: prompt path, stdio file offsets, last heartbeat, exit/signal, evidence refs. Stdio file-backed é obrigatório para Attempts longos (alinhar circuit path ao padrão CliProcess). |
| **Recovery** | Session `BLOCKED`/`WAITING` stale → `RECOVERING` via reconciler (M08). Distinguir reason classes: consent ≠ timeout ≠ adapter_down ≠ policy. Handoff package verificável para outro Executor. |
| **Isolamento workspace** | Mutações de Attempt ficam no `workspace_path` autorizado; path escape bloqueado pelo ExecutionRunner; OS sandbox (bwrap) fail-closed quando pedido. **Dirty tree:** detectar antes de delegar (aviso ou gate configurável) — não silenciar. Worktrees/isolation profiles (sandbox agent-workspace) para Attempts que não devem misturar com working tree do operador. |
| **TIMEOUT** | Timeout de Attempt → Attempt `TIMED_OUT` + kill tree; Session **não** usa `BLOCKED` genérico sem reason class; retry = novo Attempt, mesmo Work/Task. |

**Fora de escopo deste ADR:** implementar o reconciler (M08) ou Agent Runtime (M05) — só a norma.

---

## Contratos de alto nível (resumo)

| Conceito | Contrato |
|---|---|
| Agent | Identidade em Agent Registry (papel, permissões, delegation) |
| Agent Runtime | Loop nativo Core (M05) — ainda GAP; vendors não são requisito (ADR-V51-001) |
| Executor | Driver/runtime que realiza Attempt (`AgentAdapterDriver` / circuit adapter / futuro native) |
| Model Provider | `v3/model-providers` invoke/health |
| Skill | Pacote portável (M04); `.cursor/skills` = export/compat |
| Tool | Schema + policy + broker invoke sobre deterministic providers |
| MCP Server | Transporte + tools via MCP Runtime (M06) — hoje só config |
