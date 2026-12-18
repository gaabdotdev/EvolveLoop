# EvolveLoop V6.5 — Arquitectura

**Branch:** `feat/v6.5-conversational-dev`  
**Base:** V6.4 Recovery Reliability (`9a0282b`)  
**Princípio:** camada conversacional **acima** do motor V6.4; zero segundo ExecutionEngine.

---

## 1. Visão

```text
┌─────────────────────────────────────────────────────────────┐
│  CLI / Ink TUI  (CHAT | BUILD selector + live dashboard)    │
└───────────────┬─────────────────────────────┬───────────────┘
                │                             │
        ┌───────▼───────┐             ┌───────▼───────┐
        │ Chat Runtime  │◄──events───►│ Build Runtime │
        │ (read + brief)│             │ (authorized)  │
        └───────┬───────┘             └───────┬───────┘
                │                             │
        ┌───────▼─────────────────────────────▼───────┐
        │              Mode Controller                 │
        │  interaction: CHAT|BUILD                     │
        │  execution: IDLE|PLANNING|RUNNING|…          │
        └───────┬─────────────────────────────┬───────┘
                │                             │
     ┌──────────▼──────────┐       ┌──────────▼──────────┐
     │ Build Brief Store   │       │ Project Context     │
     │ (versioned JSON)    │       │ Engine (provenanced)│
     └──────────┬──────────┘       └──────────┬──────────┘
                │                             │
                └──────────┬──────────────────┘
                           │
              ┌────────────▼────────────┐
              │ Autonomy Policy Gate    │
              │ SUPERVISED|AUTONOMOUS|  │
              │ UNRESTRICTED → Authority│
              └────────────┬────────────┘
                           │
         ┌─────────────────▼──────────────────┐
         │  V6.4 motor (inalterado no contrato)│
         │  startAuthorizedExecution          │
         │  closed-loop / specialists / Docker│
         │  lifecycle run-controls / evidence │
         └────────────────────────────────────┘
```

---

## 2. Dimensões de estado (separadas)

| Dimensão | Valores | Dono |
|---|---|---|
| Interacção | `CHAT`, `BUILD` | Mode Controller |
| Execução | `IDLE`, `PLANNING`, `RUNNING`, `VERIFYING`, `BLOCKED`, `PAUSING`, `PAUSED`, `RESUMING`, `COMPLETED`, `FAILED`, `STOPPING`, `STOPPED` | Mode Controller (espelha lifecycle real) |

Invariantes:

- `CHAT` **não** implica `IDLE` (execução pode correr em background).
- Entrar em `BUILD` **não** inicia execução sem Brief válido + intenção.
- Mode Controller **não** implementa Scheduler nem ExecutionEngine.

---

## 3. Componentes

### 3.1 Mode Controller (`orchestrator/src/v65/mode-controller.ts`)

- Valida `request_mode_transition`.
- Exige objectivo, contexto mínimo, decisões críticas resolvidas (ou `force` com perfil adequado).
- Persiste modo em `.evolveloop/v65/session.json`.
- Emite eventos `MODE_CHANGED`, `BUILD_HANDOFF_*`.
- Handoff: congela versão do Brief → Build Runtime.

### 3.2 Chat Runtime

- Conversa via provider activo (mesmo registry V6.1/V6.4).
- Tools: leitura (`filesystem.read`, `git.status`, project context query), `update_build_brief`, `request_mode_transition`.
- Authority em Chat: **sem** `allowWrite` / `allowShell` por omissão.
- Não chama `startAuthorizedExecution`.

### 3.3 Build Runtime

- Consome Brief congelado + Project Context snapshot.
- Delega a `startAuthorizedExecution` / settle / repair.
- Controlos: pause/resume/stop via `lifecycle/run-controls` + journey pause.
- Regista `brief_version` na execução.

### 3.4 Build Brief

- Schema `evolveloop.io/v6.5/build-brief@1`.
- Versionamento incremental; histórico append-only.
- Campos: project, objective, scope, requirements, architecture, technologies, constraints, decisions (provisional|confirmed), acceptance, verification, risks, outstanding_questions, references, provenance.
- Congelamento: cópia imutável `briefs/frozen/<execution_id>.json`.

### 3.5 Project Context Engine

- Store em `.evolveloop/v65/project-context.json` (+ evidence index).
- Cada facto tem `provenance`: `user_declared` | `decision_approved` | `repo_extracted` | `agent_claim` | `evidence_validated`.
- `agent_claim` **nunca** promove a facto sem evidência.
- LEARN: actualiza após `VERIFIED`/`ACCEPTED`.

### 3.6 Autonomy Profiles

| Perfil | Comportamento |
|---|---|
| SUPERVISED | Aprovações em mutações e handoff Build |
| AUTONOMOUS (default) | Planeia/executa/recupera dentro da Authority; intervém em BLOCKED/política |
| UNRESTRICTED | Menos interrupções; **não** remove isolation/Docker/credenciais |

Perfis só **restringem** ou **pedem confirm**; nunca alargam `CapabilityAuthority` além do configurado pelo operador.

### 3.7 Session Continuity

- Sessão V6.5: mensagens chat, modo, brief head, execution ids, checkpoints.
- Restore: reconcilia StateDb MSO + process sessions + containers (quando aplicável).
- Não declara resume antes de consistência.

### 3.8 Evidence Center

| Status | Significado |
|---|---|
| COMPLETED | Agente reportou fim |
| VERIFIED | Evidência suficiente no validador |
| ACCEPTED | Critérios de aceitação comprovados |

API de consulta por tarefa/execução; reutiliza validator V6.4.

### 3.9 Eventos V6.5

Log dedicado JSONL `.evolveloop/v65/events.jsonl` (não alarga o `EventType` fechado do IR sem necessidade). Tipos: `MODE_CHANGED`, `BUILD_BRIEF_*`, `BUILD_*`, `TASK_*`, `WORKER_*`, `EVIDENCE_*`, `RECOVERY_*`, `SESSION_RESTORED`, `BUDGET_*`.

### 3.10 Smart Routing

- Complexity assessment → matching de modelo (registry existente).
- Budgets: task / worker / execution / retry.
- Token tracking: distingue `reported` vs `estimated` (já no footer telemetry).
- Preferir tools determinísticas quando baste.

---

## 4. Fluxo DISCUSS → SPECIFY → BUILD → VERIFY → LEARN

```mermaid
sequenceDiagram
  participant U as User
  participant C as ChatRuntime
  participant M as ModeController
  participant B as BuildBrief
  participant P as ProjectContext
  participant R as BuildRuntime
  participant E as V64 Engine
  participant V as EvidenceCenter

  U->>C: discuss
  C->>B: update brief (incremental)
  C->>P: query / provisional notes
  C->>M: request_mode_transition(BUILD)
  M->>B: validate + freeze version
  M->>R: handoff(frozen_brief)
  R->>E: startAuthorizedExecution
  E->>V: verify / repair loop
  V->>P: LEARN (evidence_validated only)
  U->>M: switch CHAT (exec may continue)
```

---

## 5. Persistência

```text
<workspace>/.evolveloop/v65/
  session.json           # modo, autonomy, execution_state, ids
  chat/
    messages.jsonl
  briefs/
    head.json
    history/<n>.json
    frozen/<execution_id>.json
  project-context.json
  evidence-index.json
  events.jsonl
  budgets.json
```

StateDb / MSO / process-sessions / execution-events **permanecem** as fontes de verdade da execução.

---

## 6. CLI (adaptação às convenções)

| Comando | Papel |
|---|---|
| `evolve` | TUI; mostra modo CHAT/BUILD |
| `evolve chat` | força modo CHAT / sessão conversa |
| `evolve build` | handoff / arranque Build se Brief válido |
| `evolve mode chat\|build\|show` | Mode Controller (**não** substitui `simple\|advanced` — esse fica em `evolve experience` alias ou mantém-se `evolve mode simple` com desambiguação) |
| `evolve status` | estado interacção + execução |
| `evolve sessions` / `resume` | continuidade |
| `evolve pause\|resume\|stop` | Build Control → lifecycle real |
| `evolve inspect` / `evidence` | Evidence Center |
| `evolve config` | autonomy profile + prefs |

**Decisão de desambiguação:** `evolve mode` hoje = experience simple/advanced. V6.5 introduz:

- `evolve interaction chat|build|show` (preferido)
- aliases: `evolve chat`, `evolve build`
- `evolve mode chat|build` aceite quando o argumento é chat/build; `simple|advanced` continua experience.

---

## 7. Decisões técnicas

1. **Camada `src/v65/`** isolada; importa V6.4, não o contrário (excepto wiring CLI/TUI).
2. **Não** duplicar closed-loop / recovery / specialists.
3. Build Brief **complementa** Goal Contract: handoff pode materializar/actualizar Goal Contract a partir do Brief.
4. Eventos V6.5 em JSONL próprio para não partir `EventType` do IR.
5. Chat tools passam por Authority fail-closed.

---

## 8. Riscos e mitigações

| Risco | Mitigação |
|---|---|
| Confundir experience mode com interaction mode | Desambiguação explícita + docs |
| Chat mutar ficheiros | Authority sem write/shell no Chat |
| Brief ambíguo → Build | Gate de outstanding_questions críticas |
| Resume falso | Reconciliation obrigatória antes de `RESUMING→RUNNING` |
| Regressão V6.4 | Gate H: suíte unitária intacta |
