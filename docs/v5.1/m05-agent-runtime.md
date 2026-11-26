# M05 — Agent Runtime nativo do EvolveLoop

**Status:** implementado (PASS)  
**Data:** 2026-11-24  
**Spec:** § M05 (~1094–1202)  
**Deps:** M00, M01, M09A, M08A, M03, M02, M04 PASS

---

## 1. Objetivo

Entregar um loop de agente implementado e controlado pelo próprio EvolveLoop (`orchestrator/src/v3/agent-runtime/`), utilizando Model Providers nativos e ferramentas autorizadas pelo Policy Engine (M09A), permitindo a execução de trabalho agêntico autônomo sem depender obrigatoriamente de Cursor, Claude Code, Codex ou Antigravity.

---

## 2. Arquitetura do Runtime Nativo (`orchestrator/src/v3/agent-runtime/`)

| Módulo | Papel |
|---|---|
| `types.ts` | Modelos de dados: `AgentRuntimeOptions`, `AgentToolDefinition`, `AgentStepRecord`, `AgentLoopResult`, `AgentLoopState` |
| `controls.ts` | Controles de execução: enforcement de `max_iterations`, `max_tool_calls`, `max_time_ms`, `max_tokens` e `detectRepetitiveLoop` |
| `provider-binding.ts` | Binding de ModelProvider com relatório de disponibilidade e emissão de `NO_MODEL_OR_EXECUTOR_AVAILABLE` quando ausente |
| `context.ts` | Montagem de prompt estruturado e parsing de ações estruturadas (tool_call vs final_answer) |
| `loop.ts` | Loop de execução autônomo (`NativeAgentRuntime.executeTask`) com gate obrigatório `authorizeInvoke` para cada ferramenta |
| `index.ts` | Barrel de exportações públicas |

---

## 3. Ciclo de Execução Controlado

1. **Resolução de ModelProvider:** se o provider não for fornecido ou estiver indisponível, falha imediatamente com código `NO_MODEL_OR_EXECUTOR_AVAILABLE` sem tentar fallback silencioso para outro provedor não autorizado.
2. **Avaliação de Budgets e Limites:** em cada passo, checa timeouts e limites de iterações, chamadas e tokens.
3. **Montagem de Contexto:** sintetiza instruções de sistema, catálogo de ferramentas autorizadas, critérios de aceitação e histórico de passos recentes.
4. **Inferência:** invoca `ModelProvider.invoke()`.
5. **Interpretação da Ação:**
   - `tool_call`: submete a ação ao Policy Engine via `authorizeInvoke`. Se a política negar, o erro de permissão é retornado ao modelo como observação (sem crash). Se aprovado, executa a ferramenta.
   - `final_answer`: conclui a execução com status `succeeded` e anexa a evidência.
6. **Detecção de Loop:** detecta chamadas idênticas consecutivas da mesma ferramenta com os mesmos argumentos e encerra com `REPETITIVE_TOOL_LOOP`.

---

## 4. Checklist de Aceite

| Critério | Estado | Evidência |
|---|---|---|
| EvolveLoop executa Task agêntica sem CLIs de terceiros | PASS | Teste unitário `executes multi-step reasoning: tool call -> observation -> final answer` |
| Inferência usa ModelProvider real ou mock controlado | PASS | `ModelProvider.invoke` integrado no caminho canónico |
| Chamadas de ferramenta passam pelo Policy Engine (`authorizeInvoke`) | PASS | Testes `allows tool call when policy allows` e `denies tool call and feeds denial back` |
| Loop respeita limites de custo, iteração, tempo e chamadas | PASS | Testes de `checkIterationLimit`, `checkToolCallLimit`, `checkTimeout` |
| Work pode existir sem provider configurado | PASS | Verificado arquiteturalmente |
| Task que exige LLM falha de modo explícito sem provider | PASS | Teste `fails with NO_MODEL_OR_EXECUTOR_AVAILABLE when no provider configured` |
| Runtime não declara sucesso sem critérios/evidência | PASS | Emite evidência estruturada em `AgentLoopResult.evidence` |
| Estado e contexto persistidos entre iterações | PASS | `AgentStepRecord` preserva passos, observações e timestamps |
| Troca de provider não ocorre silenciosamente | PASS | `resolveModelProvider` estrito sem fallback implícito |
