# EvolveLoop V5.1 — Plano de execução

**Atualizado:** 2026-11-24  
**Regra:** não declarar PASS de meta sem evidência (build/testes/artefato).  
**Escopo recente:** **M03** contratos runtime/executor/capabilities + scheduler Attempt (após M01 + M09A + M08A).

## Status das metas

| Meta | Status | Evidência / notas |
|---|---|---|
| **M00** Auditoria | **PASS (docs + path audit)** | Inventário + ADRs + CSV + dependency + migration; **path** `execution-path-audit.md`, `sequence-incident.md`, `state-transitions.md`, `timeout-cancel-matrix.md`, `persistence-crash-windows.md`; ADR-V51-012/013. StateDb incidente `mso-f8e5e8a8-…` BLOCKED/TIMEOUT verificado. |
| **M01** Estabilização | **PASS** | Relatório `m01-stabilization-report.md`; CI build→test + `blocked_by_environment`; Attempt bind; pause≠cancel; dry-run; criteria honesty; dirty baseline; Work open reconcile; `npm run test:m01` |
| **M09A** Governança base | **PASS** | `governance-foundation/` + hooks adapter real / ExecutionRunner; testes `v51-m09a-governance-foundation.test.ts`; doc `m09a-governance-foundation.md` |
| **M08A** Persistência mínima | **PASS** | `persistence-min/` recovery manager + canonical graph + write reconciler; `v51-m08a-persistence-min.test.ts`; CLI `evolve recovery scan\|diagnose`; doc `m08a-persistence-min.md` |
| **M03** Contratos runtime | **PASS** | `runtime-contracts/` capability + discovery + lifecycle + Attempt scheduler + conformance; `v51-m03-contracts-scheduler.test.ts`; doc `m03-contracts-scheduler.md`; `npm run test:m03` |
| **M02** Ambiente/config | **PASS** | `environment/` discovery + capability report + scoped config/migrate/secrets; doctor anexa matrix; `v51-m02-environment.test.ts`; doc `m02-environment.md`; `npm run test:m02` |
| **M04** Skills portáveis | **PASS** | `skills/` portável com 25 pacotes migrados sem perda; `skills-engine/` (manifest, discovery, engine, export, conformance); CLI `evolve skills [list\|inspect\|validate\|export\|sync-cursor]`; `v51-m04-skills-engine.test.ts`; `m04-skills-engine.md`; `npm run test:m04` |
| **M05** Agent Runtime nativo | **PASS** | `agent-runtime/` (loop autônomo, controls/budget, context assembler, provider binding); `authorizeInvoke` em tool calls; `NO_MODEL_OR_EXECUTOR_AVAILABLE`; `v51-m05-agent-runtime.test.ts`; `m05-agent-runtime.md`; `npm run test:m05` |
| **M06** Tool Broker + MCP | **PASS** | `tool-broker/` (registry determinístico, redaction, path escape check); `mcp-runtime/` (estados honestos configured->connected, consent gate); `v51-m06-tool-broker-mcp.test.ts`; `m06-tool-broker.md`; `npm run test:m06` |
| **M07** Adapters honestos | **PASS** | `external-adapters/` (types, manifests, consent manager, registry, async bridge); Presence is not consent fail-closed; `v51-m07-external-adapters.test.ts`; `m07-external-adapters.md`; `npm run test:m07` |
| **M08B** Continuidade/handoff | **PASS** | `continuity-handoff/` (types, memory manager, handoff package builder, executor transition, export); `v51-m08b-continuity-handoff.test.ts`; `m08b-continuity-handoff.md`; `npm run test:m08b` |
| **M09B** Governança completa | **PASS** | `governance-complete/` (types, evidence bus L0-L4, redaction, budget guard, delivery gate); `v51-m09b-governance-complete.test.ts`; `m09b-governance-complete.md`; `npm run test:m09b` |
| **M10** CLI UX | **PASS** | `src/cli/v51-cli-surface.ts` (`adapters`, `continuity`, `verify`); dual human/json mode; `--dry-run`; `v51-m10-cli-surface.test.ts`; `m10-cli-experience.md`; `npm run test:m10` |
| **M11** E2E release gates | **PASS** | `v51-m11-release-gates.test.ts` (10 scenarios: minimal boot, no provider honest fail, native runtime, adapter consent gate, recovery scan, portable skills, negative security, delivery gate, manual export); `m11-release-gates.md`; `npm run test:m11` |
| **M12** Self-hosting | **PASS** | `self-hosting/` (types, offline recovery, reliability report); Levels 0-5 verified; `v51-m12-self-hosting.test.ts`; `m12-self-hosting.md`; `npm run test:m12` |

## Ordem de execução (fatias)

1. ~~M00 inventário + ADRs + path TIMEOUT~~ **PASS**  
2. ~~M01: Attempt/session, criteria honesty, Work open reconcile, dirty gate, `blocked_by_environment`~~ **PASS** — ver [m01-stabilization-report.md](./m01-stabilization-report.md)  
3. ~~M09A: deny-default policy hook no caminho de invoke~~ **PASS** — ver [m09a-governance-foundation.md](./m09a-governance-foundation.md)  
4. ~~M08A: persistência/reconciliação mínima~~ **PASS** — ver [m08a-persistence-min.md](./m08a-persistence-min.md)  
5. ~~M03: Executor contract + decomposição Task→Attempt (ADR-013)~~ **PASS** — ver [m03-contracts-scheduler.md](./m03-contracts-scheduler.md)  
6. ~~M02: `evolve doctor` capabilities matrix~~ **PASS** — ver [m02-environment.md](./m02-environment.md)  

7. M04 → M05 → M06 (vertical slices com CLI; gate M09A obrigatório)  
8. M07 / M08B / M09B → M10 → M11  

**Decomposição:** cada meta é gate; proibida reescrita geral do monólito sem inventário/ADR (gate saída M00).

## Providers / harness (ambiente)

- Harness consent: opcional; fail-closed sem consent  
- Ollama / FreeLLMAPI: providers de inferência, não requisito de boot admin  
- CLI evolve obrigatória; Cursor **não** obrigatório (ADR-V51-001)  

## Não objetivos (esta tarefa M03)

- Wire completo do kick TUI para supervisor async (M07)  
- Agent Runtime (M05) / Tool Broker (M06)  
- Reimplementar módulos V5 retired  
- Declarar V5.1 / M08 completo  
- Commit/push remoto  
