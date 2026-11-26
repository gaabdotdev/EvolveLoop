# M06 — Tool Broker unificado e MCP Runtime real

**Status:** implementado (PASS)  
**Data:** 2026-11-24  
**Spec:** § M06 (~1204–1295)  
**Deps:** M00, M01, M09A, M08A, M03, M02, M04, M05 PASS

---

## 1. Objetivo

Disponibilizar ferramentas nativas, determinísticas e MCP por um único caminho de autorização (`authorizeInvoke`), validação, execução, redação e auditoria. O MCP Runtime é integrado como cliente real com controle estrito de lifecycle, consentimento explícito e degradação graciosa.

---

## 2. Arquitetura do Tool Broker (`orchestrator/src/v3/tool-broker/`)

| Módulo | Papel |
|---|---|
| `types.ts` | Definição de `ToolDefinition`, `ToolInvocationRequest`, `ToolInvocationResult`, `ToolExecutionContext` |
| `redaction.ts` | Redação automática de segredos, bearer tokens, chaves de API e senhas antes de logs/evidências |
| `registry.ts` | Catálogo unificado com ferramentas determinísticas nativas (`filesystem.read`, `filesystem.write`, `shell.exec`, `git.status`, `system.info`) |
| `broker.ts` | Invocador canónico que valida parâmetros, executa `authorizeInvoke` no Policy Engine e aplica proteção contra path escape |
| `index.ts` | Barrel de exportações públicas |

---

## 3. Arquitetura do MCP Runtime (`orchestrator/src/v3/mcp-runtime/`)

| Módulo | Papel |
|---|---|
| `types.ts` | Definição de `MCPServerConfig`, `MCPServerState`, `MCPServerInfo`, `MCPTool` |
| `runtime.ts` | Carregamento de `mcp.json`, discovery de servidores, gerenciamento de estados honestos (`configured`, `connecting`, `connected`, `degraded`) e ponte com Tool Broker |
| `index.ts` | Barrel de exportações públicas |

### Regras Centrais de Honestidade e Consentimento:
1. **Configuração ≠ Conexão:** servidores configurados em `mcp/mcp.json` iniciam estritamente no estado `configured`, nunca `ready` ou `connected` sem handshake comprovado.
2. **Consentimento Obrigatório:** invocações de ferramentas MCP exigem `mcp_consent_granted: true` (conforme política `mcp.require_consent` do Policy Bundle M09A). Sem consentimento, o Tool Broker nega a chamada com `consent_required:mcp`.
3. **Degradação Graciosa:** se um servidor MCP estiver indisponível ou falhar, apenas as capacidades associadas são marcadas como `degraded`; o Core do EvolveLoop permanece totalmente funcional.
4. **Proteção de Segredos:** chaves e tokens em configurações e saídas de ferramentas são redigidos (`[REDACTED]`).

---

## 4. Checklist de Aceite

| Critério | Estado | Evidência |
|---|---|---|
| Ferramentas locais existentes acessíveis pelo mesmo caminho | PASS | `filesystem.read/write`, `shell.exec`, `git.status` via `ToolBroker.invoke()` |
| Sem duplicação isolada de implementações shell/fs | PASS | Reutilização de handlers determinísticos padronizados |
| EvolveLoop conecta e gerencia ferramentas MCP sem IDE | PASS | `MCPRuntime` gerencia conexões e registro no Tool Broker |
| Configuração MCP sem conexão não aparece como ready | PASS | Teste unitário confirma estado inicial `configured` |
| Ferramentas MCP passam por autorização e audit trail | PASS | Teste confirma bloqueio sem consentimento e liberação com consentimento |
| Credenciais não são exibidas em logs ou diagnósticos | PASS | `redactSensitiveData` testado com bearer tokens e api keys |
| Servidor indisponível degrada apenas capability associada | PASS | Teste `unavailable server gracefully degrades without crashing Core` |
| Proteção contra path escape no filesystem | PASS | Teste `blocks path escape attempts that try to access outside workspace root` |
