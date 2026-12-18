# V6.5 STATUS

**Branch:** `feat/v6.5-conversational-dev`  
**Worktree:** `/home/gaab/Documentos/evolveloop-v6.5`  
**Base:** `9a0282b` (V6.4 Recovery Reliability PASSED)

## Núcleo implementado

- Mode Controller CHAT/BUILD + execution states
- Chat Runtime + tools (read/brief/handoff)
- Build Runtime + authorized bridge → `startAuthorizedExecution`
- Build Brief versionado/congelado
- Project Context provenanced
- Autonomy profiles
- Session continuity + checkpoints
- Evidence Center COMPLETED/VERIFIED/ACCEPTED
- Smart routing complexity + token kinds
- CLI surfaces + TUI ModeBar + `/chat` `/build`
- `listVerificationCommands` para pytest / Makefile (projectos Python)
- ExecutionRunner: allowlist de shims `.venv/bin/*` (realpath sistema)

## Demonstrações locais (2026-12-18)

- `/tmp/v65-smoke`: brief → chat → BUILD handoff → `build start` dry_run → MSO `DELEGATING`
- StockFlow dry_run: handoff+build ok em ~703 ms
- Chat live Ollama `qwen3:8b`: resposta coerente sobre Build Brief; execução `RUNNING` preservada em background enquanto modo voltou a CHAT
- **StockFlow live:** Session `mso-84f38381-…` → **`TRUE-FULL-PASS` / `DELIVERY_ACCEPTED`** após reconcile (ver `BENCHMARK-REPORT.md`)

## Ainda parcial / aberto

- Benchmarks **live** TaskFlow / DevPulse
- Happy-path auto-reconcile quando o pai `evolve` morre com harness órfão
- Reconciliation Docker completa no resume
- Wiring TUI journey completo Chat-first (ainda coexiste com intent/grill)

## Testes

- TUI slash/help (chat/build): 3 falhas corrigidas
- `npx vitest run tests/unit/v65-*.test.ts` + runner venv-shim: a correr na Fase 8
