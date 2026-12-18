# Migração para V6.5

1. Checkout/worktree em `feat/v6.5-conversational-dev` (base V6.4 RR `9a0282b`).
2. `cd orchestrator && npm install && npm run build`
3. Estado novo em `<workspace>/.evolveloop/v65/` — não remove StateDb/MSO/V6.4.
4. Experience `evolve mode simple|advanced` mantém-se; interacção CHAT/BUILD via `evolve interaction` ou `evolve mode chat|build`.
5. Execução live: `evolve build start --live 1` (default é dry_run seguro).
