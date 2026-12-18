# Autonomy Profiles

**Código:** `orchestrator/src/v65/autonomy/profiles.ts`

| Perfil | Handoff modelo | Confirmações | max_auto_repairs |
|---|---|---|---|
| SUPERVISED | não | handoff + mutações | 1 |
| AUTONOMOUS (default) | sim | mínimas | 2 |
| UNRESTRICTED | sim | mínimas | 5 |

Perfis **restringem**; nunca alargam `CapabilityAuthority` além do tecto do operador.  
O modelo **não** pode alterar o perfil (`assertProfileChangeAllowed`).
