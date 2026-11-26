# Relatório Forense do Incidente — Meta M00 (V5.2)

**Escopo:** Reconstrução forense da Session `mso-987ca30a-6ef8-44d7-8802-e86eb2745139`, Work `work-d791cf31`, Task `task-b5606836`, Goal Contract `gc-628a87d090` e reconciliação com [incident-analysis-delivery-blocked.md](file:///home/gaab/orca/workspaces/EvolveLoop/seagrass/docs/v6/M00/incident-analysis-delivery-blocked.md).  
**Commit base analisado:** `2cae282ad1736d81ea4ee10597182faddb45a538` (branch `main`, working tree `dirty`).  
**Regra de evidência:** Fatos, inferências, hipóteses e incógnitas são estritamente separados. Nenhuma lacuna foi preenchida com suposição.

---

## 1. Fatos Comprovados (Evidência Direta em Banco, Disco e Código)

### 1.1 Registros em `.evolveloop/state.db`
Consulta direta (somente leitura) às tabelas de `.evolveloop/state.db` recuperou os seguintes registros exatos:

1. **`goal_contracts` (`gc-628a87d090`, versão `1`)**:
   - `created_at`: `2026-11-24T18:59:09.680Z`
   - `objective`: Executar exclusivamente a meta M00 da especificação `docs/v6/EvolveLoop_V6_Metas_Especificacao.md`, sem implementar V6, refatorar ou remover arquivos.
   - Critério obrigatório `c-accept`: `"Build e testes relevantes verdes."` (`verification.kind = "manual"`).
   - `constraints`: `["Não editar fora do repo; sem push; dirty=true; langs=stack detectada no scan."]`.

2. **`goal_documents` (`gd-5884bc4d2d`, versão `1`)**:
   - Vinculado a `gc-628a87d090`.
   - `context_from_scan`: `{"languages":[],"package_managers":[],"git_branch":"main","dirty":true}`.
   - `structural_checks`: `{"has_objective":true,"has_scope":true,"has_acceptance":true,"scan_completed":true,"grill_gate_status":"satisfied","llm_boolean_accepted_as_proof":false}`.

3. **`mso_sessions` (`mso-987ca30a-6ef8-44d7-8802-e86eb2745139`)**:
   - `workspace_id`: `/home/gaab/orca/workspaces/EvolveLoop/seagrass`
   - `state`: `BLOCKED`
   - `fencing_token`: `2`
   - `goal_contract_id`: `gc-628a87d090`
   - `work_id`: `work-d791cf31`
   - `reason`: `adapter:EXIT_NONZERO`
   - `created_at`: `2026-11-24T18:59:11.515Z`
   - `updated_at`: `2026-11-24T19:00:22.877Z`

4. **`mso_transitions` (cadeia completa para `mso-987ca30a-6ef8-44d7-8802-e86eb2745139`)**:

| `transition_id` | Timestamp (UTC) | `from_state` | `to_state` | `reason` | `event` |
|---|---|---|---|---|---|
| `mxt-e082da22-45c9-431d-a555-c6a8c291838d` | `2026-11-24T18:59:11.519Z` | `INIT` | `LOADING_GOALS` | `shell_authorized_kickoff` | `evolve_shell_continue` |
| `mxt-9c7115e6-a2e1-4731-a0c7-0d7d7650a705` | `2026-11-24T18:59:11.523Z` | `LOADING_GOALS` | `ANALYZING` | `shell_authorized_kickoff` | `evolve_shell_continue` |
| `mxt-192c1c9b-24de-4a8e-b9dd-a011b135040a` | `2026-11-24T18:59:11.527Z` | `ANALYZING` | `DECOMPOSING` | `shell_authorized_kickoff` | `evolve_shell_continue` |
| `mxt-619f021b-ef34-4f36-ad80-ab5a5f74e3f6` | `2026-11-24T18:59:11.531Z` | `DECOMPOSING` | `DELEGATING` | `shell_authorized_kickoff` | `evolve_shell_continue` |
| `mxt-5d66beaf-1139-4bad-a23b-f0434bc49148` | `2026-11-24T18:59:12.470Z` | `DELEGATING` | `WAITING_AGENTS` | `delegated_to_adapter` | `null` |
| `mxt-df0330e4-41a5-49c9-8ee4-564d3d94d284` | `2026-11-24T19:00:22.822Z` | `WAITING_AGENTS` | `VALIDATING` | `adapter_returned` | `null` |
| `mxt-811c87f1-0974-482c-98a2-ef6960843dbf` | `2026-11-24T19:00:22.877Z` | `VALIDATING` | `BLOCKED` | `adapter:EXIT_NONZERO` | `null` |

5. **`token_ledger` (`tl-6c8b0f0f-3956-4896-8ddc-ae404f4711e8`)**:
   - `work_id`: `work-d791cf31`
   - `task_id`: `task-b5606836`
   - `goal_contract_id`: `gc-628a87d090`
   - `subsystem`: `shell.authorized_execution`
   - `adapter_id`: `cursor`
   - `latency_ms`: `69884`
   - `cost_provenance`: `UNAVAILABLE`
   - `status`: `failed`
   - `created_at`: `2026-11-24T19:00:22.813Z`
   - `payload_json`:
     ```json
     {
       "code": "EXIT_NONZERO",
       "message": "ActionRequiredError: You've hit your usage limit You've saved $463 on API model usage this month with Pro. Switch to a different model or set a Spend Limit to continue with Auto. Your usage limits will reset when your monthly cycle ends on 12/4/2026.\n",
       "exit_code": 1
     }
     ```

6. **Prompt materializado em disco**:
   - Arquivo existente: [sess-2c43cc29-010a-4233-8fe0-15e94a1757b3.md](file:///home/gaab/orca/workspaces/EvolveLoop/seagrass/.evolveloop/harness-prompts/sess-2c43cc29-010a-4233-8fe0-15e94a1757b3.md).
   - Contém explicitamente `work_id: work-d791cf31`, `task_id: task-b5606836`, `session_id: sess-2c43cc29-010a-4233-8fe0-15e94a1757b3` e `goal_contract_id: gc-628a87d090`.

7. **Binários no host atual**:
   - `/usr/bin/bwrap` presente.
   - `/home/gaab/.local/bin/cursor-agent` presente.
   - `/usr/local/bin/ollama` presente.

8. **Configuração do adapter no código atual**:
   - Em [cursor-adapter.ts](file:///home/gaab/orca/workspaces/EvolveLoop/seagrass/orchestrator/src/v3/circuit/cursor-adapter.ts#L179-L221), `CursorCircuitAdapter.invoke()` passa `inherit_home: true` e `env_extra_allowlist` contendo `HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME`, `CURSOR_API_KEY`, `CURSOR_API_ENDPOINT`, `TERM`, `SSL_CERT_FILE`, `SSL_CERT_DIR`, `NODE_EXTRA_CA_CERTS`, `HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY`.

---

## 2. Contradição Direta com `incident-analysis-delivery-blocked.md`

O relatório [incident-analysis-delivery-blocked.md](file:///home/gaab/orca/workspaces/EvolveLoop/seagrass/docs/v6/M00/incident-analysis-delivery-blocked.md) atribui o bloqueio da sessão `mso-987ca30a-6ef8-44d7-8802-e86eb2745139` a:
> *"Quando o processo filho roda isolado: Ele perde acesso a sockets, autenticações de sessão de desktop ou variáveis não explicitamente autorizadas. O CLI externo falha silenciosamente ou aborta imediatamente, saindo com código de erro diferente de zero (`EXIT_NONZERO`)."*

**Os fatos em `.evolveloop/state.db` contradizem essa narrativa para a sessão auditada:**
1. O processo filho **não** falhou silenciosamente nem abortou imediatamente por perda de autenticação de desktop: ele executou por **69.884 ms (~69,9 segundos)** (`18:59:12.470Z` até `19:00:22.813Z`).
2. O processo filho **autenticou-se** na conta Pro do usuário (conforme `inherit_home: true` em `cursor-adapter.ts`) e recebeu uma resposta explícita da plataforma Cursor: `ActionRequiredError: You've hit your usage limit You've saved $463 on API model usage this month with Pro...` com `exit_code: 1`.
3. Também existe um **incidente anterior distinto** documentado em [execution-path-audit.md](file:///home/gaab/orca/workspaces/EvolveLoop/seagrass/docs/v5.1/execution-path-audit.md) (`mso-f8e5e8a8-0c47-45c6-a057-c0e3c499d583`, `work-aa3fb77d`, `adapter:TIMEOUT`, `latency_ms: 600410`), que não deve ser confundido com `mso-987ca30a-6ef8-44d7-8802-e86eb2745139`.

---

## 3. Inferências

1. **Causa imediata do `EXIT_NONZERO` na sessão `mso-987ca30a-6ef8-44d7-8802-e86eb2745139`:** A invocação do adapter `cursor` foi encerrada com `exit_code: 1` devido ao esgotamento de cota mensal Pro da conta Cursor (`ActionRequiredError`), e não por bloqueio de autenticação causado pelo Bubblewrap.
2. **Acoplamento estrutural confirmado como contribuinte:** Como `shell-start-execution.ts` delega exclusivamente para o adapter externo (`CursorCircuitAdapter`) e não possui fallback automático para `NativeAgentRuntime` + provedor local (ex.: Ollama), um erro de cota de API externa (`ActionRequiredError`) bloqueia toda a sessão MSO (`VALIDATING -> BLOCKED`).

---

## 4. Hipóteses (Não Comprovadas por Evidência Completa)

1. O tempo de ~69,9s antes do `ActionRequiredError` pode corresponder a cold-start do `cursor-agent` + tentativa de chamada de modelo antes da rejeição por limite de uso, ou a múltiplas tentativas internas do CLI externo. **Não há trace de rede ou log passo-a-passo do `cursor-agent` para confirmar.**

---

## 5. Incógnitas / Evidências Históricas Ausentes

Conforme exigido pelo Gate M00, registra-se explicitamente o que **não** foi preservado em `.evolveloop/` ou no repositório:

| Evidência solicitada na spec M00 | Status | Observação |
|---|---|---|
| `argv` efetivo exato da invocação | **AUSENTE / INCONCLUSIVO** | Não persistido em `state.db` nem em `evidence/`; apenas reconstruível por leitura estática de `cursor-adapter.ts:179-195`. |
| Caminho exato do executável usado na sessão | **AUSENTE / INCONCLUSIVO** | `healthCheck()` resolve `cursor-agent` em runtime; não gravado no registro da sessão. |
| `stdout` e `stderr` brutos completos | **AUSENTE / INCONCLUSIVO** | `runner.ts` mantém buffers em memória e apenas `payload_json.message` truncado/resumido foi gravado em `token_ledger`. |
| Sinal (`signal`), PID pai e PIDs descendentes | **AUSENTE / INCONCLUSIVO** | Nenhum registro em `.evolveloop/v3/process-sessions/` para `work-d791cf31`. |
| Invocação efetiva de `bwrap` e `env` efetivo | **AUSENTE / INCONCLUSIVO** | `/usr/bin/bwrap` existe no host atual, mas a linha de comando exata do wrapper naquela execução não foi persistida. |
| Estado exato do workspace antes de `18:59:11Z` | **PARCIALMENTE CONHECIDO** | `goal_documents.context_from_scan` confirma `git_branch: "main"` e `dirty: true`, mas o snapshot exato de `git diff` daquele instante não foi salvo. |
