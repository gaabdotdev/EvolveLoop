# EvolveLoop V6.5 — Estado Inicial (FASE 0)

**Data UTC:** 2026-12-18T13:13Z  
**Worktree de trabalho:** `/home/gaab/Documentos/evolveloop-v6.5`  
**Branch:** `feat/v6.5-conversational-dev`  
**Baseline escolhida:** `9a0282b14da0b2f996fc1d7da23e10c51bfca028` (`test/v6.4-real-project-benchmarks`)  
**Node:** `v22.15.0`  
**Wiki grounding:** scout/search degradados (`ollama_unavailable` / embedder ausente) → `GAP: no_hits`. Código prevalece.

---

## 1. Inventário de checkouts observados

| Path | Branch | HEAD | Notas |
|---|---|---|---|
| `/home/gaab/Documentos/EvolveLoop` | `feat/v6.3-live-execution` | `5ba27d6` | Dirty: telemetria TUI/live-execution **não commitada**. Preservada; **não** usada como base. |
| `/home/gaab/Documentos/evolveloop-v6.4` | `feat/v6.4-autonomous-specialist-orchestration` | `18ab947` | Entrega V6.4 (closed-loop + specialists). Sem Recovery Reliability. |
| `/home/gaab/Documentos/evolveloop-v6.4-benchmarks` | `test/v6.4-real-project-benchmarks` | `9a0282b` | Tip mais avançado: Recovery Reliability **PASSED**. Dirty local em baseline V22 + `v35-op-e2e.json` (preservado). |
| `/home/gaab/Documentos/evolveloop-v6.5` | `feat/v6.5-conversational-dev` | `9a0282b` | Worktree novo criado nesta missão a partir do tip V6.4 RR. |
| `main` | `main` | `2cae282` | **Não alterada.** |

`main` e as árvores dirty externas não foram modificadas.

---

## 2. Porque esta baseline

1. Relatório pedido existe: `docs/v6/V6.4/RECOVERY-RELIABILITY-REPORT.md` → `V6.4 RECOVERY RELIABILITY: PASSED`.
2. Contém commits de recovery/Docker evidence (`5c73bb5`, `258be79`, `67b6b12`) **depois** de `18ab947`.
3. A árvore `EvolveLoop` (v6.3 live-execution) está atrás e dirty; usaria capacidades incompletas e misturaria WIP alheio.

Referências históricas do pedido (`53ad059`, B0 `213811`, branch `test/v6.4-real-project-benchmarks`) batem com o relatório RR; o baseline V22 actual está versionado e o histórico `53ad059` preservado.

---

## 3. O que a V6.4 efectivamente entrega (código)

Confirmado por inspeção de ficheiros e `docs/v6/V6.4/STATUS.md`:

| Área | Local | Estado |
|---|---|---|
| Execução autorizada + settle | `v3/evolve-shell/shell-start-execution.ts`, `v3/closed-loop/` | Presente |
| Evidence validator no path autorizado | `settleAuthorizedDelivery` + `runEvidenceValidator` | Presente |
| Tool loop nativo OpenRouter | `v3/closed-loop/tool-loop.ts` + gateway | Presente |
| Specialists (283 / L0–L2) | `v3/specialists/`, `third_party/agency-agents/` | Presente |
| Recovery / no-effect | `v3/closed-loop/repair*.ts` | Presente (RR) |
| Docker evidence sem `--rm` prematuro | RR report + testes | Presente |
| Pause/Resume/Cancel OS | `v3/lifecycle/run-controls.ts` + governance wrapper | Presente |
| Journey pause (persistência) | `cli/tui/journey-pause.ts` | Presente |
| Ink TUI + Command Center | `cli/tui/`, `v3/command-center/` | Presente |
| Experience mode simple/advanced | `cli/mode-surface.ts` | Presente — **≠** CHAT/BUILD |
| Session continuity (IR/jobs) | `session/session-continuity.ts` | Presente — domínio Capability IR |
| Continuity engine (handoff) | `v3/continuity/` | Presente |
| EventBus (Capability IR) | `events/event-bus.ts` + `EventType` fechado | Presente |
| Execution event log | `v3/command-center/execution-events.ts` | Presente |
| Goal Contract | `v3/goal-contract/` | Presente (base natural do Build Brief) |
| CapabilityAuthority | `authority/capability-authority.ts` | Presente |
| Token economy / budgets | `v3/token-economy/`, `v3/budget/` | Presente |
| Provider registry / backends | `v3/backends/` | Cursor, Antigravity, OpenRouter |

### Ausente na baseline (objectivo V6.5)

- Mode Controller CHAT ↔ BUILD (dimensão de interação)
- Chat Runtime conversacional com ferramentas de handoff
- Build Brief versionado (schema dedicado; Goal Contract não cobre origem/provisório/congelamento por execução da mesma forma)
- Project Context Engine com proveniência (user / approved / repo / agent-unverified / evidence)
- Autonomy Profiles SUPERVISED | AUTONOMOUS | UNRESTRICTED como política central
- Session Continuity conversacional (chat + brief + execução) unificada
- Evidence Center COMPLETED / VERIFIED / ACCEPTED como API de consulta
- Seletor CHAT/BUILD na CLI/TUI
- Smart routing unificado sob budgets de execução conversacional
- Benchmarks reais TaskFlow / StockFlow / DevPulse **não iniciados** no RR (documento explícito)

---

## 4. Build e testes (baseline)

| Comando | Resultado observado nesta missão |
|---|---|
| `npx tsc --noEmit` (em `evolveloop-v6.4-benchmarks/orchestrator`) | exit 0 |
| `npm run build` | exit 0 |
| `npm run test:unit` (em `evolveloop-v6.5/orchestrator`, env limpo) | **1513 passed, 4 failed, 4 skipped** (253 ficheiros, ~64 s) |

### Falhas da suíte baseline (ambiente / baseline — não introduzidas pelo diff V6.5)

1. `silence-experimental-sqlite` — warning SQLite em child process
2. `v0-cli-grill` — `bin/evolve --help` (worktree sem symlink bin instalado?)
3. `v22-p0-baseline` — tokens B0 vs relatório versionado (mesmo tema RR/obsolescência)
4. `v64-docker-evidence` — `ok.blocked === true` (Docker/backend indisponível ou bloqueado no host)

V6.5 unitários (pós-implementação núcleo): **10 passed** (`v65-mode-controller`, `v65-authorized-bridge`).

---

## 5. Protecções aplicadas

- Sem `reset --hard`, sem limpeza indiscriminada.
- Dirty em `EvolveLoop` e `evolveloop-v6.4-benchmarks` preservado.
- `main` intacta.
- Branch dedicada `feat/v6.5-conversational-dev` em worktree isolado.

---

## 6. Pontos de integração previstos (sem inventar)

1. **Build Runtime** → reutilizar `startAuthorizedExecution` / `settleAuthorizedDelivery` (não segundo motor).
2. **Build Control** → `pauseOwnedRuns` / `resumeOwnedRuns` / `cancelOwnedRuns` (+ journey pause).
3. **Evidence** → estender sobre `runEvidenceValidator` + ExecutionEventLog; não duplicar validador.
4. **Specialists** → `composeTeam` / presets existentes (teto 3 always-on).
5. **Authority** → `CapabilityAuthority` + `effectiveAuthority` (modelo não eleva permissões).
6. **Chat tools** → padrão do tool-loop nativo (`request_mode_transition` como ferramenta validada pelo Core).
7. **Persistência** → `.evolveloop/` + StateDb; novos artefactos versionados sob `.evolveloop/v65/`.
8. **TUI** → Ink `App.tsx` fases existentes; acrescentar modo de interação sem substituir a jornada.

---

## 7. Veredicto FASE 0

Baseline V6.4 Recovery Reliability está localizada, compilável e é a base correcta para V6.5.  
CHAT/BUILD, Build Brief, Project Context, Autonomy Profiles e continuidade conversacional **ainda não existem** como produto — a V6.5 deve implementá-los **sobre** o motor V6.4, sem substituí-lo.
