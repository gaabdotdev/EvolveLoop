# Evidence Center

**Código:** `orchestrator/src/v65/evidence/center.ts`

| Status | Regra |
|---|---|
| COMPLETED | Agente reportou fim |
| VERIFIED | Exige prova (tests/commands/evidence_ids/verifier PASS) |
| ACCEPTED | Exige prova; só claim → REJECTED |
| REJECTED | Pedido ACCEPTED/VERIFIED sem prova |

CLI: `evolve evidence show`
