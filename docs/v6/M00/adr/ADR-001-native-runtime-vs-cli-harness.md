# ADR-001: Substituição do Harness de CLI Externa por Agent Runtime Nativo

**Status:** Aprovado para V6  
**Data:** 24 de novembro de 2026  
**Contexto:** Meta M00 — Auditoria Arquitetural  
**Decisores:** Time de Arquitetura EvolveLoop  

---

## 1. Contexto do Problema

Nas gerações V4 e V5.x, o EvolveLoop adotou o modelo de *harness externo*: o orquestrador atuava como um supervisor de processos que disparava CLIs de agentes de terceiros (`cursor-agent` ou `antigravity`) via `child_process.spawn`.

Após 4 meses de operação e múltiplos testes reais, esse padrão demonstrou falha sistemática:
- **Ausência de Controle do Loop:** O orquestrador não consegue interceptar o raciocínio intermediário, não recebe streaming de tokens e não tem controle fino de cancelamento.
- **Fragilidade em Sandboxes:** Ao confinar o CLI externo dentro de Bubblewrap (`bwrap`), o processo perde variáveis de ambiente vitais e sockets de autenticação, abortando imediatamente com `EXIT_NONZERO`.
- **Bloqueio Falso de Tarefas:** Como a governança da MSO exige integridade estrita, qualquer saída não-zero da CLI externa bloqueia a entrega imediatamente, gerando a experiência frustrante de "Delivery bloqueada" mesmo para tarefas triviais.

---

## 2. Decisão Arquitetural

Para a geração V6, fica determinado que:

1. **O EvolveLoop terá um Agent Runtime Nativo (In-Process):**
   - O orquestrador executará seu próprio loop de raciocínio ReAct / Tool-Calling diretamente em Node.js / TypeScript.
   - A comunicação com modelos de linguagem será feita via **chamadas HTTP diretas** aos endpoints dos provedores (Ollama local, FreeLLMAPI, OpenAI-compatible, OpenRouter, Anthropic), sem passar por binários CLI intermediários.
2. **Execução Direta de Ferramentas:**
   - As ferramentas (`read_file`, `write_file`, `bash`, `git`, `search`) serão executadas diretamente pelo `ToolBroker` com governança e redaction in-process.
3. **Rebaixamento das CLIs Externas:**
   - O uso de `cursor-agent` e `antigravity` via CLI deixa de ser o mecanismo principal e passa a ser estritamente um **adaptador externo opcional e não-essencial** para casos especiais.

---

## 3. Consequências

### Positivas
- **Fim dos bloqueios arbitrários por falha de subprocesso:** O orquestrador tem visibilidade completa de cada requisição HTTP e de cada chamada de ferramenta.
- **Streaming e Observabilidade Real:** O usuário verá na TUI cada pensamento, token e ferramenta sendo executada em tempo real, em vez de uma tela parada esperando um processo misterioso.
- **Independência Operacional:** O EvolveLoop passa a funcionar em qualquer máquina com Node.js e um provedor de inferência (como Ollama local), sem exigir instalação de ferramentas externas proprietárias.

### Negativas / Custos
- Exige que o EvolveLoop gerencie sua própria montagem de prompt, context window e ciclo de tool calling (já iniciado na M05 da V5.1).
