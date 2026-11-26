# M09A — Fundação de governança (V5.1)

**Status:** implementado (fundação; **não** M09B)  
**Data:** 2026-11-24  
**Spec:** § M09A — antes de habilitar execução nova de tools/agents

## Objetivo

Toda ação relevante de invoke (tool / agent / adapter / MCP / shell) passa por um mecanismo único **fail-closed** que:

1. exige identidade do solicitante + contexto Work / Task (/ Attempt);
2. exige `PolicyBundle` crítico (ausência ⇒ deny);
3. impede self-grant por Skill / Agent / Model / Tool / Adapter;
4. exige consentimento para adapters e MCP em invoke real;
5. exige approval para ações destrutivas/sensíveis;
6. aplica capability gate (FS / shell / rede / secrets) + delegação restritiva;
7. registra toda decisão allow/deny.

## Módulo canónico

| Peça | Path |
|---|---|
| Barrel | `orchestrator/src/v3/governance-foundation/` |
| Gate | `authorizeInvoke()` / `assertInvokeAllowed()` |
| Policy | `createDefaultPolicyBundle()` / `validateCriticalPolicy()` |
| Consent | `adapterConsentGranted()` / `mcpConsentGranted()` / `checkSubjectConsent()` |
| Log | `InvokeDecisionLog` (append-only; sem secrets) |
| Tipos | `InvokeAuthorityRequest`, `PolicyBundle`, `GrantSource` |

Re-export (conveniência): `orchestrator/src/v3/security/index.ts`.

## Caminho real de invoke (hooks)

| Path | Comportamento M09A |
|---|---|
| `CliProcessAdapterDriver.invoke` (mode=real) | Chama `authorizeInvoke` antes do spawn; deny → `GOVERNANCE_DENIED` |
| `ExecutionRunner.run` | Se `req.governance` presente → `authorizeInvoke` obrigatório; senão mantém `capabilityGate` legado |
| Futuro Tool Broker / Agent Runtime (M05/M06) | **Obrigatório** chamar `authorizeInvoke` — gate formal M09A |

Dry-run de adapter **não** exige consent (prepare path); invoke real sim.

## Regras de decisão (resumo)

```
missing identity/work/task     → deny
grant_source ∈ {skill,agent,model,tool,adapter} → deny (self-grant)
policy crítica ausente/ inválida → deny (exceto baseline read)
adapter/MCP sem consent (real) → deny
ação hard-risk sem approval    → deny
shell/write default deny       → deny sem approval/ceiling
capabilityGate BLOCKED         → deny
delegação não cobre category   → deny
unknown action                 → deny
senão                          → allow + log
```

**Hard-risk (approval):** `filesystem.delete`, `deploy.publish`, `secrets.*`, `sandbox.disable`, `workspace.outside`, `git.mutate`, `package.install`, `network.egress`, `mcp.invoke`.

**Self-grant proibido:** o solicitante declara; só `operator` | `authority` | `approval` podem ser `grant_source`.

## Consentimento

| Superfície | Flag |
|---|---|
| Adapter / harness | `EVOLVELOOP_HARNESS_CONSENT` ou `harness_consent:` em config |
| MCP | `EVOLVELOOP_MCP_CONSENT=true` (default false) |

## Testes

```bash
cd orchestrator && npx vitest run tests/unit/v51-m09a-governance-foundation.test.ts
```

Cobertura negativa: deny default, policy ausente, self-grant, sem consentimento, escalada de delegação, approval gate, hook ExecutionRunner.

## Gate M09A (checklist)

- [x] Modelo capabilities/permissões (`PolicyBundle` + capability actions)
- [x] Herança/delegação restritiva (`DelegationRegistry` subset + testes de expansão)
- [x] Consentimento adapters/MCP
- [x] Approval gates no caminho de decisão
- [x] Política FS/shell/rede/secrets (hooks mínimos)
- [x] Identidade + Work/Task/Attempt
- [x] Registro allow/deny (`InvokeDecisionLog`)
- [x] Fail-closed se política crítica ausente
- [x] Skills/Agents/Models/Tools/Adapters não concedem sozinhos
- [x] Nenhuma superfície nova de execução liberada sem este mecanismo (contrato documentado; adapter real + runner governance hook)

## Fora de escopo (M09B)

Budgets, isolation profiles completos, Evidence Bus, Verification/Delivery Gate, least-privilege grants por Work end-to-end, audit trail de resultado pós-execução.

## Precedência

Código verificado > este doc. Conflito → corrigir doc ou marcar GAP.
