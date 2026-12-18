# Build Brief Spec

**apiVersion:** `evolveloop.io/v6.5/build-brief@1`  
**Código:** `orchestrator/src/v65/build-brief/`

## Campos

Ver `BuildBrief` em `orchestrator/src/v65/types.ts`.

## Regras

- Versionamento incremental (`version`, `supersedes_version`).
- Histórico em `.evolveloop/v65/briefs/history/<n>.json`.
- Congelamento por execução em `briefs/frozen/<execution_id>.json`.
- `outstanding_questions` críticas (architecture/database/auth/…) bloqueiam handoff sem `force`.
- Provenance por requisito/decisão: `user_declared` | `decision_approved` | `repo_extracted` | `agent_claim` | `evidence_validated`.
- Handoff materializa Goal Contract via `briefToGoalContractInput` + `materializeFrozenBriefAsGoalContract`.
