# EvolveLoop V5.1 — Dependency Map (M00)

## 1. Fronteiras

```text
[ User / CI ]
     │
     ▼
[ evolve CLI / TUI ] ──obrigatório──► [ Core ]
                                         │
                    ┌────────────────────┼────────────────────┐
                    ▼                    ▼                    ▼
              [ StateDb+ ]        [ ModelProviders ]   [ Deterministic Tools ]
              Coordinator         Ollama/FreeLLM…      shell/fs/git/knowledge
              TaskGraph
              AgentRegistry
                    │
                    ▼
            [ Optional Adapters ]──── Cursor / Claude / Codex / Antigravity
                    │
                    ▼
            [ Optional MCP servers ]── mcp/mcp.json (config today; runtime M06)
```

## 2. Dependências obrigatórias

| Dependência | Versão / contrato | Evidência |
|---|---|---|
| Node.js | `>=22.5.0` | `package.json` engines; StateDb `node:sqlite` |
| npm packages | lockfile | `orchestrator/package-lock.json` |
| CLI evolve | build `dist/` | `bin/evolve` |

## 3. Dependências opcionais por capability

| Capability | Requisito | Sem o requisito |
|---|---|---|
| Inferência LLM | Ollama e/ou FreeLLMAPI (ou outro provider) | Admin/determinístico OK; raciocínio → erro explícito |
| Harness live spawn | CLI no PATH + `EVOLVELOOP_HARNESS_CONSENT=true` + `provider_mode=real` | Dry-run prompt OK; real → `CLI_NOT_AVAILABLE` / blocked |
| Git/worktree | Git instalado | Ops Git limitadas |
| Wiki grounding | `WIKI_ROOT` + gaabwiki | Knowledge degradado |
| MCP tools | Runtime M06 + server | Config listável; invoke indisponível (honesty) |
| Sandbox avançado | bwrap/cgroup | Isolation limitada; testes host-blocked |

## 4. Acoplamento Cursor (por caminho funcional)

| Caminho | Função | Severidade |
|---|---|---|
| `.cursor/skills/` | Conteúdo de skills carregado pelo ecossistema Cursor | Alto para portabilidade — migrar M04 |
| Adapter `cursor` / `cursor-agent` | Executor externo opcional via `CursorCircuitAdapter` → `ExecutionRunner` (`circuit/cursor-adapter.ts`) | Baixo se consent off; **usado no incidente TIMEOUT** quando consent+PATH OK |
| `selectV0AgentAdapter` | Preferência Cursor no kick `startAuthorizedExecution` | Médio — fallback honesto se CLI ausente (BLOCKED), não hard-require no boot |
| `CURSOR_API_KEY` em allowlist de spawn | Auth sessão harness | Só path real spawn (`cursor-adapter.ts` env_extra_allowlist) |
| Harness prompts sob `.evolveloop/harness-prompts/` | Prompt file lido por `agent -p` | Artefacto local; não implica IDE aberta |
| Docs/help referenciando Cursor | UX | Cosmético M10 |
| Hooks/commands no install | Setup agente | Fora do Core runtime |

**Decisão (ADR-V51-001):** ausência de Cursor **não** pode impedir `evolve` boot, intent, StateDb, deterministic tools ou model providers locais. Cursor é adapter opcional, não Core.

## 5. Providers de modelo (sessão)

| Provider | Modelo default alvo | Papel |
|---|---|---|
| Ollama | `qwen3:8b` | Local inference |
| FreeLLMAPI | `auto` | Cloud fallback |

Implementação: `orchestrator/src/v3/model-providers/{ollama,freellmapi}.ts`.

## 6. Diagrama de fluxo principal (alvo)

```text
intent → GoalContract + TaskGraph → scheduleReadyTasks →
  authorize (approvals/policy) →
    [native Agent Runtime | adapter invoke | deterministic tool] →
      evidence → StateDb → delivery validate
```

Hoje: intent/coordinator/adapters/models existem; Agent Runtime nativo e MCP invoke = GAP.
