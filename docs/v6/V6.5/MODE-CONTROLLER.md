# Mode Controller

**Código:** `orchestrator/src/v65/mode-controller.ts`

## Dimensões

- Interacção: `CHAT` | `BUILD`
- Execução: `IDLE` … `STOPPED` (independente)

## Transições

- **CHAT→BUILD:** valida Brief, outstanding críticas, autonomia; congela Brief; não inicia o motor sozinho (Build Runtime chama o bridge).
- **BUILD→CHAT:** sempre permitida; não cancela execução.

## Actores

- `user` / `model` / `system`
- SUPERVISED: modelo não faz handoff (`permission_denied`)

## CLI

- `evolve interaction chat|build|show`
- `evolve mode chat|build` (desambiguado de Experience simple/advanced)
- `/chat` `/build` na TUI
