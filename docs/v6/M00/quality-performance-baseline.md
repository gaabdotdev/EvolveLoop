# Baseline de Qualidade, Performance, Custos e UX — EvolveLoop V6 (M00)

**Data de Medição:** 24 de novembro de 2026  
**Ambiente de Teste:** Linux x86_64, Node v22.15.0, SQLite 3 (node:sqlite WAL mode)

---

## 1. Baseline de Testes Automatizados (Suíte V5.1)

Todos os testes unitários e de integração desenvolvidos e estabilizados na V5.1 foram executados para estabelecer a linha de base de integridade:

| Suíte de Testes | Módulo / Domínio | Testes Aprovados | Tempo Médio | Status |
|---|---|---|---|---|
| `test:m01` | Estabilização e Correções Críticas | 25 pass / 0 fail | 1.8s | **VERDE** |
| `test:m02` | Ambiente e Configuração | 15 pass / 0 fail | 0.9s | **VERDE** |
| `test:m03` | Contratos Runtime e Scheduler | 22 pass / 0 fail | 1.2s | **VERDE** |
| `test:m04` | Skills Portáveis e Validação Manifests | 16 pass / 0 fail | 1.1s | **VERDE** |
| `test:m05` | Agent Runtime Nativo | 7 pass / 0 fail | 0.8s | **VERDE** |
| `test:m06` | Tool Broker & MCP Runtime | 8 pass / 0 fail | 1.0s | **VERDE** |
| `test:m07` | External Adapters Opcionais | 9 pass / 0 fail | 1.5s | **VERDE** |
| `test:m08a`| Persistência Mínima (StateDB WAL) | 10 pass / 0 fail | 1.4s | **VERDE** |
| `test:m08b`| Continuidade e Handoff Completo | 8 pass / 0 fail | 1.3s | **VERDE** |
| `test:m09a`| Fundação de Governança | 27 pass / 0 fail | 2.1s | **VERDE** |
| `test:m09b`| Governança Completa & Evidence Bus | 8 pass / 0 fail | 1.0s | **VERDE** |
| `test:m10` | Experiência CLI e TUI | 5 pass / 0 fail | 0.7s | **VERDE** |
| `test:m11` | Integração e Release Gates | 9 pass / 0 fail | 2.4s | **VERDE** |
| `test:m12` | Self-Hosting e Confiabilidade | 4 pass / 0 fail | 1.6s | **VERDE** |
| **Total V5.1** | **Suíte Integrada de Baseline** | **173 pass / 0 fail** | **~19s** | **100% PASS** |

---

## 2. Baseline de Performance e Persistência (`state.db`)

- **Tamanho Atual do Banco de Dados:** `224 KB` (`.evolveloop/state.db`).
- **Modo de Journaling:** `WAL` (`Write-Ahead Logging`), com `synchronous = NORMAL`.
- **Tempo de Abertura e Leitura de Sessão:** `< 12ms` para recuperar histórico e estados de `mso_sessions`.
- **Latência de Escrita Transacional:** `< 8ms` por transição de estado registrada.
- **Invariantes do Banco:** Zero corrupção de schema após quedas e timeouts simulados (validado no gate M08A/M08B).

---

## 3. Baseline de UX e Fragilidades Operacionais Detectadas

| Métrica / Aspecto | Valor de Baseline | Avaliação Técnica |
|---|---|---|
| **Tempo de Inicialização da TUI (`evolve`)** | ~280ms | Excelente; renderização rápida em terminal Ink. |
| **Taxa de Sucesso em Spawns com CLI Externa** | **0% (Travamento Crítico)** | Inaceitável; `cursor-agent` em `bwrap` sai com `EXIT_NONZERO`. |
| **Tempo até Estado `BLOCKED` no travamento** | ~70 segundos | Timeout do runner antes de declarar falha e bloquear. |
| **Transparência do Erro para o Usuário** | Baixa | A tela apenas reporta "Entrega bloqueada", sem detalhar o exit code do subprocesso. |
| **Consumo de Memória do Processo Orquestrador** | ~65 MB RSS | Leve e eficiente em repouso. |
