# Relatório de Incidente: Bloqueio Sistemático de Entrega ("Delivery · Entrega bloqueada")

**Data:** 24 de novembro de 2026  
**Contexto:** Execução cotidiana do EvolveLoop via CLI / Ink TUI (`evolve`)  
**Status do Sistema:** `BLOCKED` (Circuit Breaker acionado)  
**Sintoma Visível para o Usuário:**
```
     ╭──────────╮  EvolveLoop v0.3.0
    ╱            ╲ ~/orca/workspaces/EvolveLoop/seagrass
   │    ┌────┐   │ Providers: Ollama · FreeLLMAPI
   │    │████│   │ Sandbox: bwrap ON
   │    └────┘   │ Estado: BLOCKED
   │           ╭─╯ Contract: v2
    ╲         ╰──►
     ╰──────────╯
│ Delivery · Entrega bloqueada
│ Processo: bloqueado
│ Objetivo: não validado
│ Arquivos alterados: 220 files changed
```

---

## 1. Linha do Tempo e Evidência Bruta (`.evolveloop/state.db`)

Ao submeter a intenção via TUI ou CLI (`evolve intent`), o ciclo de vida do orquestrador registrou os seguintes eventos na tabela `mso_transitions`:

| Timestamp | De (State) | Para (State) | Gatilho / Razão |
|---|---|---|---|
| `2026-11-24T18:59:11.519Z` | `INIT` | `LOADING_GOALS` | `shell_authorized_kickoff` |
| `2026-11-24T18:59:11.523Z` | `LOADING_GOALS` | `ANALYZING` | `shell_authorized_kickoff` |
| `2026-11-24T18:59:11.527Z` | `ANALYZING` | `DECOMPOSING` | `shell_authorized_kickoff` |
| `2026-11-24T18:59:11.531Z` | `DECOMPOSING` | `DELEGATING` | `shell_authorized_kickoff` |
| `2026-11-24T18:59:12.470Z` | `DELEGATING` | `WAITING_AGENTS` | `delegated_to_adapter` |
| `2026-11-24T19:00:22.822Z` | `WAITING_AGENTS` | `VALIDATING` | `adapter_returned` |
| `2026-11-24T19:00:22.877Z` | `VALIDATING` | `BLOCKED` | **`adapter:EXIT_NONZERO`** |

Registro da sessão (`mso_sessions`):
```text
session_id: mso-987ca30a-6ef8-44d7-8802-e86eb2745139
state: BLOCKED
exit_reason: adapter:EXIT_NONZERO
goal_contract_id: gc-628a87d090
work_id: work-d791cf31
```

---

## 2. Anatomia da Falha: Por que o sistema bloqueia?

A falha não é aleatória; ela decorre do acoplamento estrutural de 4 fatores na arquitetura atual:

### Fator 1: Acoplamento Frágil com CLI Externa (`cursor-agent` / `antigravity`)
No estágio `DELEGATING`, o componente `antigravity-adapter.ts` (ou `cursor-adapter.ts`) tenta despachar a tarefa invocando um executável externo via `child_process.spawn`:
```typescript
const args = [
  health.cli_path, // /home/gaab/.local/bin/cursor-agent
  "-p",
  "--output-format", "text",
  "--trust",
  "--workspace", req.workspace_path,
  `Read ${promptPath} and complete the task.`,
];
```
Esse executável externo é proprietário e desenhado para uso em terminal de usuário com controle de login interativo e sessões de nuvem.

### Fator 2: Confinamento Estrito em Sandbox (`bwrap ON`)
O `execution-runner/runner.ts` encapsula a chamada em uma jaula Bubblewrap (`bwrap`) com sanitização radical de variáveis de ambiente:
```typescript
env_extra_allowlist: ["HOME", "XDG_CONFIG_HOME", "CURSOR_API_KEY", "TERM"]
```
Quando o processo filho roda isolado:
- Ele perde acesso a sockets, autenticações de sessão de desktop ou variáveis não explicitamente autorizadas.
- O CLI externo falha silenciosamente ou aborta imediatamente, saindo com código de erro diferente de zero (`EXIT_NONZERO`).

### Fator 3: Política de Governança Determinística sem Retry Adaptativo
A MSO (Máquina de Estados Orquestradora) opera sob a regra formal:
> *Uma falha no adapter não pode inventar sucesso; se o processo filho retorna código não-zero, transita imediatamente para `BLOCKED`.*

Não existe um loop nativo de LLM (ex.: chamada direta HTTP para Ollama ou FreeLLMAPI com Tool Calling) para contornar a falha do CLI externo. O orquestrador depende 100% de que o binário externo funcione como "caixa preta mágica".

### Fator 4: Apresentação do Diff de 220 Arquivos
A TUI do EvolveLoop roda uma verificação de integridade do repositório (`git status` / `git diff`). Como todo o trabalho da V5.1 (módulos, ADRs, suítes de teste de M00 a M12) foi gerado e está presente no working tree aguardando commit, o orquestrador marca o workspace como `dirty` e lista todos os 220 arquivos alterados na tela de entrega bloqueada.

---

## 3. Conclusão Técnica e Relação com a V6

Este incidente comprova a tese central da Seção 8 e Seção 34 (Meta M02) da especificação V6:
> **"Requisito Mandatório V6 M02: Operação não depende de CLI externa."**

Enquanto o EvolveLoop atuar como mero disparador de subprocessos de terceiros (`cursor-agent`/`antigravity`) dentro de um sandbox restritivo, o sistema continuará falhando repetidamente em testes reais. 

A solução definitiva planejada para a V6 é um **Agent Runtime Nativo** com chamadas diretas HTTP aos provedores de modelo (Ollama / OpenAI / Anthropic / FreeLLMAPI) e execução direta de tools determinísticas no próprio motor Node.js.
