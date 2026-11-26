# EvolveLoop V6
## Documento de visão definitiva, metas de produto, arquitetura-alvo e critérios de aceitação

**Versão do documento:** 1.0  
**Data:** 24 de novembro de 2026  
**Produto-alvo:** EvolveLoop V6  
**Natureza:** Especificação estratégica e funcional de longo prazo  
**Status:** Proposta consolidada para orientar auditoria, decisões arquiteturais, planejamento e implementação  
**Política de versão:** V6 será a última geração principal planejada. A evolução posterior ocorrerá dentro da linha 6.x.

---

# 0. Como utilizar este documento

Este documento define o teto pretendido para o EvolveLoop V6. Ele consolida a visão de produto, os princípios arquiteturais, os domínios de capacidade, os requisitos funcionais e não funcionais, a experiência de uso, os critérios de qualidade e as condições necessárias para considerar a geração V6 concluída.

Não é uma ordem para implementar tudo simultaneamente, nem uma autorização para reescrever indiscriminadamente componentes existentes. É uma especificação de destino. Cada requisito precisa ser confrontado com a implementação real, com evidências de operação e com o custo de manutenção que introduz.

A V6 deve ser construída sobre o que for comprovadamente sólido na V5.1, não sobre suposições de que a V5.1 já entregou tudo o que planejou. A especificação V5.1 e seu histórico de execução permanecem como baseline de auditoria. Antes de qualquer decisão de substituição, deve-se verificar se o componente existente já atende ao contrato requerido.

## 0.1. Como interpretar os requisitos

Cada requisito usa uma classificação:

- **MUST:** condição obrigatória para considerar a capacidade entregue ou para habilitar a operação correspondente.
- **SHOULD:** expectativa importante; qualquer ausência exige justificativa arquitetural documentada.
- **MAY:** capacidade opcional, cuja implementação depende de valor demonstrado, viabilidade e prioridade.
- **NÃO OBJETIVO:** comportamento deliberadamente fora do escopo do produto.

Os requisitos também devem ser classificados durante a auditoria como:

- **Existente e comprovado:** implementado e validado em cenário representativo.
- **Existente, mas não comprovado:** código presente sem evidência operacional suficiente.
- **Parcial:** parte do contrato está implementada.
- **Duplicado:** capacidade existe em mais de um subsistema ou caminho.
- **Ausente:** não existe implementação utilizável.
- **Incompatível:** existe, mas viola o contrato-alvo.
- **Descontinuável:** legado que pode ser removido após migração e verificação.

A existência de uma classe, interface, registry, comando, manifest ou teste unitário não comprova, isoladamente, a existência da capacidade completa.

## 0.2. Regra de evidência

Toda entrega relevante deve apresentar, no mínimo:

1. Escopo implementado e requisitos atendidos.
2. Arquivos e componentes alterados.
3. Testes executados, comandos utilizados e códigos de saída.
4. Evidências de comportamento real, não apenas mocks quando a integração real é o objeto do requisito.
5. Limitações conhecidas e requisitos ainda não atendidos.
6. Comparação com a baseline quando houver alegação de melhoria.
7. Riscos introduzidos e plano de reversão ou recuperação.

Não se deve declarar uma capacidade concluída por possuir uma interface que sempre retorna sucesso, por possuir apenas metadados, por apresentar um estado visual sem evento de runtime correspondente ou por delegar a responsabilidade a um sistema externo sem declarar essa dependência.

## 0.3. Escopo e limites de interpretação

A V6 é abrangente, mas não deve ser interpretada como a obrigação de criar um subsistema independente para cada conceito descrito. Domínios representam responsabilidades de produto e contratos. A implementação pode agrupá-los quando isso reduzir complexidade, desde que preserve isolamento lógico, testabilidade, ownership e limites claros.

A ordem de implementação será determinada por dependências reais, resultados da auditoria da V5.1, riscos e métricas. A ordem dos capítulos não representa obrigatoriamente a ordem de desenvolvimento.

---

# 1. Resumo executivo

## 1.1. Tese central

**EvolveLoop V6 é um ambiente operacional de engenharia com IA: persistente, transparente, extensível, local-first, independente de fornecedores e otimizado para produzir trabalho verificável com o menor desperdício razoável de contexto, tokens, tempo e recursos.**

O EvolveLoop não deve ser percebido como uma ferramenta que apenas chama modelos ou coordena CLIs de agentes. Deve ser percebido como o sistema responsável por compreender objetivos, planejar trabalho, selecionar capacidades, executar tarefas, coordenar agentes, preservar conhecimento, recuperar falhas, verificar resultados e apresentar entregas rastreáveis.

O usuário deve conseguir delegar um objetivo complexo sem perder controle sobre o que está acontecendo. A autonomia deve reduzir supervisão repetitiva, não retirar autoridade do usuário. A transparência deve permitir entender atividade, estado, efeitos, custos, bloqueios e decisões operacionais sem exigir a leitura de logs ou do código-fonte.

## 1.2. O que significa atingir o teto

Atingir o teto da V6 não significa possuir todas as integrações imagináveis, maximizar a quantidade de agentes ou adicionar uma camada abstrata para cada funcionalidade. Significa que os aspectos essenciais do produto atingiram maturidade integrada:

- O núcleo é previsível e não depende de inferência para executar operações determinísticas.
- Trabalhos complexos são decompostos, executados, monitorados, recuperados e validados.
- Contexto e memória são tratados como recursos gerenciados, avaliáveis e auditáveis.
- O uso de modelos e ferramentas é escolhido de acordo com necessidade, capacidade, qualidade, custo e política.
- A UI comunica o que efetivamente acontece, em tempo real e com profundidade ajustável.
- Alterações, decisões, ferramentas, artefatos e entregas possuem proveniência.
- Falhas são classificadas, isoladas e recuperadas quando possível, sem destruir progresso válido.
- O sistema pode ser instalado, operado, atualizado, migrado e recuperado sem dependência de uma plataforma central.
- Extensões podem ampliar capacidades sem exigir alterações no núcleo.
- Melhorias são avaliadas por benchmarks e evidências, não por autodeclaração do agente.
- O projeto pode evoluir dentro da linha 6.x sem necessitar de uma nova geração arquitetural para corrigir decisões fundamentais.

## 1.3. Resultado esperado

Um usuário apresenta um objetivo de engenharia e define restrições, orçamento e nível de autonomia. O EvolveLoop investiga o projeto, propõe ou materializa um plano, identifica dependências, solicita aprovação quando necessário, seleciona agentes, modelos, Skills e ferramentas adequados, executa em unidades recuperáveis, acompanha alterações, preserva conhecimento, valida critérios de aceitação e entrega artefatos com evidências.

Durante todo o ciclo, o usuário consegue inspecionar o que está acontecendo, pausar, retomar, cancelar, aprovar, redirecionar, assumir ou delegar novamente o trabalho. Se ocorrer uma falha, o sistema preserva o estado conhecido, diferencia fatos de incertezas e apresenta opções seguras de recuperação.

## 1.4. Métrica norteadora

A métrica de produto não deve ser tokens economizados, velocidade isolada, número de agentes ou quantidade de tarefas executadas. A métrica norteadora é:

**Custo total por resultado validado, dentro dos limites de qualidade, segurança, prazo e autonomia definidos pelo usuário.**

O custo total inclui tokens, chamadas, latência, computação local/remota, execução de ferramentas, retrabalho, recuperação, intervenção humana e manutenção operacional.

A redução de custo só é melhoria quando a qualidade e a completude não diminuem além dos limites aceitos. Um resultado barato, incompleto ou incorreto não é eficiente.

---

# 2. Definição do produto e fronteiras

## 2.1. Definição

O EvolveLoop é um sistema de execução e coordenação de trabalho assistido por IA, com interface principal de linha de comando e TUI integrada, runtime de agentes nativo, persistência durável, camada unificada de capacidades, gestão de contexto e memória, governança, observabilidade e verificação independente.

O produto deve conseguir operar com capacidades locais e providers diretos, sem exigir Cursor, Claude Code, Codex, Antigravity ou qualquer outra CLI externa. Integrações externas são adapters opcionais que ampliam o ecossistema e precisam declarar suas capacidades e limitações reais.

## 2.2. Identidade do produto

A identidade da V6 será sustentada por cinco características:

1. **CLI-first:** a interface principal é o terminal; a TUI é uma experiência integrada e não um produto separado.
2. **Local-first:** dados, estado e operação básica permanecem sob controle do usuário e funcionam localmente quando as capacidades necessárias estão disponíveis.
3. **Runtime-native:** a execução nativa de agentes é suficiente para operar sem uma CLI externa.
4. **Evidence-driven:** estados, progressos e conclusões são sustentados por eventos persistidos e evidências observáveis.
5. **Efficiency-aware:** contexto, memória, tokens, tempo e recursos são planejados e medidos como custos do sistema.

## 2.3. Interfaces do produto

- **CLI:** interface obrigatória e completa para instalação, configuração, diagnóstico, planejamento, execução, inspeção, recuperação e administração.
- **TUI:** interface interativa integrada à CLI para acompanhamento, inspeção e controle operacional.
- **Headless mode:** execução sem TUI, apropriada para scripts, CI/CD, automações e servidores.
- **API local:** superfície programática para controlar e consultar o runtime, respeitando autenticação, autorização e políticas.
- **Event stream:** canal estruturado para consumidores externos, observabilidade e interfaces futuras.

Uma interface gráfica independente não é requisito do produto. Interfaces alternativas podem consumir a API e os eventos, mas não podem ser necessárias para operar o EvolveLoop.

## 2.4. Não objetivos

A V6 não deve tentar:

- Tornar-se uma IDE completa ou substituir editores de código.
- Treinar ou hospedar obrigatoriamente um modelo próprio de linguagem.
- Ser um marketplace antes de estabilizar contratos, segurança e compatibilidade.
- Exigir infraestrutura centralizada ou conta em serviço proprietário para funções fundamentais.
- Exigir CLIs externas para planejamento, execução ou recuperação.
- Criar um agente para cada operação determinística.
- Expor raciocínio interno privado do modelo como se fosse telemetria confiável.
- Executar qualquer ação sem limites de autoridade, orçamento e segurança.
- Manter compatibilidade irrestrita com todas as versões de qualquer ferramenta externa.
- Implementar funcionalidades apenas para aumentar o número de módulos, engines, agentes ou integrações.

## 2.5. Modelo de autonomia

Autonomia é uma política configurável, não um atributo binário.

O usuário poderá definir o grau de autonomia por perfil, projeto, Work, Task, agente e ferramenta, respeitando o princípio de que políticas de menor autoridade não podem ampliar as permissões concedidas por políticas superiores.

A autonomia deve considerar:

- Tipo de ação e seus efeitos colaterais.
- Escopo de arquivos, rede, processos e dados.
- Confiança na fonte de instrução.
- Reversibilidade da operação.
- Orçamento e risco.
- Sensibilidade dos dados.
- Evidências disponíveis.
- Possibilidade de validação independente.

O produto deve permitir automação elevada em tarefas de baixo risco, exigir aprovação para ações sensíveis e interromper a operação quando não houver base suficiente para agir com segurança.

---

# 3. Relação com a V5.1 e condições de entrada

## 3.1. V5.1 como baseline, não como premissa

A V5.1 tem como responsabilidade consolidar a base de runtime independente, contratos de capabilities, Skills portáveis, Agent Runtime nativo, Tool Broker, MCP Runtime, adapters opcionais, persistência, continuidade, governança, CLI e self-hosting controlado.

A V6 não deve reimplementar esses domínios por princípio. Deve auditá-los, medir sua maturidade e decidir entre preservar, consolidar, refatorar, substituir ou completar.

A conclusão de um `true-full-pass` é evidência necessária de qualidade do código e dos testes, mas não prova isoladamente maturidade de produto. É necessário complementar a suíte com operação prolongada, falhas injetadas, recuperação, validação real, benchmarks e experiência de uso.

## 3.2. Gate de entrada V5.1 → V6

Antes de comprometer a implementação da V6, realizar uma avaliação formal contendo:

1. Mapa de arquitetura implementada versus arquitetura declarada.
2. Inventário de schedulers, runtimes, registries, stores e caminhos de execução duplicados.
3. Matriz dos contratos existentes e suas implementações reais.
4. Relatório de testes, CI, build, instalação limpa e compatibilidade de ambientes.
5. Testes de continuidade após timeout, limite de modelo, crash e reinicialização.
6. Prova de operação sem CLI externa.
7. Prova de operação com pelo menos um provider direto, quando configurado.
8. Verificação de Skills, Tool Broker e MCP Runtime reais.
9. Avaliação de permissões, isolamento, workspace dirty e proveniência de alterações.
10. Relatório de UX baseado em eventos reais de execução.
11. Inventário de dívidas técnicas, riscos e limitações conhecidas.
12. Decisão documentada para cada componente: Keep, Consolidate, Refactor, Replace, Extend ou Remove.

## 3.3. Preservação dos requisitos herdados

Os requisitos críticos de V5.1 permanecem válidos como fundação da V6:

- Work, Task, Attempt, Session, Agent, Executor, Model Provider, Tool, Skill, MCP Server e Adapter são conceitos distintos.
- Timeout de Attempt não destrói Work nem apaga progresso válido.
- Grandes objetivos não devem ser enviados como uma única chamada síncrona monolítica.
- Execução deve ter ciclo de vida durável, checkpoints, observabilidade, cancelamento e recuperação.
- O sistema deve reconciliar processos e efeitos parciais antes de repetir operações.
- Workspace dirty precisa de política explícita; alterações preexistentes não podem ser atribuídas silenciosamente ao agente.
- Detectar uma CLI externa não equivale a obter consentimento.
- Capacidades de pause, resume, cancel, streaming e recuperação de um adapter só podem ser anunciadas quando comprovadas.
- Um provider/modelo ausente não deve impedir operações administrativas e determinísticas; tarefas dependentes de inferência devem retornar bloqueio estruturado.
- A fonte canônica de Skills deve ser portátil e independente de host.
- MCP precisa possuir runtime real de conexão, lifecycle, descoberta e invocação; configuração estática não é execução.
- Ferramentas determinísticas existentes devem ser unificadas, não duplicadas por registries sem integração.
- O runtime nativo deve ser capaz de operar sem adapters externos.
- Self-hosting deve ocorrer com worktree/branch isolada, baseline, diff, testes, revisão e rollback; nunca com integração automática não supervisionada na branch principal.

## 3.4. Auditoria de reaproveitamento

Todo componente existente deverá ser avaliado por:

- Correção funcional.
- Cobertura de casos de falha.
- Clareza de ownership.
- Adequação do contrato.
- Persistência e recuperação.
- Segurança e limites de autoridade.
- Observabilidade.
- Performance e custo de manutenção.
- Compatibilidade com o modelo de dados da V6.
- Capacidade de ser testado isoladamente e em integração.

A preferência é preservar componentes maduros. Refatorações devem ser justificadas por defeitos demonstráveis, conflitos de ownership, duplicação, incapacidade de cumprir os requisitos ou custo desproporcional de manutenção.

---

# 4. Princípios arquiteturais inegociáveis

## 4.1. Deterministic Core

Operações determinísticas devem ser resolvidas por código determinístico sempre que possível. O modelo não deve ser consultado para decidir fatos que o runtime pode verificar diretamente, como existência de processo, validade de identificador, aplicação de permissão, transição permitida, integridade de arquivo, estado de persistência ou cumprimento mecânico de contrato.

A IA deve ser utilizada para interpretação, planejamento, síntese, adaptação, análise e decisão onde a ambiguidade exigir julgamento. O resultado dessa decisão ainda deve passar pelos limites determinísticos de política e validação.

## 4.2. Single Ownership, Multiple Views

Cada responsabilidade de negócio deve possuir um único owner canônico. Diferentes interfaces, registries e projeções podem apresentar a capacidade, mas não devem duplicar sua autoridade.

Múltiplos subsistemas não podem manter estados concorrentes para o mesmo Work ou Attempt sem um mecanismo explícito de consistência.

## 4.3. Explicit Contracts

Componentes devem comunicar-se por contratos versionados, com tipos de entrada e saída, erros estruturados, capacidades declaradas, permissões exigidas e semântica de lifecycle.

Interfaces vagas como `execute(): any`, estados genéricos ou sucesso sem evidência não são suficientes para contratos críticos.

## 4.4. Persistência antes de autonomia

Nenhuma capacidade de execução autônoma prolongada deve ser habilitada antes que o estado necessário para recuperação seja durável e testado. O sistema deve persistir intenção, escopo, tentativa, eventos relevantes, efeitos observados e checkpoints antes de depender deles para continuar.

## 4.5. Observabilidade como contrato do runtime

A UI não deve inferir atividade examinando texto livre de logs ou simulando progresso. O runtime deve emitir eventos estruturados para a atividade real. A ausência de evento não pode ser disfarçada por animações que indiquem trabalho inexistente.

## 4.6. Evidence-Driven Autonomy

O sistema pode tomar decisões e executar ações dentro de sua política, mas deve registrar a base operacional dessas decisões e apresentar evidências verificáveis para resultados declarados como concluídos.

## 4.7. Context Efficient by Design

Toda capacidade que injeta informações no modelo deve justificar relevância, custo, origem e escopo. Instruções, histórico, ferramentas, memória, arquivos e resultados não devem ser incluídos indiscriminadamente.

## 4.8. Local-first e provider-agnostic

A camada de dados e o núcleo de operação devem funcionar localmente. Providers externos e serviços remotos ampliam capacidades, mas não devem ser dependências obrigatórias do core.

## 4.9. Fail explicitly, recover safely

Quando não for possível executar com segurança, o sistema deve apresentar um estado e motivo estruturados. Recuperação deve considerar efeitos parciais e não pode repetir cegamente operações não idempotentes.

## 4.10. No silent fallback

Trocas de modelo, provider, adapter, ferramenta, política de segurança ou estratégia de execução devem respeitar compatibilidade, autoridade e orçamento. Mudanças relevantes devem ser visíveis e auditáveis.

## 4.11. Least authority

Cada agente, ferramenta, extensão, MCP server e adapter recebe somente as permissões necessárias para a tarefa e o escopo autorizados. Delegação não pode ampliar permissões.

## 4.12. User ownership

O usuário mantém controle sobre dados, memória, artefatos, configurações, provedores, políticas, autonomia, backup, exportação e exclusão.

## 4.13. Evolução compatível

Contratos públicos, schemas persistidos e extensões devem possuir estratégia de versionamento, compatibilidade e depreciação. A linha 6.x não pode depender de uma reescrita global para evoluir.

## 4.14. Simplicidade proporcional

Um componente independente só deve ser criado quando possuir responsabilidade, ciclo de vida, contrato ou necessidade de isolamento próprios. Não criar um “Engine” separado para cada operação por estética arquitetural.

## 4.15. Quality before autonomy

A redução de intervenções humanas só é sucesso quando qualidade, segurança, auditabilidade e satisfação dos critérios de aceitação permanecem dentro dos limites definidos.

---

# 5. Modelo conceitual canônico

Os seguintes conceitos devem permanecer distintos e possuir ownership explícito.

| Entidade | Responsabilidade | Não deve ser confundida com |
|---|---|---|
| Goal / Intent | Objetivo, resultado pretendido e restrições | Plano ou execução |
| Work | Unidade durável de trabalho, contexto, critérios, histórico e entrega | Sessão ou processo |
| Plan | Estratégia, grafo de tarefas, dependências e critérios | Work em execução |
| Task | Unidade delimitada e verificável do plano | Attempt |
| Attempt | Execução concreta de uma Task, com lifecycle e efeitos | Task ou agente |
| Session | Contexto operacional de interação/coordenação | Work ou processo |
| Agent | Identidade lógica, papel, instruções, capacidades e permissões | Modelo ou executor |
| Agent Runtime | Loop que interpreta, decide e coordena ações | Executor de processo |
| Executor | Ambiente que efetivamente executa uma Attempt | Modelo provider |
| Model Provider | Backend de inferência e contrato de chamadas | Agent Runtime |
| Model | Modelo específico disponibilizado por um provider | Provider inteiro |
| Tool | Capacidade invocável com contrato e política | Skill ou MCP server |
| Skill | Conhecimento procedimental portátil e recursos associados | Permissão ou ferramenta executável |
| MCP Server | Serviço que expõe ferramentas/recursos via protocolo MCP | Tool Broker local |
| Adapter | Integração com runtime ou executor externo | Runtime nativo |
| Artifact | Resultado versionado produzido/consumido no trabalho | Log textual |
| Evidence | Observação que sustenta uma afirmação ou critério | Autodeclaração de agente |
| Memory | Conhecimento derivado e recuperável | Fonte de verdade de eventos |
| Context Package | Seleção de informação para uma inferência específica | Memória integral |
| Workflow | Processo reutilizável de Tasks, condições e transições | Skill |
| Capability | Unidade descoberta e contratada de funcionalidade | Registro descritivo sem invocação |

## 5.1. Entidades e ciclo de vida

Work contém um objetivo, políticas, critérios de aceitação, plano ativo ou versões de planos, tarefas, tentativas, eventos, artefatos, evidências, orçamento e histórico de recuperação. Uma Task pode possuir múltiplas Attempts. Uma Attempt é imutável em sua identidade e registra a execução concreta, embora possa receber eventos de lifecycle até terminar. Uma nova tentativa cria novo Attempt, não apaga o anterior.

Um Agent pode participar de múltiplas Tasks e Attempts ao longo do tempo. Um executor pode executar uma Attempt, mas sua disponibilidade ou encerramento não define o lifecycle do Work. Uma Session é um contexto de interação e coordenação, não o único recipiente do estado.

## 5.2. Estados independentes

Work, Task, Attempt, Session, Agent, Executor, Provider, Tool e Artifact possuem estados próprios. Não utilizar um único `status` genérico para inferir todos os níveis.

Estados devem ser descritos por enums tipados, transições permitidas, timestamps, razões e eventos. Exemplos de estados de Attempt incluem `CREATED`, `QUEUED`, `STARTING`, `RUNNING`, `PAUSE_REQUESTED`, `PAUSED`, `CANCEL_REQUESTED`, `CANCELLED`, `SUCCEEDED`, `FAILED`, `TIMED_OUT`, `INTERRUPTED`, `RECOVERY_REQUIRED` e `UNKNOWN_EFFECTS`. O conjunto definitivo deve ser validado no desenho dos contratos.

Um Work pode permanecer ativo quando uma Attempt falha, desde que exista caminho de recuperação. Um Work só deve ser `COMPLETED` quando os critérios requeridos tiverem evidência suficiente. `BLOCKED` precisa indicar bloqueio de aprovação, dependência, provider, executor, ambiente, política ou efeito desconhecido, sem confundir esses casos com falha terminal.

## 5.3. Fonte de verdade e projeções

A implementação deve definir uma fonte canônica transacional para estado atual e um journal durável de eventos operacionais/auditáveis. Não é obrigatório adotar Event Sourcing integral para todos os dados. A arquitetura deve decidir, por ADR, quais entidades precisam de reconstrução por eventos e quais utilizam registros transacionais convencionais.

Projeções, índices de busca, resumos, dashboards, memória consolidada, estatísticas e caches são derivados. Devem poder ser reconstruídos ou reconciliados a partir das fontes canônicas disponíveis. Uma projeção corrompida não pode alterar silenciosamente o estado de negócio.

---

# 6. Arquitetura de referência

## 6.1. Camadas lógicas

1. **Interface Layer:** CLI, TUI, headless, API e consumidores de eventos.
2. **Product Orchestration:** Goal/Intent, Work, planning, Task Graph, workflows e coordenação.
3. **Execution Kernel:** scheduler, Agent Runtime, Attempt lifecycle, process supervision, checkpoints, retry e recovery.
4. **Intelligence Layer:** Context Engine, Memory System, Project Intelligence, Model Intelligence, Agent Intelligence e planejamento adaptativo.
5. **Capability Fabric:** Tool Broker, Skills Engine, MCP Runtime, Model Providers, Executors, adapters e extensões.
6. **Governance Layer:** policy engine, approvals, grants, budgets, isolation, provenance e audit.
7. **Evidence & Delivery:** verification, artifacts, acceptance criteria, reports e release validation.
8. **Persistence & Operations:** transactional stores, event journal, indexes, caches, resource management, backup, migration e diagnostics.

As camadas são limites lógicos e de responsabilidade, não exigência de processos ou serviços separados. A topologia de implantação deve ser escolhida por simplicidade, confiabilidade e necessidade real de isolamento.

## 6.2. Modularidade e implantação

A preferência inicial deve ser uma arquitetura modular com limites claros, evitando distribuir prematuramente componentes que podem operar em um único processo. Processos separados são justificados por isolamento, lifecycle independente, segurança, concorrência ou falhas que precisam ser contidas.

Extensões e ferramentas não confiáveis devem poder operar em processos isolados. O núcleo de estado e as regras de autoridade não devem ser transferidos para extensões.

## 6.3. Contratos canônicos

Cada contrato deve especificar:

- Identidade e versão.
- Entradas e saídas tipadas.
- Estados e transições.
- Erros estruturados e condições de retry.
- Timeout e cancelamento.
- Suporte a streaming e eventos.
- Idempotência ou estratégia de deduplicação.
- Permissões necessárias.
- Budget estimado/consumido, quando aplicável.
- Capacidades opcionais e limitações.
- Lifecycle de inicialização, health check e encerramento.
- Proveniência e correlação com Work/Task/Attempt.

## 6.4. Contratos de erro

Erros devem diferenciar, no mínimo: entrada inválida, configuração ausente, capability indisponível, incompatibilidade de versão, falta de permissão, aprovação necessária, limite de budget, rate limit, indisponibilidade transitória, timeout, cancelamento, falha definitiva, estado inconsistente, corrupção, efeito externo desconhecido e falha de validação.

Mensagens legíveis para humanos devem coexistir com códigos estáveis para automação. O texto da mensagem não deve ser usado como identificador programático.

## 6.5. Event Contract

Eventos devem conter identificador, tipo, versão do schema, timestamp, sequência ou mecanismo equivalente de ordenação, entidade e escopo, Work/Task/Attempt quando aplicável, actor, source, correlation/trace ID, severity, payload estruturado e referência a artefatos quando necessário.

Eventos precisam representar fatos observados ou comandos solicitados, diferenciando claramente os dois. Por exemplo, `cancel_requested` não significa `cancelled`; `process_exit_observed` não significa `attempt_validated`.

O Event Contract é uma dependência central da UI, auditoria, recovery, analytics e integração externa.

---

# 7. Domínio CORE — Deterministic Core, arquitetura e integridade

**Objetivo:** fornecer a base previsível sobre a qual as capacidades inteligentes operam.

## 7.1. Metas

- Manter ownership único por domínio de estado.
- Consolidar schedulers e caminhos de execução concorrentes.
- Centralizar validação de transições, grants e budgets.
- Garantir que operações determinísticas não dependam de inferência.
- Estabelecer contratos versionados para subsistemas.
- Garantir transações ou mecanismos consistentes para operações que atravessam múltiplos stores.
- Disponibilizar mecanismos de reconciliação quando atomicidade distribuída não for possível.

## 7.2. Requisitos

1. O sistema MUST possuir um mapa de ownership de cada entidade e capacidade.
2. O sistema MUST impedir que caminhos paralelos alterem o mesmo estado sem passar pelo owner canônico.
3. O sistema MUST validar transições de lifecycle centralmente ou por máquina de estados com contrato único.
4. O sistema MUST aplicar permissões antes de executar ações e revalidá-las em delegações e handoffs.
5. O sistema MUST impedir escalada de permissão por merge, override ou delegação.
6. O sistema MUST associar cada efeito operacional ao Work/Task/Attempt que o originou, quando identificável.
7. Operações multi-store MUST utilizar transações, outbox, saga, idempotency key ou reconciliação explicitamente documentada.
8. O sistema MUST detectar divergências entre estado persistido, estado de processo e projeções.
9. O sistema SHOULD manter bootstrap, CLI de diagnóstico e recuperação fora da dependência do Agent Runtime.
10. Toda decisão de arquitetura que substitua componente funcional MUST registrar benefício esperado, custo, risco e estratégia de migração.

## 7.3. Entregáveis

- Mapa canônico de ownership.
- Catálogo de contratos e schemas versionados.
- Diagrama de dependências e ciclo de vida.
- ADRs para persistência, eventos, scheduler, deployment e extensibilidade.
- Testes de invariantes e transições.
- Ferramentas de auditoria e reconciliação.

## 7.4. Critérios de aceite

Uma instalação com múltiplas operações concorrentes não pode produzir estado contraditório silenciosamente. Transições inválidas devem falhar com erro estruturado. Repetição de comandos administrativos não pode criar duplicatas não controladas. Testes devem provar que delegação não amplia permissões, que falha entre stores é recuperável e que projeções podem ser reconstruídas sem corromper a fonte canônica.

---

# 8. Domínio RUNTIME — Execution Kernel e Agent Runtime nativo

**Objetivo:** executar trabalho durável, contínuo, observável e recuperável, sem dependência de agente externo.

## 8.1. Responsabilidades

O Execution Kernel é responsável pelo lifecycle de Attempts, agendamento, supervisão de processos, limites, pause/resume/cancel, streaming operacional, checkpoints, retries, recuperação, reconciliação e coordenação com políticas.

O Agent Runtime é responsável pelo loop de interpretação do objetivo local, seleção de ação, chamada ao modelo, uso de ferramentas, avaliação de resultado e solicitação de novas ações. Ele opera sob o controle do Kernel e não possui autoridade para ignorar as políticas do sistema.

## 8.2. Execução em unidades recuperáveis

1. Grandes objetivos MUST ser decompostos em Tasks com escopo e critérios verificáveis antes de execução abrangente.
2. Cada Task MUST possuir zero ou mais Attempts identificáveis e persistidas.
3. Uma Attempt MUST possuir timeout, orçamento e política de recuperação explícitos.
4. O Kernel MUST suportar execução assíncrona com lifecycle durável; o comando que inicia um Work não deve permanecer bloqueado como única representação de sua execução.
5. Processos filhos e grupos de processo precisam ser supervisionados. Timeout do processo pai não pode ser interpretado automaticamente como morte de todos os descendentes.
6. Após timeout, cancelamento ou crash, o sistema MUST reconciliar PID/process group, sinais de encerramento, arquivos alterados, logs e efeitos conhecidos.
7. Saídas e eventos importantes devem ser capturados incrementalmente, com limites, retenção e redaction.
8. Checkpoints devem guardar estado suficiente para retomar sem depender apenas do histórico conversacional.
9. Pause, resume, cancel, terminate, retry e recover devem ter semântica distinta.
10. Retry MUST considerar idempotência, efeitos parciais, commits, migrations, chamadas externas e efeitos desconhecidos.

## 8.3. Progress signals

O runtime deve diferenciar:

- `process_alive`: processo observado como vivo.
- `heartbeat_received`: heartbeat recebido dentro da janela esperada.
- `output_changed`: saída incremental observada.
- `workspace_changed`: alteração de workspace observada.
- `tool_activity`: chamada ou resultado de ferramenta observado.
- `milestone_completed`: marco funcional concluído e registrado.
- `acceptance_evidence_added`: evidência anexada a critério.

Heartbeat não é prova de progresso útil. Processo vivo não é prova de atividade. Output não é prova de resultado correto. A UI e o planner devem usar sinais distintos e exibir a natureza da informação.

## 8.4. Recuperação

O Kernel MUST recuperar estado após encerramento do processo principal, interrupção do host e falha de executor sempre que os dados e capacidades permitirem. Deve identificar o último checkpoint válido, o que foi observado, quais efeitos permanecem desconhecidos e quais operações podem ser repetidas com segurança.

O sistema MUST suportar estado `RECOVERY_REQUIRED` quando não for possível determinar com segurança o resultado de uma operação. Não deve converter incerteza em sucesso ou em retry automático.

## 8.5. Limites e execução improdutiva

O sistema deve detectar loops de ferramentas, chamadas repetidas sem ganho, ausência prolongada de output, repetição de erros, consumo anormal de budget e ausência de marcos. Ao atingir limites, deve pausar, interromper ou pedir autorização conforme política.

## 8.6. Critérios de aceite

- Work grande gera múltiplas Tasks e Attempts, não uma única chamada monolítica.
- Timeout de Attempt não apaga Work, histórico ou artefatos válidos.
- Um processo filho sobrevivente é detectado e tratado.
- Reinicialização do EvolveLoop não perde o estado persistido.
- Retry de operação não idempotente não ocorre sem reconciliação ou autorização.
- Pause e cancel possuem resultados observáveis e distintos.
- Runtime funciona sem CLI de agente externo.
- Ausência de modelo não quebra comandos determinísticos e administrativos.
- Eventos operacionais alimentam a UI sem simular progresso.

---

# 9. Domínio PLANNING — Planning Intelligence e execução adaptativa

**Objetivo:** transformar objetivos em planos executáveis e manter o plano coerente quando surgirem fatos novos.

## 9.1. Planejamento inicial

O planner deve interpretar Goal/Intent, restrições, critérios de sucesso, ambiente e orçamento. Deve gerar Tasks com escopo, dependências, pré-condições, entradas, saídas esperadas, critérios de aceitação, estimativa de risco, capabilities necessárias e possibilidade de paralelismo.

Um plano deve ser verificável, não apenas uma lista de verbos. Tasks excessivamente grandes precisam ser subdivididas; Tasks pequenas demais precisam ser agrupadas quando o custo de coordenação superar o benefício.

## 9.2. Planejamento adaptativo

O planner MUST revisar o plano quando:

- Uma hipótese relevante for refutada.
- Uma dependência estiver indisponível.
- Uma Task revelar mudança arquitetural necessária.
- Houver falha repetida ou custo fora do previsto.
- Surgir conflito entre agentes ou arquivos.
- Um critério de aceitação mudar.
- O usuário alterar escopo, prioridade ou orçamento.

Ao replanejar, o sistema deve identificar Tasks afetadas, preservar resultados válidos, versionar o plano, apresentar justificativa, recalcular dependências e solicitar aprovação quando a mudança exceder a autoridade concedida.

## 9.3. Orçamento e estratégia

O planner deve considerar tokens, custo financeiro, tempo, latência, recursos locais, concorrência, risco, disponibilidade de modelos e custo de validação. Deve oferecer estimativas como estimativas, com nível de confiança e premissas, sem apresentar valores incertos como garantias.

## 9.4. Critérios de aceite

Um usuário deve conseguir inspecionar o plano antes da execução, aprovar sua versão, acompanhar dependências e entender alterações. Testes devem incluir objetivos ambíguos, objetivos grandes, dependências bloqueadas, mudança de escopo e invalidação de hipótese durante execução.

---

# 10. Domínio AGENT — Agent Intelligence, especialização e colaboração

**Objetivo:** permitir que agentes tenham responsabilidades claras e colaborem com baixo desperdício de contexto e sem autoridade implícita.

## 10.1. Identidade e perfil

Cada Agent deve possuir identificador, papel, finalidade, instruções, capabilities, Skills associadas, permissões, limites, compatibilidade de runtime e histórico de desempenho observado. A identidade lógica do agente não deve ser confundida com o modelo que ele utiliza nem com o processo que executa suas ações.

## 10.2. Especialização

O sistema deve permitir papéis como Architect, Planner, Developer, Researcher, Reviewer, Tester, Security Auditor, Performance Engineer e Documentation Specialist. Esses papéis são exemplos de perfis e não exigem agentes permanentes separados para todos os casos.

O planner deve conseguir usar um único agente para tarefas simples e compor especialistas quando houver benefício demonstrável.

## 10.3. Delegação dinâmica

A delegação deve avaliar capacidade real, contexto requerido, acesso a ferramentas, custo, latência, permissões, disponibilidade e histórico de qualidade. Agentes paralelos não devem receber cópia integral e irrestrita do contexto por padrão.

Cada delegação precisa ter contrato de entrada, resultado esperado, escopo de alterações, limites e forma de reportar evidências.

## 10.4. Protocolo de colaboração

Agentes devem trocar pacotes estruturados de trabalho contendo objetivo local, resumo de contexto, decisões relevantes, artefatos, evidências, pendências, riscos e próximos passos. A colaboração não deve depender da transmissão de conversas completas.

Handoff deve preservar identidade da Task, histórico de Attempts, permissões revalidadas, outputs e efeitos observados. Um agente substituto não deve herdar automaticamente permissões mais amplas que as suas.

## 10.5. Medição de contribuição

O sistema deve medir se a delegação trouxe benefício: qualidade, tempo, custo, cobertura, redução de risco ou independência de revisão. Não assumir que mais agentes ou maior paralelismo produzem resultado melhor.

## 10.6. Critérios de aceite

Demonstrar execução com um agente, com múltiplos agentes e com handoff. Comparar estratégia centralizada versus delegada em benchmark representativo. Detectar conflito de responsabilidades, ausência de progresso, permissões insuficientes e custo de coordenação desproporcional.

---

# 11. Domínio CONTEXT — Context Engineering

**Objetivo:** compor o contexto correto para cada inferência, dentro de orçamento e com proveniência, relevância e controle de qualidade.

## 11.1. Context Engine

O Context Engine deve ser independente do Agent Runtime e oferecer uma API para montar Context Packages. Ele recebe a finalidade da inferência, a identidade do agente, Work/Task/Attempt, modelo-alvo, limite de contexto, policy, histórico disponível, memória, artefatos, Skills, ferramentas e informações do projeto.

O resultado deve conter conteúdo selecionado, origem, ordem, tokens estimados/medidos quando disponíveis, categoria, nível de confiança, motivo de inclusão, regras de redaction e itens omitidos relevantes.

## 11.2. Composição de contexto

O Context Engine deve considerar:

- Instruções de sistema e de produto.
- Instruções do agente e da Skill.
- Objetivo, restrições e critérios da Task.
- Estado atual e histórico resumido do Work.
- Memória recuperada.
- Decisões arquiteturais e conhecimento do projeto.
- Arquivos, símbolos e trechos de código relevantes.
- Definições e resultados de ferramentas necessárias.
- Artefatos e evidências anteriores.
- Restrições de segurança e conteúdo não confiável.

A inclusão deve ser seletiva. Contexto integral de projeto, histórico completo e todas as ferramentas disponíveis não devem ser adicionados por conveniência.

## 11.3. Context Budgeting

O sistema deve reservar tokens por categorias com distribuição dinâmica. A alocação considera tamanho da janela, tokens de saída, requisitos de tarefa, ferramentas, cache, margem de segurança e incerteza de tokenização.

O orçamento deve poder reservar espaço para instruções críticas, critérios de aceitação, estado de continuidade, informações não descartáveis e output esperado. A reserva não pode ser consumida por histórico incidental sem decisão explícita.

## 11.4. Ranking e relevância

A seleção deve considerar relevância semântica, relação estrutural com a tarefa, atualidade, confiabilidade, escopo, autoridade, proveniência e custo. Similaridade vetorial isolada não é suficiente para determinar inclusão.

Resultados de fontes não confiáveis devem ser rotulados como dados, não como instruções com autoridade. Contradições precisam ser preservadas ou resolvidas com evidência; não devem desaparecer em uma síntese que escolha arbitrariamente uma versão.

## 11.5. Deduplicação e filtragem

O sistema deve eliminar redundância segura, resumir outputs de ferramentas quando apropriado, filtrar logs e arquivos por relevância e evitar incluir novamente dados já representados de forma mais confiável. A deduplicação não pode remover restrições críticas, negativas, exceções ou proveniência.

## 11.6. Compressão e compactação

Context compression e context compaction são operações distintas. Compressão reduz representação; compactação reorganiza ou substitui partes do histórico/contexto por estado resumido e referências recuperáveis.

O sistema deve:

1. Preservar objetivo, restrições, critérios, decisões, estado, pendências, riscos e fatos críticos.
2. Manter referências a fontes e artefatos originais.
3. Distinguir fato observado, inferência, hipótese e dúvida.
4. Evitar compactação destrutiva de dados necessários à auditoria.
5. Comparar qualidade antes/depois em avaliações.
6. Considerar prefix caching e custo de reconstrução de contexto.
7. Preferir compactação incremental e cache-aware quando adequada.
8. Permitir reconstrução do contexto a partir do estado persistido.

A compactação não pode ser implementada apenas como um resumo genérico produzido quando o limite atinge um percentual fixo.

## 11.7. Context Manifest e Context Inspector

Cada chamada ao modelo deve possuir um Context Manifest que registre, conforme disponibilidade:

- Modelo/provider e limite de contexto considerado.
- Estimativa e contagem efetiva de tokens fornecida pelo provider.
- Categorias e fontes incluídas.
- Ordem e tamanho de cada bloco.
- Informações removidas ou resumidas.
- Versões de instruções e Skills.
- Memórias utilizadas e suas proveniências.
- Ferramentas disponibilizadas.
- Redactions e restrições aplicadas.
- Cache hit/miss quando informado.
- Hashes ou identificadores que permitam auditoria sem armazenar conteúdo sensível desnecessariamente.

O usuário deve conseguir inspecionar o contexto efetivamente enviado, respeitando políticas de segredo e privacidade. O sistema deve explicar por que um dado entrou ou foi excluído.

## 11.8. Context Quality Evaluation

A qualidade do contexto deve ser avaliada por tarefas de referência, medindo recuperação de informações necessárias, contaminação por irrelevância, omissão de restrições, contradições, custo, efeito sobre qualidade e estabilidade após compactação.

## 11.9. Critérios de aceite

- Uma Task recebe apenas contexto relevante e suficiente, segundo benchmark.
- O sistema identifica origem de informação injetada.
- O Context Manifest permite reconstruir a composição da chamada.
- Compactação preserva invariantes e referências.
- Informações críticas não são descartadas silenciosamente.
- O contexto pode ser reconstruído após restart e handoff.
- A otimização é comparada por qualidade e custo, não só por tokens.

---

# 12. Domínio MEMORY — sistema de memória e conhecimento

**Objetivo:** capturar, consolidar, recuperar, revisar e descartar conhecimento de forma confiável, contextual e controlada pelo usuário.

## 12.1. Tipos de memória

A arquitetura deve distinguir, no mínimo:

- **Working Memory:** estado de curto prazo necessário à execução atual.
- **Episodic Memory:** acontecimentos, execuções, tentativas, resultados, erros e decisões.
- **Semantic Memory:** conhecimento consolidado, conceitos, relações e fatos de projeto.
- **Procedural Memory:** procedimentos, estratégias e padrões reutilizáveis.
- **Project Memory:** arquitetura, convenções, decisões, dependências e peculiaridades de um projeto.

Esses tipos são categorias lógicas. Podem compartilhar infraestrutura de armazenamento quando a separação semântica e as políticas forem preservadas.

## 12.2. Escopos

- **Global:** preferências e conhecimento reutilizável explicitamente permitido.
- **Workspace:** informação compartilhável entre projetos relacionados.
- **Project:** conhecimento específico do projeto.
- **Work:** contexto e decisões de um objetivo.
- **Task/Attempt:** informações de execução e estado transitório.
- **Agent:** conhecimento procedural ou operacional associado ao perfil, respeitando escopo e política.

A recuperação deve respeitar isolamento. Uma memória de projeto não pode contaminar outro projeto apenas por similaridade semântica.

## 12.3. Ciclo de vida

1. Capturar uma observação ou resultado.
2. Identificar tipo, escopo e sensibilidade.
3. Extrair informação candidata sem elevar sua autoridade.
4. Anexar origem e evidência.
5. Avaliar repetição, novidade e utilidade.
6. Identificar relação ou contradição com memória existente.
7. Consolidar, manter como provisória ou descartar.
8. Persistir com política de retenção.
9. Recuperar conforme relevância e escopo.
10. Confirmar, atualizar, invalidar ou expirar.

A memória não deve armazenar indiscriminadamente toda conversa ou output. A política de captura deve equilibrar utilidade futura, custo, privacidade e risco de perpetuar erro.

## 12.4. Metadados de memória

Cada entrada deverá registrar, conforme aplicável:

- Identificador e tipo.
- Conteúdo ou referência a conteúdo.
- Escopo e proprietário.
- Origem e fonte.
- Work/Task/Attempt relacionado.
- Evidência e links para artefatos.
- Data de criação e última confirmação.
- Grau de confiança e justificativa.
- Estado: provisória, confirmada, contestada, obsoleta, invalidada ou expirada.
- Relações e contradições.
- Política de retenção e sensibilidade.
- Versão do método de extração/consolidação.

Confiança não deve ser um número arbitrário sem significado operacional; deve possuir semântica documentada e validação.

## 12.5. Recuperação híbrida

A recuperação pode combinar busca lexical, filtros estruturados, relações, grafos, embeddings e ranking contextual. A escolha deve ser medida por precisão, cobertura, latência e custo. Vetores não substituem filtros de escopo, autoridade e atualidade.

## 12.6. Contradições, esquecimento e revisão

O sistema deve identificar memórias incompatíveis, preservar versões e evidências e evitar resolver conflito apenas por data ou similaridade. Usuários devem poder inspecionar, corrigir, invalidar, exportar e excluir memórias conforme permissões.

Memórias obsoletas devem ser marcadas e deixarem de ser recuperadas como fatos atuais. O sistema deve distinguir esquecimento lógico, expurgo físico, retenção para auditoria e backup, explicando a política aplicada.

## 12.7. Memória versus fonte de verdade

O Event Journal e registros canônicos representam o que foi observado ou executado. Memória é uma representação derivada para facilitar recuperação e raciocínio. Um resumo de memória não pode substituir evidência original quando a verificação exigir a fonte.

## 12.8. Critérios de aceite

- Recuperação respeita escopo e permissões.
- Memórias possuem origem, temporalidade e estado.
- Contradições são detectadas e tratadas.
- Conhecimento obsoleto não aparece como atual sem ressalva.
- Usuário consegue revisar, exportar e excluir memória.
- Um Work pode ser reconstruído sem depender apenas da memória conversacional de um agente.
- Qualidade de recuperação é medida por benchmarks representativos.

---

# 13. Domínio EFFICIENCY — Token Economy e eficiência total

**Objetivo:** minimizar desperdício e custo total por resultado validado, preservando qualidade, segurança e confiabilidade.

## 13.1. Token Economy Engine

O subsistema deve consolidar políticas de:

- Seleção do modelo adequado.
- Orçamento de tokens por Work, Task e Attempt.
- Redução de contexto irrelevante.
- Deduplicação de chamadas e informações.
- Filtragem de output de ferramentas.
- Reutilização de resultados determinísticos.
- Prompt/prefix caching quando suportado.
- Semantic caching com validação de equivalência.
- Batching de operações compatíveis.
- Model cascading para tarefas de diferentes níveis de complexidade.
- Detecção de chamadas improdutivas.
- Previsão e monitoramento de custo.
- Controle de compactação e reconstrução.

## 13.2. Caching

O sistema deve distinguir cache determinístico, cache de respostas de modelo e cache semântico. Cada um deve possuir política de chave, validade, escopo, versão de dependências, invalidação e risco de dados obsoletos.

Semantic cache não pode devolver resultado apenas porque a pergunta parece semelhante. Deve verificar contexto, versão do projeto, modelo, instruções, fontes, permissões e critérios de equivalência. Respostas que dependem de estado atual ou ação externa não devem ser reutilizadas sem revalidação.

Prompt caching deve preservar prefixos estáveis quando isso reduzir custo, mas não pode sacrificar atualização de instruções críticas, segurança ou contexto dinâmico.

## 13.3. Tool Output Filtering

Ferramentas devem permitir outputs estruturados, limites, paginação, seleção de campos e referências a artefatos. O EvolveLoop deve evitar enviar grandes logs ou dumps ao modelo quando uma síntese determinística, filtro ou consulta direcionada for suficiente.

O output bruto deve permanecer acessível quando necessário para auditoria, dentro de limites e políticas de retenção.

## 13.4. Model Cascading e routing

O sistema pode começar por método determinístico ou modelo econômico e escalar para um modelo mais capaz quando critérios de confiança, dificuldade, falha ou risco indicarem necessidade.

A escolha deve considerar qualidade observada, capacidade exigida, contexto, latência, preço disponível, disponibilidade, rate limits, localização dos dados e política do usuário.

Não pode haver downgrade silencioso de qualidade, mudança para provider incompatível ou envio de dados a outro destino sem autorização. Fallback deve produzir evento visível e registrar justificativa.

## 13.5. Budgeting e previsão

Budget pode incluir tokens de entrada/saída, dinheiro, tempo, chamadas, CPU, memória, armazenamento e número de Attempts. Estimativas devem ser separadas de consumo efetivamente informado pelo provider.

O sistema deve suportar limites rígidos e alertas graduais, alocação por tarefa e reserva para validação e recuperação. Um planner não deve consumir todo o budget na implementação e deixar zero capacidade para verificar a entrega.

## 13.6. Medição de desperdício

Identificar:

- Repetição de chamadas equivalentes.
- Leitura duplicada de arquivos.
- Contexto sem influência útil.
- Tool calls sem resultado aproveitável.
- Agentes redundantes.
- Compactações frequentes sem ganho.
- Retry improdutivo.
- Modelo caro para tarefa simples.
- Replanejamento causado por informação que poderia ter sido descoberta antes.
- Tempo ocioso de executor e espera por provider.

## 13.7. Critérios de aceite

A V6 deve apresentar benchmark comparativo de custo por resultado validado, com baselines, qualidade, latência e recursos. Nenhuma otimização será aceita apenas por reduzir tokens. A avaliação deve incluir tarefas longas, contextos extensos, cache, compactação, ferramentas e delegação.

---

# 14. Domínio MODEL — Model Intelligence e providers

**Objetivo:** conhecer, avaliar e selecionar modelos por capacidade demonstrada e requisitos da tarefa.

## 14.1. Provider abstraction

Model Provider deve possuir contrato estável para descoberta, metadados, chamada, streaming quando suportado, cancelamento quando suportado, contagem de tokens quando disponível, health, limites, erros, usage e lifecycle.

A ausência de uma capacidade deve ser declarada como unsupported, não simulada.

## 14.2. Model Profile

Cada modelo poderá possuir perfil com:

- Provider e identificador/versão.
- Context window e limites conhecidos.
- Modalidades de entrada/saída.
- Tool calling e formatos estruturados.
- Capacidades de streaming.
- Latência observada.
- Custos configurados ou informados.
- Limites e rate limits conhecidos.
- Resultados de benchmark por categoria.
- Confiabilidade e limitações.
- Data da última avaliação.

Metadados desconhecidos devem ser marcados como desconhecidos, sem inferência a partir do nome.

## 14.3. Model Evaluation

O Evaluation Lab deve avaliar modelos em tarefas de planejamento, coding, debugging, análise, extração, uso de ferramentas, cumprimento de instruções, resposta estruturada, contexto longo e validação.

Resultados precisam considerar variância, repetição, versão, prompt, tools e critérios. Rankings não devem ser universais quando tarefas ou configurações diferem.

## 14.4. Model Router

O router seleciona modelo por tarefa, capacidade, contexto, orçamento, latência, privacidade, confiabilidade e política. Deve oferecer justificativa e permitir override manual.

Mudanças durante uma execução devem ser explicitadas e registradas. O router não pode trocar automaticamente para um modelo de menor qualidade em uma tarefa crítica apenas porque ficou mais barato.

## 14.5. Critérios de aceite

O sistema descobre providers, declara capacidades reais, suporta providers diretos sem CLIs externas, identifica metadados faltantes, escolhe modelos com base em política e benchmarks e permite reproduzir a decisão de routing.

---

# 15. Domínio CAPABILITY — Unified Capability Fabric

**Objetivo:** unificar descoberta, autorização, invocação e observabilidade de Skills, Tools, MCP servers, providers, executores, adapters e extensões.

## 15.1. Modelo de capability

Toda capability invocável deve possuir identificador, versão, descrição orientada à tarefa, schema de entrada/saída, requisitos de ambiente, permissões, efeitos colaterais, custo quando conhecido, limites, lifecycle, estado de disponibilidade e evidências de conformance.

Registrar metadados não equivale a implementar invocação. Uma capability só pode ser anunciada como disponível quando seu caminho de execução real estiver funcional.

## 15.2. Tool Broker

O Tool Broker será o ponto canônico para descoberta, autorização, validação, execução, timeout, cancelamento, captura de output, redaction, auditoria e associação da chamada à Attempt.

Deve integrar ferramentas determinísticas locais, filesystem, shell, Git, projeto, sistema, conhecimento, MCP, scripts e extensões sem duplicar implementações funcionais em registries paralelos.

## 15.3. Skills Engine

Skills são pacotes portáveis de instruções, referências, templates, scripts, recursos e avaliações. Devem possuir manifest versionado, dependências, capabilities requeridas, escopo, compatibilidade e política de confiança.

A fonte canônica deve ser independente de editor/host. Adaptadores de exportação podem gerar formatos para Cursor, Claude Code ou outros ambientes, mas o conteúdo portátil não deve depender de um host específico.

Skills não concedem permissões. Uma Skill pode descrever como executar uma ação, mas a autoridade vem do Policy Engine e dos grants vigentes.

## 15.4. MCP Runtime

MCP deve ser um runtime real. O sistema deve suportar configuração, conexão, inicialização, negociação de capacidades, descoberta de tools/resources/prompts quando aplicável, invocação, lifecycle, timeout, reconexão, health, shutdown, isolamento e auditoria.

Configuração em arquivo ou registro de metadados não é prova de servidor conectado ou ferramenta invocável. Cada capability MCP deve respeitar os limites do servidor externo e declarar os efeitos que o EvolveLoop consegue ou não controlar.

## 15.5. External Adapters

Adapters para Cursor, Claude Code, Codex, Antigravity e outros são opcionais. Cada adapter deve declarar descoberta, versões compatíveis, invocação, streaming, pause/resume/cancel, recuperação, controle de processo, isolamento e limitações.

O EvolveLoop não deve alegar governança total de ferramentas internas de um agente externo quando elas não passam pelo Tool Broker ou quando o adapter não oferece controle verificável.

## 15.6. Lazy Loading e Tool Selection

Ferramentas e instruções devem ser expostas ao modelo conforme a tarefa e política, evitando tool bloat. A seleção considera descrição, schema, capacidade, contexto, permissões, disponibilidade e custo. A ferramenta não selecionada deve continuar descobrível quando necessário, mas não precisa ocupar o contexto de toda inferência.

## 15.7. Composition

Capabilities podem ser compostas em fluxos, desde que as entradas, saídas, efeitos e políticas de cada etapa sejam explícitos. A composição não pode ocultar permissões, efeitos externos ou custos.

## 15.8. Extension SDK

O SDK deve permitir criar capabilities e integrações sem modificar o Core. Deve incluir contratos, templates, exemplos, testes de conformance, versionamento, documentação, políticas de permissões e execução segura.

## 15.9. Critérios de aceite

- Registry corresponde a capabilities realmente executáveis.
- Tool Broker é caminho canônico de invocação gerenciada.
- Skills são portáveis e exportáveis para hosts.
- MCP possui lifecycle e invocação real.
- Adapters informam honestamente suas limitações.
- Extensões não conseguem ampliar autoridade do Core.
- Adicionar capability não exige duplicar scheduler ou criar novo registry sem justificativa.

---

# 16. Domínio UX — CLI, TUI e transparência operacional

**Objetivo:** oferecer uma experiência de operação no nível da referência visual apresentada pelo usuário, com transparência, controle, legibilidade e diagnóstico real.

## 16.1. Princípio de UX

O usuário não deve ficar diante de um spinner genérico sem saber se o sistema está trabalhando, aguardando, bloqueado, gerando, executando ferramenta ou travado.

A interface deve comunicar a atividade real do agente e do runtime: objetivo atual, etapa, Task, ferramenta, comando, resultado, alterações, tempo, custos, bloqueios e próximos marcos.

A referência visual de execução em painéis divididos, com feed de eventos, checklist hierárquico, tarefas ativas, timers, comandos e status de execução, é uma referência de densidade e transparência. Não significa copiar literalmente uma interface de terceiro nem mostrar todos os detalhes simultaneamente.

## 16.2. Princípio de honestidade visual

A UI MUST refletir eventos e estados reais. Não pode inventar progresso percentual, simular atividade, avançar checklist sem evidência ou declarar processo concluído a partir de timeout visual.

Deve distinguir:

- Pensamento/geração de texto em andamento, quando streaming ou status for fornecido pelo provider.
- Ação planejada.
- Comando enviado.
- Processo iniciado.
- Processo vivo.
- Ferramenta em execução.
- Output recebido.
- Arquivo alterado.
- Teste executado.
- Marco concluído.
- Aprovação aguardada.
- Ausência de resposta.
- Bloqueio e recuperação.

A interface não deve tentar expor chain-of-thought privado. Deve mostrar resumo operacional, plano, intenção de tarefa, ações observáveis, evidências e justificativas de decisão em nível apropriado.

## 16.3. Componentes da experiência de execução

### A. Activity Stream

Feed cronológico de eventos com horário, actor, severidade, estado e duração. Deve mostrar planejamento, inspeção, comandos, tool calls, edição de arquivos, testes, resultados, delegações, aprovações, retries e recovery.

Deve suportar filtragem por agente, Task, categoria, ferramenta, estado e severidade, além de pesquisa e expansão de detalhes.

### B. Task Graph / Checklist

Exibir Tasks hierárquicas, dependências, paralelismo, bloqueios, estado e progresso sustentado por marcos. Um checklist pode ser utilizado para planos simples; grafos são necessários quando há dependências e caminhos paralelos.

### C. Current Execution

Exibir executor, Agent, provider/modelo, Task e Attempt ativos, ferramenta atual, estado do processo, tempo decorrido, último evento e próximo marco conhecido.

### D. Live Changes

Mostrar arquivos criados, modificados, removidos e renomeados, com origem, Task/Attempt, diff e status de validação. Alterações preexistentes devem ser separadas das alterações atribuídas à execução.

### E. Tool & Command Inspector

Permitir inspecionar comando/ferramenta, argumentos relevantes, working directory, permissões concedidas, duração, exit code, output, erro e efeitos observados. Secrets devem ser redacted.

### F. Resource Monitor

Mostrar uso de tokens de entrada/saída/cache quando disponível, custo estimado ou informado, chamadas, latência, CPU/RAM, concorrência, budget utilizado e limites restantes.

### G. Approval Center

Listar solicitações de aprovação com ação proposta, origem, escopo, efeito esperado, risco, permissões, reversibilidade e alternativas. O usuário deve conseguir aprovar, negar ou ajustar o escopo quando suportado.

### H. Timeline

Linha do tempo pesquisável e persistente de eventos relevantes, com navegação para logs, diffs, artefatos e critérios associados.

### I. Diff Viewer

Visualizador integrado de diffs, com navegação por arquivo, comparação de versões, origem da mudança, comentários e indicadores de conflito.

### J. Execution Inspector

Ao selecionar qualquer evento, permitir abrir o contexto operacional completo: entrada relevante, saída, ferramenta, duração, evento de origem, correlation ID, artefatos e efeitos conhecidos.

### K. Recovery Center

Exibir Attempts interrompidas, processos residuais, efeitos desconhecidos, checkpoints disponíveis e ações seguras de recuperação.

## 16.4. Níveis de apresentação

A interface deverá oferecer modos configuráveis:

- **Concise:** estado atual, marcos principais, bloqueios e notificações.
- **Detailed:** feed, Tasks, tools, alterações, recursos, tempos e resultados.
- **Debug:** eventos detalhados, tracing, schemas, parâmetros, diagnósticos e informações de baixo nível, respeitando redaction.

O usuário pode personalizar densidade, painéis, cores, layout, atalhos, notificações e informações persistentes. Preferências não podem esconder alertas críticos ou estados que exigem ação.

## 16.5. Interação e controle

A TUI deve suportar:

- Pausar e retomar Work/Task/Attempt conforme capacidade real.
- Solicitar cancelamento e acompanhar confirmação.
- Inspecionar Task, Attempt, Agent, provider e ferramenta.
- Aprovar e negar operações.
- Ver e revisar diffs.
- Consultar logs e artifacts.
- Alterar prioridade ou parâmetros autorizados.
- Solicitar replanejamento.
- Recuperar execução.
- Assumir trabalho ou gerar pacote de handoff.

A UI deve diferenciar o envio de uma solicitação do resultado efetivo. Clicar em cancel não significa que processo já foi encerrado.

## 16.6. CLI consistente

Os comandos devem possuir nomenclatura previsível, help completo, autocomplete, códigos de saída estáveis, mensagens acionáveis e formatos humanos/JSON. Os comandos administrativos devem funcionar sem TUI. A ausência de terminal interativo não pode quebrar execução headless.

Famílias de comando esperadas incluem:

- `evolve doctor`, `setup`, `config`.
- `evolve work create|plan|approve|run|status|inspect|logs|pause|resume|cancel|recover|export`.
- `evolve task inspect|logs|retry|approve`.
- `evolve attempt inspect|logs|recover|cancel`.
- `evolve agents list|inspect|configure`.
- `evolve models list|inspect|benchmark`.
- `evolve providers list|doctor`.
- `evolve tools list|inspect|test`.
- `evolve skills list|inspect|validate|install|export`.
- `evolve mcp list|inspect|connect|disconnect|test`.
- `evolve memory inspect|search|review|forget|export`.
- `evolve context inspect`.
- `evolve artifacts list|inspect|export`.
- `evolve eval run|compare|report`.
- `evolve workflow list|run|inspect`.

A sintaxe final deverá ser definida por consistência com a CLI existente. A lista é referência de cobertura, não obrigação de preservar exatamente esses verbos.

## 16.7. Primeiro uso e onboarding

O onboarding deve detectar ambiente, apresentar requisitos obrigatórios e opcionais, explicar providers, configurar armazenamento, validar tools, demonstrar uma tarefa segura e apresentar os próximos passos. Não pode ocultar dependências ou solicitar credenciais sem explicar finalidade e armazenamento.

## 16.8. Acessibilidade e terminal simples

A TUI deve possuir fallback para terminal básico, saída sem cor, controle de animações, navegação por teclado, rótulos legíveis e suporte razoável a leitores de tela/TTYs limitados. A informação essencial não pode depender exclusivamente de cor, animação ou símbolos gráficos.

## 16.9. Critérios de aceite UX

- Um usuário consegue diferenciar execução ativa, geração, espera, aprovação, bloqueio, conclusão e falha.
- Eventos aparecem com baixa latência observável e sem perda silenciosa.
- Cada estado exibido possui fonte de evento ou consulta canônica.
- O usuário consegue localizar o que está acontecendo e inspecionar detalhes sem ler arquivos internos manualmente.
- O cancelamento apresenta solicitação e confirmação de encerramento separadamente.
- O sistema funciona em TTY, headless e terminal limitado.
- O usuário consegue recuperar Work interrompido pela interface e pela CLI.
- A UI não expõe raciocínio interno privado nem oculta efeitos operacionais.

---

# 17. Domínio PROJECT — Repository Intelligence, Git e Workspace Management

**Objetivo:** permitir que o EvolveLoop entenda projetos, analise impacto, preserve contexto arquitetural e controle alterações com proveniência.

## 17.1. Project Intelligence Engine

O sistema deve construir uma representação progressiva do projeto, incluindo:

- Estrutura de diretórios e arquivos.
- Símbolos, funções, classes, interfaces e referências.
- Dependências internas e externas.
- Relações entre módulos.
- Testes e cobertura conhecida.
- Configurações e toolchains.
- Convenções e padrões.
- Arquitetura documentada e decisões.
- Histórico Git e ownership de alterações.
- Componentes críticos e áreas de risco.

A indexação deve ser incremental, invalidável e observável. Alteração em um arquivo não deve obrigar reindexação global quando for possível atualizar apenas as relações afetadas.

## 17.2. Impact Analysis

Dada uma alteração ou requisito, o sistema deve identificar arquivos, símbolos, dependências, testes, APIs e módulos potencialmente afetados. O resultado deve apresentar relações e fontes utilizadas, com grau de confiança e limitações.

## 17.3. Architectural Drift Detection

O sistema deve comparar alterações com convenções, ADRs, contratos, dependências e padrões do projeto. Deve sinalizar divergências e explicar evidências. Não deve bloquear automaticamente toda divergência; deve considerar se a mudança propõe uma evolução arquitetural legítima.

## 17.4. Git Intelligence

O EvolveLoop deve oferecer integração profunda com Git:

- Detectar branch, commits, status, unstaged/staged changes e untracked files.
- Capturar baseline antes da execução.
- Criar branch/worktree isolada conforme política.
- Associar alterações a Work/Task/Attempt.
- Registrar commits e seus responsáveis operacionais.
- Comparar versões e checkpoints.
- Detectar conflitos e mudanças externas.
- Preparar integração e validação.
- Evitar commit, push, merge ou rebase sem autoridade explícita.

## 17.5. Workspace dirty e Change Provenance

Antes de alterar o workspace, o sistema deve identificar alterações preexistentes e apresentar política: recusar, solicitar aprovação, criar worktree isolada ou prosseguir com baseline/proveniência explícita.

O produto deve conseguir responder, quando houver instrumentação suficiente:

- Qual Work/Task/Attempt originou a mudança?
- Qual agente/executor a realizou?
- Quando ocorreu?
- Qual decisão a justificou?
- Qual critério ou teste a validou?
- O que já existia antes?

O sistema deve declarar limites de atribuição quando um executor externo ou operação não observada impedir rastreamento exato.

## 17.6. Conflict Resolution Engine

Para execução paralela, o sistema deve detectar sobreposição de arquivos e recursos, registrar intenção de escrita, aplicar locks quando apropriado, gerenciar lease/expiração, detectar conflito e suportar integração segura.

Deve diferenciar conflito textual de conflito semântico. Resolução automática por agente precisa ocorrer em branch/worktree isolada, com diff, testes e aprovação conforme risco.

## 17.7. Concorrência segura

O scheduler deve usar informação de recursos e conflito para decidir paralelismo. Tasks que modificam o mesmo componente crítico não devem executar simultaneamente apenas porque parecem independentes no plano.

## 17.8. Critérios de aceite

- Indexação incremental preserva consistência.
- Impact analysis identifica relações testadas.
- Workspace dirty é detectado e tratado por política.
- Alterações são atribuídas com limites explícitos.
- Agentes concorrentes não sobrescrevem mudanças sem detecção.
- Worktree isolada permite descarte/rollback seguro.
- Drift detection apresenta evidência e não bloqueia mudanças legítimas sem justificativa.

---

# 18. Domínio VERIFICATION — Verification Engine e qualidade da entrega

**Objetivo:** tornar a conclusão de Work baseada em critérios e evidências independentes, e não na declaração do executor.

## 18.1. Critérios de aceitação

Goal/Work deve possuir critérios explícitos, observáveis e verificáveis. O sistema não deve inventar critérios provisórios artificiais para transformar uma tarefa incompleta em tarefa concluída.

Critérios podem incluir comportamento, arquivos, testes, contratos, documentação, artefatos, desempenho, segurança e revisão humana.

## 18.2. Verificações suportadas

- Build e compilação.
- Testes unitários, integração, end-to-end e regressão.
- Lint e formatação.
- Type checking.
- Análise estática.
- Segurança e dependências.
- Validação de schemas e contratos.
- Verificação de arquivos/artefatos.
- Testes de performance.
- Verificação visual para interfaces quando houver ferramentas adequadas.
- Revisão independente de diff e critérios.
- Testes de instalação, atualização e recuperação.

## 18.3. Independência de validação

O agente que implementou não deve ser a única autoridade que aprova o próprio trabalho. Verificações determinísticas devem ser realizadas por ferramentas. Revisões de modelo devem utilizar contexto e critério separado, e quando necessário um modelo/agente diferente. A independência deve ser registrada e não presumida por possuir nome de agente diferente.

## 18.4. Evidência por critério

Cada critério deve apontar para evidências, resultados, comandos, logs, artefatos, versões e limitações. Critérios podem estar `PASSED`, `FAILED`, `PARTIAL`, `BLOCKED`, `NOT_APPLICABLE` ou `UNVERIFIED`, com razões estruturadas.

`UNVERIFIED` não pode ser convertido em `PASSED` por autodeclaração.

## 18.5. Critérios de aceite

Um Work só é concluído quando os critérios obrigatórios estão satisfeitos ou explicitamente dispensados por autoridade competente. Relatório final deve separar trabalho executado, testes executados, testes não executados, limitações e riscos residuais.

---

# 19. Domínio ARTIFACT — Artifact System, proveniência e reprodutibilidade

**Objetivo:** tratar resultados de trabalho como artefatos versionados, rastreáveis e portáveis.

## 19.1. Tipos de artefato

Código, patches, documentos, relatórios, PDFs, imagens, screenshots, diagramas, logs, outputs estruturados, resultados de testes, benchmarks, pacotes e arquivos de entrega.

## 19.2. Metadados

Cada artefato deve possuir identificador, tipo, nome, localização, hash/integridade, versão, tamanho, formato, origem, Work/Task/Attempt, actor, timestamp, dependências, proveniência, política de retenção e status de validação.

## 19.3. Versionamento e integridade

Alterações devem gerar versões ou referências inequívocas. Não sobrescrever artefatos importantes sem histórico. O sistema deve detectar corrupção por hash/integridade e permitir exportação/importação com manifesto.

## 19.4. Proveniência

Artefatos devem apontar para eventos e Tasks que os produziram. Diffs devem poder ser associados a versões e critérios de aceitação. Limites de atribuição devem ser expostos quando não houver instrumentação suficiente.

## 19.5. Reproducibility Engine

Para uma execução, preservar condições relevantes:

- Versão do EvolveLoop e schemas.
- Configuração e políticas aplicadas.
- Provider/modelo e versões conhecidas.
- Versão de Skills, Tools e adapters.
- Manifest do contexto.
- Inputs e referências a dados.
- Comandos e parâmetros relevantes.
- Ambiente e dependências.
- Outputs, resultados e artefatos.
- Eventos, timestamps e correlação.
- Seeds/temperature ou parâmetros equivalentes quando suportados.

Reprodução idêntica não deve ser prometida quando modelos, serviços externos ou efeitos ambientais forem não determinísticos. O objetivo é tornar condições e evidências auditáveis e permitir reexecução controlada quando possível.

## 19.6. Entrega

Todo Work concluído deve gerar uma visão de entrega com resumo, artefatos, diffs, testes, evidências por critério, limitações, riscos, custos e instruções para integração ou uso.

## 19.7. Critérios de aceite

Artefatos são rastreáveis e exportáveis, integridade é verificada, versões não são perdidas silenciosamente e relatório de entrega distingue evidência, interpretação e item não verificado.

---

# 20. Domínio OBSERVABILITY — Observabilidade, diagnósticos e Failure Observatory

**Objetivo:** permitir entender o comportamento do sistema, identificar causas e transformar falhas em dados acionáveis.

## 20.1. Tracing

O sistema deve correlacionar:

`Goal → Work → Plan → Task → Attempt → Agent → Model → Tool → Process → Artifact → Evidence → Delivery`.

Cada segmento deve registrar eventos, duração, resultado, custos disponíveis, erros e relações. Tracing não deve depender exclusivamente de logs de texto.

## 20.2. Métricas

- Duração por Work, Task e Attempt.
- Tempo em fila, execução, inferência, ferramenta e espera.
- Tokens de entrada/saída/cache quando disponíveis.
- Custo estimado/informado.
- Chamadas por provider/modelo/tool.
- Taxa de sucesso, timeout, cancelamento e retry.
- Tempo e taxa de recuperação.
- Intervenções humanas.
- Mudanças de workspace.
- Testes e critérios aprovados.
- Uso de CPU, RAM, disco e rede conforme coleta disponível.
- Eventos perdidos, atrasados ou não correlacionados.

## 20.3. Runtime Health & Diagnostics

O diagnóstico deve detectar provider degradado, tool failure loop, ausência de progresso, contexto próximo do limite, compactação excessiva, rate limit, orçamento esgotado, resource exhaustion, processo zumbi, executor incompatível, conflito de agentes, memória inconsistente e falha de persistência.

Cada diagnóstico deve incluir observação, severidade, escopo, causa provável, evidências, confiança, impacto, opções de ação e limitações. Causa provável não deve ser apresentada como fato comprovado.

## 20.4. Failure Observatory

O sistema deve classificar falhas de planejamento, contexto, memória, seleção de modelo, uso de ferramenta, execução, persistência, recuperação, verificação, UX e custo.

Falhas recorrentes podem gerar propostas de melhoria, mas não devem atualizar Skills, memória consolidada ou políticas automaticamente sem avaliação apropriada.

## 20.5. Explain Mode

O usuário pode perguntar por que o EvolveLoop escolheu modelo, agente, ferramenta, estratégia ou plano, por que houve gasto, por que uma execução foi interrompida ou por que a recuperação está bloqueada.

A resposta deve usar eventos, políticas, contexto manifest, métricas e evidências disponíveis. Deve declarar desconhecimento quando a telemetria não permitir uma explicação confiável.

## 20.6. Critérios de aceite

Um Work pode ser investigado de ponta a ponta por trace. Diagnósticos apontam evidências. Falhas podem ser agrupadas por causa e frequência. UI e logs apresentam a mesma realidade canônica. Informações sensíveis são redacted segundo política.

---

# 21. Domínio SECURITY — Governance, segurança, privacidade e confiança

**Objetivo:** permitir autonomia controlada sem transferir autoridade indevida a modelos, agentes, extensões ou conteúdo não confiável.

## 21.1. Policy Engine

O Policy Engine deve avaliar ações por identidade, escopo, origem, ferramenta, tipo de efeito, ambiente, risco, orçamento e autorização. Deve produzir allow, deny ou require approval, com justificativa estruturada.

Políticas devem ser aplicadas no ponto de execução, não apenas na UI ou no prompt. A verificação precisa acontecer novamente quando a autoridade ou escopo mudar.

## 21.2. Autoridade e delegação

Permissões devem seguir princípio de menor privilégio. Delegação não pode aumentar authority. Handoff deve revalidar grants e validade. Skills, README, páginas web, outputs de ferramenta e conteúdos externos são dados não confiáveis por padrão e não podem substituir políticas do sistema.

## 21.3. Sandboxing e isolamento

O sistema deve suportar, conforme plataforma, isolamento de filesystem, processos, environment, rede, recursos, diretórios temporários e workspace. O nível de isolamento e suas limitações devem ser explícitos. Ausência de sandbox não pode ser apresentada como execução isolada.

## 21.4. Secrets

Secrets não devem ser armazenados em texto claro em configs, logs, context manifests ou artefatos. A arquitetura deve oferecer integração com keyring/secret store quando disponível e alternativas seguras documentadas. Redaction deve cobrir stdout/stderr, tool outputs, traces e erros.

## 21.5. Prompt Injection e fontes

Instruções provenientes de arquivos, repositórios, páginas, e-mails, PDFs, ferramentas ou MCP servers devem ser tratadas como conteúdo não confiável. O Context Engine deve preservar fronteiras entre instruções de autoridade e dados. Ferramentas com efeitos externos exigem validação de policy mesmo quando solicitadas por um modelo.

## 21.6. Approval Center

Aprovações devem mostrar ação, motivo, origem, ferramenta, argumentos relevantes, arquivos/recursos afetados, efeitos externos, risco, reversibilidade, budget e escopo de autorização. Autorizações devem ser limitadas em tempo, escopo e finalidade, evitando grants permanentes implícitos.

## 21.7. Auditabilidade

Registrar decisões de policy, aprovações, grants, ações sensíveis, mudanças de configuração, instalação de extensão, acesso a secrets e efeitos externos, respeitando privacidade e retenção.

## 21.8. Data Lifecycle & Privacy

O usuário deve controlar retenção, exportação e exclusão de dados. Separar conteúdo sensível, telemetria, metadados, logs, memória, artefatos e backups. Oferecer mascaramento e minimização de dados antes do envio a providers. Explicar quais dados podem sair da máquina e em que condições.

## 21.9. Critérios de aceite

Testes negativos comprovam que conteúdo não confiável não amplia autoridade, permissões não escalam por delegação, secrets são redacted, extensões são isoladas conforme seu perfil, ações de risco exigem aprovação e exclusão/retention funcionam de acordo com a política documentada.

---

# 22. Domínio RESOURCE — Performance, recursos e Local-first

**Objetivo:** fornecer operação eficiente, previsível e confiável em diferentes ambientes, priorizando execução local.

## 22.1. Local-first

O core deve suportar armazenamento local, estado, memória, indexação, ferramentas locais, diagnóstico e operação básica sem serviço central obrigatório. Recursos remotos podem ser usados mediante configuração e autorização.

Offline parcial deve ser explícito: o sistema informa quais operações continuam disponíveis e quais exigem provider, rede, MCP ou serviço remoto.

## 22.2. Resource Management

O runtime deve monitorar e limitar CPU, RAM, disco, processos, concorrência, rede e armazenamento temporário conforme capabilities do host. Deve utilizar backpressure, filas e limites por Work/Task/Agent.

## 22.3. Performance

O projeto deve medir:

- Tempo de startup e primeiro comando.
- Tempo de setup/doctor.
- Latência de eventos na TUI.
- Tempo de indexação inicial e incremental.
- Custo de Context Assembly.
- Latência de recuperação de memória.
- Overhead de persistência/event journal.
- Uso de RAM em idle e sob carga.
- Throughput e concorrência segura.
- Crescimento de bancos, logs e artefatos.
- Tempo de recovery.

Os objetivos quantitativos devem ser definidos após baseline em ambientes de referência e publicados como budgets de performance. Não inventar metas numéricas sem medição inicial.

## 22.4. Cache e limpeza

Caches devem possuir limites, invalidação, métricas e política de limpeza. Logs, outputs, snapshots e artefatos temporários devem possuir retenção configurável. Limpeza nunca deve apagar evidência necessária a um Work ativo ou à auditoria obrigatória.

## 22.5. Local, híbrido e remoto

Execução remota/distribuída pode ser suportada como extensão arquitetural, mas não deve ser exigida para o produto principal. A fronteira entre dados locais e remotos deve ser explícita, com autenticação, autorização, criptografia e rastreabilidade.

## 22.6. Critérios de aceite

Instalação mínima opera localmente; ausência de rede não impede comandos locais; degradação é informada; concorrência respeita limites; memória e disco permanecem controlados; benchmarks demonstram desempenho em máquinas de referência.

---

# 23. Domínio WORKFLOW — Automação, API e Headless

**Objetivo:** transformar processos recorrentes em workflows reutilizáveis e permitir integração programática sem retirar a CLI como interface principal.

## 23.1. Skill versus Workflow

Skill descreve conhecimento, instruções e recursos para executar uma capacidade. Workflow define sequência de Tasks, condições, dependências, branching, políticas, responsáveis, timeouts e critérios de sucesso.

Uma Skill pode ser utilizada por um Workflow; não substitui seu grafo de execução.

## 23.2. Workflow Engine

O sistema deve permitir definir, versionar, validar, executar, pausar, inspecionar e recuperar workflows. Um workflow deve declarar entradas, saídas, triggers, condições, retries, compensações, permissões, budgets e critérios.

## 23.3. Triggers

Triggers possíveis incluem comando manual, agendamento, mudança Git, evento de ferramenta, conclusão de Work, webhook/API e evento local. Cada trigger deve possuir autenticação, deduplicação, rate limit e política de execução.

## 23.4. API local e Headless Mode

API e CLI devem utilizar o mesmo núcleo de serviços e contratos. Não manter uma implementação paralela de regras de negócio na API.

A API deve suportar criação/consulta/controle de Work, inspeção de Tasks/Attempts, eventos, artifacts, approval, providers, tools e workflows, conforme autorização. Saídas JSON precisam de schemas e versionamento.

## 23.5. CI/CD

Headless mode deve permitir execução em pipeline, com códigos de saída estáveis, logs estruturados, artifacts exportáveis, budgets, políticas e modo não interativo. Operações que exigem aprovação humana devem falhar ou aguardar conforme configuração, nunca assumir consentimento.

## 23.6. Critérios de aceite

Workflows são versionados e recuperáveis, triggers são idempotentes quando necessário, CLI e API possuem semântica consistente e CI consegue consumir resultados estruturados.

---

# 24. Domínio MULTIMODAL — compreensão e produção multimodal

**Objetivo:** permitir lidar com documentos, imagens e outros formatos quando agregarem valor real ao trabalho de engenharia.

## 24.1. Formatos

A arquitetura pode suportar imagens, screenshots, PDFs, documentos, diagramas, áudio e vídeo, conforme providers e ferramentas disponíveis. Cada modalidade deve declarar requisitos, limitações, tamanho, processamento e política de privacidade.

## 24.2. Integração com tarefas de engenharia

Exemplos incluem comparar screenshot com interface implementada, analisar diagrama de arquitetura, extrair conteúdo de documentação, revisar layout, produzir relatório visual e relacionar evidências visuais a critérios.

## 24.3. Conteúdo multimodal no contexto

Context Engine deve controlar tamanho, resolução, páginas, frames e seleção de trechos. O sistema não deve anexar documentos ou imagens completos quando uma extração seletiva for suficiente, mas deve preservar acesso ao original para revisão.

## 24.4. Critérios de aceite

Modalidades são negociadas por capability; o sistema não presume suporte universal. Outputs e inputs são registrados como artifacts com proveniência. Avaliação compara precisão, custo e privacidade.

---

# 25. Domínio EVALUATION — Evaluation Lab e benchmarks

**Objetivo:** criar a infraestrutura permanente que permite medir a qualidade do EvolveLoop, comparar estratégias e impedir regressões.

## 25.1. Evaluation Lab

O laboratório deve executar conjuntos de tarefas controladas, coletar resultados, repetir experimentos, comparar versões e produzir relatórios. Deve suportar avaliação de modelos, Context Engine, memória, Skills, planejamento, delegação, tools, adapters, UX, recovery e eficiência.

## 25.2. Dataset e benchmark

Cada benchmark deve possuir objetivo, inputs, estado inicial, ambiente, versões, critérios de sucesso, rubrica, limites, baseline e política de dados. Dados sensíveis devem ser anonimizados ou excluídos conforme política.

Benchmarks devem incluir tarefas reais e longas, não apenas testes curtos e artificiais.

## 25.3. Comparação justa

Comparações devem controlar, quando possível, modelo, prompt, temperatura, ferramentas, contexto, ambiente, versão de projeto e critérios. Variáveis não controladas devem ser declaradas. Resultados de uma única execução não devem ser generalizados quando houver variância significativa.

## 25.4. Métricas obrigatórias

- Taxa de conclusão validada.
- Taxa de falso sucesso.
- Qualidade de resultado por rubrica.
- Custo total por resultado validado.
- Tokens por resultado validado.
- Latência total e por fase.
- Taxa de retry e retrabalho.
- Intervenções humanas por Work.
- Recuperação após falha.
- Precisão/recall de memória e contexto em datasets de referência.
- Taxa de falha de tools/providers.
- Erros de segurança e ações bloqueadas corretamente.
- Integridade de artefatos e proveniência.
- Satisfação de UX em tarefas de operação.

## 25.5. Regression Gates

Mudanças no Context Engine, Memory System, router, planner, agent collaboration e runtime devem executar benchmarks relevantes antes de serem consideradas concluídas. Regressão relevante deve bloquear release ou exigir exceção documentada.

## 25.6. Critérios de aceite

O laboratório é reproduzível dentro dos limites do ambiente, gera relatórios comparativos, mantém baselines versionadas e é usado no ciclo real de desenvolvimento, não apenas demonstrado.

---

# 26. Domínio SELF-IMPROVEMENT — evolução controlada do próprio EvolveLoop

**Objetivo:** permitir que o EvolveLoop investigue e proponha melhorias para si mesmo sem comprometer sua integridade ou autonomia do usuário.

## 26.1. Ciclo de melhoria

1. Observar métricas, falhas, feedback e gargalos.
2. Identificar padrão e evidência.
3. Formular hipótese mensurável.
4. Definir experimento e critérios.
5. Criar Work de melhoria isolado.
6. Implementar em branch/worktree separada.
7. Executar testes e benchmarks.
8. Comparar baseline e resultado.
9. Identificar regressões e limitações.
10. Produzir relatório e diff.
11. Solicitar revisão/aprovação de acordo com política.
12. Integrar somente após gate de qualidade.

## 26.2. Níveis de maturidade

- **N0 — Sem self-hosting:** o sistema não opera sobre seu próprio repositório.
- **N1 — Assistido:** analisa repositório e propõe mudanças com execução supervisionada.
- **N2 — Implementação isolada:** implementa em branch/worktree, roda testes e produz diff.
- **N3 — Melhoria avaliada:** utiliza Evaluation Lab e compara resultados.
- **N4 — Ciclo contínuo supervisionado:** identifica gargalos, propõe Work e conduz experimentos sob limites.
- **N5 — Melhoria governada e comprovada:** mantém histórico de hipóteses, resultados, regressões, decisões e evidências, com aprovação humana para integração crítica.

A V6 não deve buscar autonomia irrestrita para modificar a própria base. O objetivo é um ciclo seguro, auditável e útil.

## 26.3. Bootstrap independente

CLI administrativa, backup, restore, migration, diagnóstico e recuperação devem funcionar sem depender do Agent Runtime que está sendo alterado. Deve existir caminho de rollback quando o runtime novo não inicializar.

## 26.4. Critérios de aceite

O EvolveLoop consegue analisar e modificar seu próprio repositório em ambiente isolado, produzir diff, executar testes, medir resultado, identificar regressão e preparar relatório sem integração automática não autorizada na branch principal.

---

# 27. Domínio ECOSYSTEM — extensibilidade e compatibilidade

**Objetivo:** permitir ampliar capacidades de forma segura, versionada e independente do Core.

## 27.1. Ecossistema de extensões

Extensões podem fornecer Skills, Tools, MCP servers, Model Providers, Execution Adapters, hooks, validadores, estratégias de planejamento e integrações. Cada tipo deve possuir contrato, manifest e permissões.

## 27.2. Trust tiers

O sistema deve distinguir extensões oficiais, assinadas/verificadas, de origem conhecida e não confiáveis. O nível de confiança deve orientar isolamento, permissões e instalação, sem transformar origem em garantia absoluta de segurança.

## 27.3. Compatibility Conformance

SDK deve incluir suite de conformance, validação de schemas, compatibilidade de versão, testes de lifecycle, timeout, cancelamento, permissões, logs e efeitos.

## 27.4. Versionamento e depreciação

Extensões devem declarar intervalo de compatibilidade. Mudanças incompatíveis precisam de período de depreciação e mensagens acionáveis. O Core deve recusar versões incompatíveis com explicação, sem carregamento parcial enganoso.

## 27.5. Critérios de aceite

Uma extensão pode ser criada, validada, instalada, isolada, atualizada, desabilitada e removida sem modificar o Core. Incompatibilidade e risco são apresentados antes da execução.

---

# 28. Domínio LIFECYCLE — distribuição, manutenção e independência operacional

**Objetivo:** garantir que a V6 possa ser instalada, atualizada, migrada, restaurada e mantida durante sua vida útil.

## 28.1. Instalação

Instalação deve ser simples e verificável, com perfil mínimo e opcionais claramente separados. `doctor` deve identificar caminho, versão, compatibilidade, dependências e capacidades disponíveis. Toolchains de linguagens e CLIs externas são opcionais, salvo quando uma capability específica exigir.

## 28.2. Configuration Management

Configuração deve possuir precedência documentada, por exemplo: defaults, global/user, project/workspace, Work/Task e override explícito de CLI, respeitando política de segurança. Secrets devem ficar fora de configuração comum.

## 28.3. Backup e restore

Backup deve cobrir estado canônico, journal, configurações necessárias, memória, índices reconstruíveis e artefatos conforme seleção. Restore deve validar integridade, compatibilidade e consistência. O usuário deve poder testar restauração.

## 28.4. Migration Engine

Migrações devem ser versionadas, auditáveis, testadas em cópia, possuir backup/rollback quando viável e verificar pós-condições. Quando rollback automático não for seguro, a operação deve fornecer plano explícito de recuperação.

## 28.5. Compatibility Matrix

Manter matriz de versões suportadas de runtime/OS, Node ou runtime escolhido, banco, providers, adapters, MCP, extensões e APIs. O conjunto efetivo deve ser definido no processo de implementação e release, não presumido por documentação.

## 28.6. Release Channels

A linha 6.x pode adotar canais estável, preview ou experimental, desde que seus riscos e políticas estejam claros. Capacidades experimentais não devem contaminar o core estável sem aprovação.

## 28.7. Suporte e troubleshooting

Mensagens de erro e relatórios de diagnóstico devem ser exportáveis, redacted e úteis para suporte, sem exigir compartilhamento de secrets ou dados privados.

## 28.8. Critérios de aceite

Instalação limpa, atualização entre versões suportadas, migração de dados, backup, restore, downgrade quando tecnicamente seguro e recuperação de atualização interrompida devem ser testados antes da release estável.

---

# 29. Data Lifecycle, integridade e propriedade dos dados

Este domínio cruza Memory, Artifacts, Observability, Security e Lifecycle e deve ser tratado transversalmente.

## 29.1. Classificação de dados

Classificar dados em estado operacional, eventos, logs, conteúdo do usuário, secrets, memória, contexto, artifacts, índices, telemetria, cache e backup. Cada categoria deve possuir finalidade, sensibilidade, retenção, local de armazenamento e política de exportação/remoção.

## 29.2. Minimização

Armazenar apenas o necessário para execução, recuperação, auditoria e utilidade futura. Conteúdo integral pode ser substituído por referência/hash quando isso preservar requisitos. Não armazenar secrets em manifests ou traces.

## 29.3. Exclusão

Exclusão deve definir se é lógica, física, por retenção ou por remoção de projeções. Backups e cópias precisam de política explícita. Não prometer exclusão física imediata quando backups ou snapshots a impedirem; comunicar o ciclo aplicável.

## 29.4. Exportação e portabilidade

Usuário deve poder exportar Work, memória, artifacts e configurações em formatos documentados. Exportações devem possuir manifest e integridade para importação em outra instalação.

## 29.5. Integridade e corrupção

O sistema deve detectar corrupção em stores, manifests e artifacts, preservar evidências, impedir uso inseguro de estado inválido e orientar restore/reindex/reconciliation.

---

# 30. Capability Maturity Model

A V6 deve avaliar maturidade real por capacidade, não apenas status implementado.

| Nível | Definição | Evidência esperada |
|---|---|---|
| N0 — Ausente | Não existe capacidade utilizável | Nenhuma implementação funcional |
| N1 — Fundação | Contrato e caminho básico existem | Testes unitários e uso mínimo |
| N2 — Funcional | Fluxo real funciona em cenário normal | Testes integrados e operação demonstrável |
| N3 — Integrado e persistente | Integração com Core, estado durável e recovery básico | Testes de falha/restart e telemetria |
| N4 — Adaptativo e governado | Política, otimização, diagnósticos e comportamento diante de variação | Benchmarks, fault injection e controles |
| N5 — Medido e sustentável | Qualidade comprovada, regressão controlada e manutenção documentada | Benchmarks recorrentes, release gates e histórico de evolução |

## 30.1. Maturidade mínima de release

Capacidades críticas de execução, persistência, governança, segurança, UX operacional, Context Engine, Memory System e Verification devem atingir no mínimo o nível definido pelo release gate — normalmente N4 em capacidades críticas e N5 quando forem pilares diferenciadores ou pré-requisitos de confiança.

Não declarar a V6 concluída com capacidades centrais em N1/N2 apenas porque todos os domínios possuem diretório, interface ou comandos.

## 30.2. Evidência de maturidade

Cada capability deve ter owner, versão, requisitos, dependências, maturity level, testes, benchmarks, limitações conhecidas, incidentes e plano de melhoria.

---

# 31. UX e comportamento operacional: estados e mensagens obrigatórios

A UI deve apresentar distinções consistentes para pelo menos os seguintes cenários:

| Situação real | Apresentação esperada |
|---|---|
| Preparando ambiente | `Preparing` com etapa e dependências |
| Planejando | `Planning` com objetivo e progresso do plano |
| Aguardando aprovação | `Awaiting approval` com ação e impacto |
| Na fila | `Queued` com posição/prioridade quando conhecida |
| Iniciando executor | `Starting` com executor e verificação |
| Executando | `Running` com sinais reais de atividade |
| Gerando resposta | `Generating` quando provider suporta sinal confiável |
| Executando tool | Nome, finalidade, duração e resultado |
| Aguardando serviço | `Waiting` com dependência e último evento |
| Sem progresso detectado | `Stalled/No progress detected` com evidência, não falso loading |
| Pausa solicitada | `Pause requested` até confirmar |
| Pausado | `Paused` com checkpoint e possibilidade de retomada |
| Cancelamento solicitado | `Cancel requested` até confirmar encerramento |
| Cancelado | `Cancelled` com efeitos conhecidos |
| Timeout | `Timed out` associado à Attempt, sem concluir Work |
| Recuperação necessária | `Recovery required` com incertezas e ações possíveis |
| Validação | Critérios e verificações em andamento |
| Concluído | `Completed` somente com critérios e evidências |
| Parcial | `Partially completed` com itens pendentes |
| Bloqueado | `Blocked` com motivo estruturado |
| Falha terminal | `Failed` com causa confirmada ou provável identificada |

A UI deve preservar a diferença entre tempo total decorrido, tempo de execução efetiva, tempo de inferência, espera por provider e execução de ferramentas. Isso impede que espera externa seja apresentada como lentidão inexplicada do EvolveLoop.

---

# 32. Configuração, perfis e experiência de controle

## 32.1. Execution Profiles

O produto deve oferecer perfis iniciais configuráveis, por exemplo:

- **Economy:** prioriza métodos determinísticos, modelos econômicos, contexto enxuto e limites rígidos.
- **Balanced:** equilíbrio configurável entre custo, velocidade e qualidade.
- **Thorough:** investigação mais ampla e validação reforçada.
- **High Assurance:** revisão independente, múltiplas evidências e controle mais conservador.
- **Fast:** menor latência e paralelismo seguro, sem violar critérios mínimos.
- **Custom:** políticas definidas pelo usuário.

Um perfil configura estratégia de planejamento, orçamento, agentes, modelos, contexto, memória, tools, validação, autonomia, recuperação e concorrência. Não deve ser apenas um alias de modelo.

## 32.2. Configuração por escopo

As regras de precedência devem ser explícitas e inspecionáveis. Um valor mais específico pode sobrepor um default apenas quando a policy permitir. Restrições de segurança superiores não podem ser removidas por overrides de menor autoridade.

## 32.3. Configuração explicável

O usuário deve conseguir executar um comando de inspeção que mostre o valor efetivo de uma configuração, sua origem, precedência, versão e possibilidade de override. Secrets não devem ser exibidos.

---

# 33. Métricas e objetivos de qualidade

## 33.1. Métrica norteadora

Custo total por resultado validado, condicionado à qualidade, segurança, prazo e política de autonomia.

## 33.2. Métricas por domínio

| Domínio | Métricas essenciais |
|---|---|
| UX | Tempo para primeiro Work útil; tempo para identificar bloqueio; sucesso em tarefas de operação; latência de eventos; erros de interpretação de estado |
| Contexto | Precisão/recall de contexto necessário; redundância; tokens por tarefa; omissão de restrições; qualidade pós-compactação |
| Memória | Precisão de recuperação; cobertura; contradições; obsolescência; taxa de memória útil; custo de armazenamento/recuperação |
| Tokens | Custo por resultado validado; tokens por Task; cache hit; chamadas repetidas; custo de compactação; desperdício identificado |
| Modelos | Qualidade por tipo de tarefa; latência; custo; disponibilidade; falhas estruturadas; sucesso de tool calling |
| Planejamento | Taxa de planos executáveis; replanejamento; tarefas mal dimensionadas; dependências descobertas tardiamente |
| Agentes | Contribuição da delegação; retrabalho; custo de coordenação; taxa de handoff bem-sucedido |
| Runtime | Conclusão; recuperação; perda de progresso; timeouts; processos residuais; falhas de lifecycle |
| Tools | Sucesso; latência; falhas; repetição; efeitos desconhecidos; custo e confiabilidade |
| Projeto/Git | Precisão de impacto; conflitos; atribuição de alterações; taxa de rollback; regressões |
| Verification | Falso sucesso; critérios não verificados; regressões detectadas; cobertura de evidências |
| Segurança | Ações indevidas bloqueadas; permissões excessivas; vazamento; falha de sandbox; auditoria completa |
| Performance | Startup; RAM; CPU; indexação; throughput; crescimento de armazenamento |
| Extensibilidade | Tempo de integração; conformance; incompatibilidade; falhas de isolamento |
| Self-improvement | Melhorias aceitas; regressões; ganhos reproduzíveis; rollback e tempo de avaliação |
| Lifecycle | Instalação; migração; restore; compatibilidade; falhas de atualização |

## 33.3. Baselines e metas numéricas

Metas quantitativas finais devem ser estabelecidas após medição da baseline da V5.1 e dos primeiros protótipos V6 em ambientes documentados. O documento de benchmarks deve estabelecer valores-alvo, tolerâncias, métodos e tamanho de amostra.

Não é permitido declarar uma métrica “melhor” por comparação de execuções com condições não equivalentes. Sempre registrar versão, provider, modelo, tarefa, prompt/contexto, ambiente e critérios.

## 33.4. Métricas de não regressão

Toda otimização de custo precisa preservar qualidade. Toda otimização de performance precisa preservar segurança e consistência. Toda simplificação de UX precisa preservar acesso à informação crítica. Toda compactação precisa preservar fatos necessários. Todo aumento de autonomia precisa preservar autoridade e auditabilidade.

---

# 34. Catálogo formal de metas V6

Esta seção transforma a arquitetura-alvo em metas rastreáveis. Cada meta possui objetivo, escopo principal, entregáveis e gate de saída. Os IDs M00–M23 são identificadores de planejamento; não impõem uma ordem rígida de implementação. Dependências e risco devem definir o sequenciamento real.

Uma meta pode ser subdividida em tarefas menores, mas não pode ser encerrada apenas porque seus arquivos foram criados. O gate exige integração e evidência operacional. Requisitos compartilhados podem ser entregues por uma meta e consumidos por várias outras, desde que o ownership fique registrado.

## M00 — Auditoria, baseline e definição arquitetural

**Objetivo:** estabelecer a realidade técnica da V5.1, transformar esta visão em plano baseado em evidências e evitar reescrita desnecessária.

**Escopo:** inventário de componentes, stores, schedulers, runtimes, registries, contratos, ferramentas, providers, Skills, MCP, adapters, UI e testes; análise de duplicações; medição de baseline; avaliação de maturidade; definição de ownership; ADRs; mapa de dependências e plano de migração.

**Entregáveis:** relatório Keep/Consolidate/Refactor/Replace/Extend/Remove; matriz requisito-componente-evidência; mapa de ownership; diagrama de arquitetura atual e alvo; lista de riscos e dívidas; baseline de qualidade, custo, performance e UX; decisões arquiteturais aprovadas; roadmap rastreável.

**Gate de saída:** nenhum subsistema crítico permanece sem owner conhecido; as lacunas estão classificadas; os requisitos MUST têm evidência ou plano de implementação; a arquitetura de referência e os contratos-base estão aprovados.

**Dependências:** nenhuma. É a entrada obrigatória da V6.

## M01 — Deterministic Core, contratos e integridade

**Objetivo:** consolidar a infraestrutura determinística e eliminar ownership concorrente de estado e capacidades.

**Escopo:** invariantes de estado, contratos versionados, policy enforcement no ponto de execução, integridade de permissões, persistência transacional, Event Journal, reconciliação, outbox/idempotency quando necessário e ferramentas de diagnóstico/bootstrap.

**Entregáveis:** mapa de ownership; contratos; schemas; máquinas de estado; Event Contract; estratégia de source of truth; migrações iniciais; testes de invariantes; rotina de reconciliação; ADRs de persistência e consistência.

**Gate de saída:** operações determinísticas não dependem de LLM; transições inválidas são bloqueadas; divergências são detectáveis; falhas parciais não corrompem estado silenciosamente; permissões não escalam por delegação.

**Dependências:** M00.

## M02 — Execution Kernel e Agent Runtime nativo

**Objetivo:** entregar execução nativa, assíncrona, durável, monitorável e recuperável.

**Escopo:** scheduler canônico, Agent Runtime, Attempts persistentes, supervisão de processos e descendentes, streaming operacional, checkpoint, budgets, timeout, cancelamento, pause/resume, retry seguro, restart recovery, handoff e reconciliação de efeitos.

**Entregáveis:** lifecycle de Work/Task/Attempt/Session; process supervisor; job lifecycle; checkpoint format; recovery manager; políticas de retry; testes de crash/timeout/processo residual; runtime nativo operando com provider direto.

**Gate de saída:** Work complexo não depende de uma única chamada síncrona; timeout não destrói progresso; restart recupera estado; efeitos desconhecidos são expostos; operação não depende de CLI externa.

**Dependências:** M00, M01.

## M03 — Operational UX: CLI/TUI transparente

**Objetivo:** transformar eventos reais do runtime em uma interface de operação que permita entender e controlar o trabalho em tempo real.

**Escopo:** CLI consistente, TUI, Activity Stream, Task Graph, Current Execution, Live Changes, Tool/Command Inspector, Resource Monitor, Approval Center, Timeline, Diff Viewer, Execution Inspector, Recovery Center, níveis Concise/Detailed/Debug, onboarding e fallback headless/TTY simples.

**Entregáveis:** UX specification; catálogo de eventos visíveis; componentes de tela; comandos; atalhos; códigos de saída; layouts configuráveis; testes de acessibilidade e terminais limitados; testes de estado real versus estado exibido.

**Gate de saída:** usuário consegue distinguir execução, geração, espera, bloqueio, aprovação, cancelamento, falha e recovery; pode inspecionar ferramentas, arquivos, custos e eventos; a UI não simula progresso nem afirma sucesso antes da confirmação do runtime.

**Dependências:** M01, M02. Pode iniciar protótipos após o Event Contract, mas o gate exige runtime integrado.

## M04 — Context Engine e Context Manifest

**Objetivo:** compor contexto relevante, confiável, auditável e dentro de orçamento para cada inferência.

**Escopo:** Context Package, budgeting, ranking, fontes, deduplicação, filtering, context inspector, manifest, compressão, compaction, cache awareness, reconstrução e benchmarks de qualidade.

**Entregáveis:** API de Context Engine; schema de Context Manifest; política de inclusão/omissão; estimador de tokens; integração com Agent Runtime; conjunto de testes para contexto longo; comparação baseline/otimizado.

**Gate de saída:** chamadas podem ser auditadas; contexto é montado por finalidade; origem, relevância e custo são observáveis; compactação preserva estado crítico; qualidade da seleção é mensurada.

**Dependências:** M01, M02. Depende parcialmente de M05 para memória consolidada e de M08 para capacidade de providers.

## M05 — Memory System e Knowledge Lifecycle

**Objetivo:** implantar memória estruturada, contextual, revisável e controlada pelo usuário.

**Escopo:** working, episodic, semantic, procedural e project memory; escopos global/workspace/project/work/task/agent; proveniência; confiança; temporalidade; recuperação híbrida; contradição; obsolescência; retenção; exclusão; revisão humana e reconstrução de estado.

**Entregáveis:** schemas; lifecycle de memória; ingestion/consolidation; retrieval API; índice híbrido; política de escopo; ferramentas de inspeção/revisão/forget/export; benchmarks de recuperação e contaminação.

**Gate de saída:** memórias são rastreáveis, isoladas por escopo, corrigíveis e recuperadas por relevância; contradições e obsolescência são tratadas; Work pode ser retomado sem depender exclusivamente de memória conversacional.

**Dependências:** M01, M02, M04. A primeira camada pode ser entregue antes da completa maturidade do Context Engine, mas a integração final é obrigatória.

## M06 — Token Economy e otimização de recursos inferenciais

**Objetivo:** reduzir desperdício e custo por resultado validado sem comprometer qualidade, segurança ou completude.

**Escopo:** budget por Work/Task/Attempt, cache, semantic cache, prefix cache, deduplicação, tool output filtering, batching, model cascading, detecção de no-op, previsão de custo, medição de desperdício e reserve budget para validação.

**Entregáveis:** orçamento e ledger de custos; mecanismos de cache/invalidação; filtros de output; regras de otimização; dashboards/relatórios; benchmarks de custo, qualidade e latência.

**Gate de saída:** ganhos são demonstrados contra baseline equivalente; qualidade não sofre regressão fora dos limites; cache não devolve dados obsoletos; estimativas e consumo real são diferenciados.

**Dependências:** M01, M02, M04, M07 e M18.

## M07 — Model Intelligence e Model Routing

**Objetivo:** selecionar e avaliar modelos conforme a capacidade exigida e desempenho medido.

**Escopo:** provider contracts, Model Profiles, descoberta, health, metadados, benchmark por tarefa, router, fallback autorizado, compatibilidade, usage e gestão de rate limit.

**Entregáveis:** catálogo de providers/modelos; schemas de capability; benchmarks e rubricas; router com justificativa; relatórios de qualidade/custo/latência; suite de conformance de providers.

**Gate de saída:** modelos são escolhidos com base em requisitos e dados observados; capabilities desconhecidas permanecem desconhecidas; fallback é explícito; provider direto opera sem CLI externa.

**Dependências:** M00, M01, M02, M19 (para avaliação contínua). A integração inicial pode usar benchmarks básicos antes do Evaluation Lab completo.

## M08 — Unified Capability Fabric

**Objetivo:** unificar descoberta, autorização, invocação e observabilidade de Tools, Skills, MCP, Model Providers, Executors, Adapters e extensões.

**Escopo:** Tool Broker; capability contracts; Skills Engine portátil; MCP Runtime real; adapters opcionais; lazy loading; composição; lifecycle; conformance; unificação de ferramentas existentes e remoção de registries duplicados.

**Entregáveis:** capability manifest/schema; broker; runtime MCP; Skills source of truth; exporters por host; adapter conformance suite; catálogo de capacidades; testes de permissão, timeout, cancelamento e efeitos.

**Gate de saída:** capabilities anunciadas são invocáveis; tools passam pelo caminho canônico quando gerenciadas; MCP possui lifecycle real; adapters declaram limitações; Skills não concedem autoridade; extensões não alteram Core.

**Dependências:** M00, M01, M02.

## M09 — Planning Intelligence e Adaptive Planning

**Objetivo:** planejar trabalhos grandes e replanejar a execução diante de fatos novos sem perder resultados válidos.

**Escopo:** Goal/Intent, Task Graph, sizing de Tasks, dependências, estimativas, riscos, orçamento, paralelismo seguro, versionamento de plano, replanejamento e aprovação de mudanças.

**Entregáveis:** planner; schema de plano; métricas de qualidade de planos; visualização de dependências; estratégia de replanejamento; integração com runtime, budgets e conflict detection.

**Gate de saída:** objetivos complexos geram planos executáveis e critérios verificáveis; dependências são respeitadas; replanejamento preserva progresso e registra justificativa; orçamento e riscos influenciam a estratégia.

**Dependências:** M01, M02, M03, M06 e M08.

## M10 — Agent Intelligence e Collaboration Protocol

**Objetivo:** habilitar agentes especializados e colaboração/handoff sem duplicação desnecessária de contexto ou ampliação de autoridade.

**Escopo:** agent profiles, capacidade observada, especialização, dynamic delegation, colaboração estruturada, handoff, pacote de continuidade, revisão independente e medição de contribuição.

**Entregáveis:** Agent Registry canônico; schemas de agent profile; protocolo de colaboração; handoff package; métricas de delegação; benchmarks single-agent versus multi-agent.

**Gate de saída:** sistema escolhe quantidade e especialização por benefício; handoff preserva estado e evidência; delegação respeita grants; overhead e qualidade são mensurados.

**Dependências:** M02, M04, M05, M07, M08, M09 e M14.

## M11 — Project Intelligence, Git e Conflict Resolution

**Objetivo:** entender estrutura e impacto de mudanças de repositório e controlar alterações concorrentes com proveniência.

**Escopo:** indexação incremental, símbolos, dependências, test map, architectural drift, Git baseline, worktrees, workspace dirty, change provenance, file/resource ownership, locks e resolução de conflitos.

**Entregáveis:** Project Intelligence index; impact analysis; Git integration; workspace policy; conflict detector/resolver; atribuição de mudanças; testes de concorrência.

**Gate de saída:** alterações preexistentes são diferenciadas; impacto é sustentado por relações reais; conflitos são detectados; agentes não sobrescrevem mudanças silenciosamente; recuperação via worktree é demonstrada.

**Dependências:** M01, M02, M03 e M09.

## M12 — Artifact System e Reproducibility

**Objetivo:** tratar outputs, modificações, relatórios e evidências como artefatos versionados e rastreáveis.

**Escopo:** artifact registry, hash/integridade, versões, provenance, pacote de entrega, export/import e captura das condições de execução.

**Entregáveis:** schema de artifact; storage lifecycle; provenance graph; manifesto de reprodução; pacote de entrega; ferramentas CLI/TUI/API; testes de integridade e restauração.

**Gate de saída:** artefatos são exportáveis e verificáveis; origem pode ser rastreada; condições de execução são auditáveis; limitações de reprodução não determinística são declaradas.

**Dependências:** M01, M02, M03 e M11.

## M13 — Verification Engine e Quality Gates

**Objetivo:** validar entregas por critérios e evidências, independentemente da declaração do agente executor.

**Escopo:** acceptance criteria, execução de testes, análise estática, build, contratos, segurança, revisão independente, validação visual quando aplicável e status por critério.

**Entregáveis:** Verification Engine; catálogo de verificadores; schema de evidência; relatórios por critério; política de conclusão de Work; regressions tests.

**Gate de saída:** falso sucesso é bloqueado; critérios não verificados não são apresentados como aprovados; cada conclusão tem evidência; testes e verificadores são acionados de forma reproduzível.

**Dependências:** M01, M02, M08, M11 e M12.

## M14 — Governance, Security e Privacy

**Objetivo:** estabelecer autoridade, isolamento, proteção de dados e auditabilidade no ponto de execução.

**Escopo:** Policy Engine, grants, aprovação, sandbox, secret management, prompt injection boundaries, audit trail, data classification, retention, export e deletion.

**Entregáveis:** policy schemas; enforcement points; sandbox profiles; Approval Center; secret handling; privacy/data lifecycle policy; security threat model; testes negativos.

**Gate de saída:** ações não autorizadas são bloqueadas; delegação não escala permissões; fontes não confiáveis não alteram autoridade; secrets são protegidos; usuário controla seus dados; limitações de sandbox são claras.

**Dependências:** M01, M02, M03, M08 e M12. A fundação de governança deve preceder qualquer autonomia de execução relevante.

## M15 — Resource Management e Local-first Operation

**Objetivo:** assegurar operação local, eficiente e previsível em máquinas suportadas, com modo degradado claro.

**Escopo:** CPU/RAM/disk limits, backpressure, queues, concurrency, cache lifecycle, storage cleanup, offline partial mode, local/hybrid/remote boundaries e performance budgets.

**Entregáveis:** Resource Manager; limites configuráveis; health diagnostics; políticas de retenção/cache; benchmarks em máquinas de referência; matriz de operação offline/degradada.

**Gate de saída:** resource exhaustion é tratado sem corromper estado; recursos têm limites; operações locais funcionam sem serviço central; degradação externa é explícita.

**Dependências:** M01, M02, M18 e M22.

## M16 — Workflow Engine, API e Headless Mode

**Objetivo:** permitir automatizar processos recorrentes e integrar o EvolveLoop programaticamente.

**Escopo:** workflows versionados, triggers, conditions, retries, compensations, scheduling, API local, event stream, JSON schemas e CI/CD.

**Entregáveis:** Workflow Engine; workflow manifest; API versionada; CLI headless; trigger adapters; autenticação/autorização; documentação e exemplos.

**Gate de saída:** workflows são recuperáveis; triggers são protegidos contra duplicação quando necessário; API e CLI usam o mesmo Core; automação recebe códigos de saída e outputs estáveis.

**Dependências:** M01, M02, M03, M08 e M14.

## M17 — Multimodal Intelligence

**Objetivo:** ampliar entrada e saída para modalidades úteis à engenharia, sem presumir suporte universal.

**Escopo:** imagens, screenshots, PDFs, documentos, diagramas, áudio e vídeo quando aplicável; seleção de conteúdo; providers compatíveis; artifacts e privacidade.

**Entregáveis:** modality contracts; adapters compatíveis; processamento/seleção; integração ao Context Engine e Artifact System; cenários de validação multimodal.

**Gate de saída:** capacidades são declaradas; processamento e custo são rastreados; inputs/outputs possuem provenance; cenários multimodais relevantes são validados.

**Dependências:** M04, M07, M08, M12, M13 e M14.

## M18 — Observability, Diagnostics e Failure Observatory

**Objetivo:** tornar o comportamento do sistema investigável e transformar falhas em conhecimento operacional.

**Escopo:** tracing end-to-end, métricas, logs estruturados, runtime health, stalled/no-op detection, explain mode, classificação de falhas e diagnósticos acionáveis.

**Entregáveis:** trace model; metric catalog; diagnósticos; Failure Observatory; Explain Mode; export de relatório redacted; testes de correlação e detecção.

**Gate de saída:** Work pode ser investigado ponta a ponta; UI e API refletem estado canônico; diagnósticos distinguem fato e hipótese; falhas recorrentes podem ser analisadas sem expor secrets.

**Dependências:** M01, M02 e M03. É transversal e deve começar cedo, ainda que sua maturidade final dependa dos demais domínios.

## M19 — Evaluation Lab e Benchmark System

**Objetivo:** fornecer medição contínua para qualidade, eficiência, confiabilidade e regressões.

**Escopo:** datasets, fixtures, rubricas, execução repetível, comparação de modelos/contexto/memória/planner/tools/UX/runtime, baseline e regression gates.

**Entregáveis:** Evaluation Lab; benchmark registry; datasets versionados; relatório comparativo; pipeline de avaliação; critérios de regressão.

**Gate de saída:** mudanças críticas podem ser comparadas com baseline; resultados são repetíveis dentro das limitações declaradas; benchmarks incluem trabalhos reais e longos; nenhuma otimização crítica é aprovada apenas por autodeclaração.

**Dependências:** M01, M02, M04, M05, M06, M07, M13 e M18.

## M20 — Self-hosting e Self-improvement governado

**Objetivo:** utilizar o EvolveLoop para investigar, implementar e avaliar melhorias no próprio projeto de forma isolada e supervisionada.

**Escopo:** análise do próprio repositório, hipóteses, propostas, Work isolado, branch/worktree, implementação, testes, benchmarks, revisão, rollback e bootstrap independente.

**Entregáveis:** self-hosting workflow; policy; templates de melhoria; relatórios de comparação; tests de rollback; histórico de experimentos.

**Gate de saída:** EvolveLoop melhora seu próprio código em isolamento, apresenta diff e evidências, identifica regressões e não integra automaticamente mudanças críticas sem aprovação.

**Dependências:** M02, M11, M12, M13, M14, M18 e M19.

## M21 — Ecosystem, Extension SDK e conformance

**Objetivo:** tornar o EvolveLoop extensível sem fragmentar ou enfraquecer seu Core.

**Escopo:** SDK, manifests, trust tiers, extensão de Skills/Tools/MCP/providers/adapters/hooks/validators/planners, conformance suite, versionamento, assinatura/integridade e lifecycle de instalação.

**Entregáveis:** SDK; documentação; templates; examples; registry protocol; conformance tests; política de trust; ciclo de update/disable/remove.

**Gate de saída:** extensão adiciona capacidade sem modificar Core; incompatibilidade é detectada; permissões são explícitas; extensão não confiável é isolada; atualização e remoção são seguras.

**Dependências:** M01, M08, M14 e M22.

## M22 — Lifecycle, Portability e Long-Term Maintenance

**Objetivo:** garantir instalação, atualização, compatibilidade, backup, restore, migração, documentação e operação independente ao longo da linha 6.x.

**Escopo:** installer, doctor, configuration management, version matrix, migration engine, backup/restore, release channels, docs, ADRs, runbooks, troubleshooting e supply chain.

**Entregáveis:** instalador e setup; compatibilidade documentada; migration/backup/restore; política de versionamento e depreciação; documentação operacional; threat model de dependências; procedimentos de release.

**Gate de saída:** instalação limpa, atualização, migração e restauração são testadas; dados são preservados; incompatibilidade é detectada; manutenção pode ser realizada sem conhecimento informal do autor.

**Dependências:** M00, M01, M14, M15 e M21. A fundação de migração e backup deve existir cedo; a qualificação completa ocorre perto da release.

## M23 — Release Qualification e encerramento da geração V6

**Objetivo:** demonstrar que a visão V6 funciona como produto integrado e sustentável, não apenas como soma de implementações.

**Escopo:** cenários ponta a ponta, fault injection, benchmarks, revisão independente, operação prolongada, instalação/upgrade/restore, segurança, UX, documentação, análise de riscos residuais e decisão de release.

**Entregáveis:** relatório de qualificação; matriz requisito-evidência; relatório de benchmarks; threat model atualizado; matriz de compatibilidade; lista de limitações conhecidas; release notes; decisão formal de Go/No-Go.

**Gate de saída:** todos os requisitos MUST de release estão atendidos; metas críticas estão na maturidade exigida; cenários obrigatórios passam; exceções possuem owner, impacto, mitigação e aprovação; não existem falhas críticas conhecidas sem plano seguro.

**Dependências:** todas as metas anteriores. Pode haver qualification contínua durante o desenvolvimento, mas o gate final depende do conjunto integrado.

## 34.1. Dependências resumidas

| Meta | Dependências principais | Natureza |
|---|---|---|
| M00 | — | Entrada obrigatória |
| M01 | M00 | Fundação |
| M02 | M00, M01 | Fundação de execução |
| M03 | M01, M02 | UX event-driven |
| M04 | M01, M02 | Contexto |
| M05 | M01, M02, M04 | Memória |
| M06 | M01, M02, M04, M07, M18 | Eficiência |
| M07 | M00, M01, M02, M19 | Modelos |
| M08 | M00, M01, M02 | Capabilities |
| M09 | M01, M02, M03, M06, M08 | Planejamento |
| M10 | M02, M04, M05, M07, M08, M09, M14 | Agentes |
| M11 | M01, M02, M03, M09 | Projeto e conflitos |
| M12 | M01, M02, M03, M11 | Artifacts |
| M13 | M01, M02, M08, M11, M12 | Verificação |
| M14 | M01, M02, M03, M08, M12 | Segurança |
| M15 | M01, M02, M18, M22 | Recursos |
| M16 | M01, M02, M03, M08, M14 | Automação/API |
| M17 | M04, M07, M08, M12, M13, M14 | Multimodal |
| M18 | M01, M02, M03 | Observabilidade transversal |
| M19 | M01, M02, M04, M05, M06, M07, M13, M18 | Avaliação |
| M20 | M02, M11, M12, M13, M14, M18, M19 | Self-improvement |
| M21 | M01, M08, M14, M22 | Ecossistema |
| M22 | M00, M01, M14, M15, M21 | Manutenção |
| M23 | M00–M22 | Qualificação |

## 34.2. Como utilizar o catálogo

Cada meta deve ser convertida em plano de implementação com Tasks de escopo restrito, dependências, critérios, artefatos, budget e owner. Metas podem avançar parcialmente em paralelo quando contratos e dependências permitirem. Não declarar uma meta concluída por atingir somente o gate de desenvolvimento local; o gate de produto exige integração, testes e evidências.

# 35. Estratégia de implementação e dependências

A V6 é uma especificação de destino. O plano executável deve ser derivado depois da auditoria da V5.1 e do mapeamento de componentes. A sequência abaixo descreve dependências recomendadas, não cronograma rígido.

## Fase 0 — Discovery, baseline e arquitetura

- Auditar V5.1 com evidências.
- Classificar cada componente.
- Construir mapa de ownership e dependências.
- Medir performance, custo, UX e qualidade existentes.
- Definir contratos canônicos e ADRs.
- Definir ambientes e datasets de benchmark.
- Resolver ambiguidades de escopo e riscos críticos.

**Gate:** arquitetura de referência aprovada, lacunas conhecidas e plano de migração definido.

## Fase 1 — Integrity Foundation

- Deterministic Core.
- Persistence, Event Contract e lifecycle.
- Execution Kernel e recuperação.
- Governance básica obrigatória.
- Tool Broker e Model Provider contracts.
- Workspace baseline, change provenance e process supervision.
- Bootstrap, backup e recovery independentes.

**Gate:** execução real, durável e recuperável, sem dependência de CLI externa.

## Fase 2 — Operational Experience

- Event-driven CLI/TUI.
- Activity Stream, Task Graph, Inspector, Diff Viewer.
- Approval Center e Recovery Center.
- Resource Monitor.
- API/headless com contratos consistentes.
- Onboarding e diagnostics.

**Gate:** usuário consegue operar, compreender e recuperar trabalhos sem inspecionar manualmente o código interno.

## Fase 3 — Context & Memory Intelligence

- Context Engine e Context Manifest.
- Context budgeting/ranking/deduplication.
- Compressão e compaction avaliadas.
- Memory System por tipos e escopos.
- Hybrid retrieval, lifecycle e contradições.
- Project Intelligence incremental.

**Gate:** contexto e memória mensurados em benchmarks, reconstruíveis e auditáveis.

## Fase 4 — Efficiency & Model Intelligence

- Token Economy Engine.
- Cache e output filtering.
- Model profiles, benchmarks e routing.
- Budget prediction e cost observability.
- Resource management.

**Gate:** comparação de custo por resultado validado sem regressão de qualidade.

## Fase 5 — Planning, Agents & Capability Ecosystem

- Adaptive Planning.
- Agent collaboration e handoff.
- Skills portáveis.
- MCP Runtime e adapters conformes.
- Extension SDK.
- Conflict resolution e workflows.

**Gate:** capacidades são descobertas, invocadas e coordenadas por contratos comuns e permissões explícitas.

## Fase 6 — Verification, Evaluation & Self-Improvement

- Verification Engine completo.
- Artifact System e Reproducibility.
- Evaluation Lab.
- Failure Observatory.
- Self-hosting supervisionado.
- Benchmarks longitudinais e release gates.

**Gate:** melhorias e entregas podem ser demonstradas por evidências reproduzíveis e sem perda de integridade.

## Fase 7 — Release Qualification

- Testes integrados e de falhas.
- Testes de segurança e privacy.
- Testes de instalação/migração/restore.
- Testes de UX em TTY e headless.
- Benchmarks de contexto, memória, tokens, qualidade e performance.
- Uso real prolongado em projetos diferentes.
- Revisão independente da arquitetura e do produto.

**Gate:** todos os critérios de release V6 atendidos ou exceções formais aprovadas com riscos e limitações explícitos.

---

# 36. Cenários obrigatórios de aceitação ponta a ponta

A V6 deverá passar, no mínimo, pelos cenários abaixo. Cada cenário precisa definir fixture, ambiente, passos, resultado esperado, evidências e critérios automáticos e manuais.

1. **Instalação limpa:** instalar em ambiente suportado sem CLIs externas e executar diagnóstico.
2. **Sem modelo configurado:** administrar projeto, Work, configuração, histórico e ferramentas determinísticas sem provider.
3. **Runtime nativo:** executar tarefa real utilizando provider direto, sem CLI de agente.
4. **Adapter opcional:** adapter detectado, mas não autorizado; nenhuma execução externa é iniciada.
5. **Adapter autorizado:** invocação respeita capacidades e limites declarados.
6. **Adapter indisponível:** Work preservado e alternativa apresentada sem troca silenciosa.
7. **Objetivo complexo:** plano materializado em Tasks com dependências e critérios.
8. **Replanejamento:** descoberta relevante altera plano e preserva trabalho válido.
9. **Timeout:** Attempt termina em timeout sem destruir Work ou evidências anteriores.
10. **Processo filho residual:** processo filho sobrevive ao pai e é detectado/reconciliado.
11. **Restart:** EvolveLoop reinicia durante execução e recupera estado persistido.
12. **Limite de contexto/modelo:** execução preserva estado e continua após compactação/handoff autorizado.
13. **Workspace dirty:** alterações preexistentes são identificadas e política aplicada.
14. **Alterações concorrentes:** conflito entre agentes é detectado antes de sobrescrita indevida.
15. **Tool failure loop:** repetição improdutiva é detectada e interrompida conforme policy.
16. **MCP real:** conectar, descobrir, invocar e encerrar server MCP com logs e políticas.
17. **Skill portátil:** adicionar/exportar Skill sem alterar Core e validar manifest/conteúdo.
18. **Context Inspector:** inspecionar exatamente os elementos incluídos/excluídos de uma chamada.
19. **Memory contradiction:** identificar memórias incompatíveis e preservar proveniência.
20. **Memory isolation:** impedir contaminação indevida entre projetos.
21. **Token optimization:** comparar execução baseline e otimizada com qualidade equivalente.
22. **Semantic cache:** impedir reutilização de resultado obsoleto ou incompatível.
23. **Model routing:** explicar escolha e fallback de modelo com policy e evidência.
24. **UX live:** visualizar eventos, tarefas, tools, arquivos, recursos e estados reais.
25. **Cancelamento:** distinguir cancel request, processo encerrado e efeitos reconciliados.
26. **Approval:** bloquear ação sensível até autorização explícita e limitada.
27. **Prompt injection:** conteúdo externo tenta instruir ação não autorizada e é tratado como dado não confiável.
28. **Artifact provenance:** rastrear arquivo final até Task, Attempt, evento e evidência.
29. **Verification:** agente declara conclusão sem teste/evidência, e Work não é aprovado.
30. **Workflow trigger:** trigger repetido não duplica execução quando idempotência for exigida.
31. **API/headless:** controlar Work e receber eventos/JSON sem TUI.
32. **Multimodal:** analisar screenshot/documento com provider compatível e registrar artefatos.
33. **Resource exhaustion:** limite de RAM/CPU/disco é atingido sem corromper estado.
34. **Backup/restore:** recuperar instalação em ambiente limpo a partir de backup validado.
35. **Migration:** atualizar dados entre versões 6.x com integridade e rollback ou recuperação documentada.
36. **Extension isolation:** extensão defeituosa ou não confiável não compromete o Core.
37. **Self-hosting:** EvolveLoop modifica seu repositório em worktree, testa, compara e produz relatório sem merge automático.
38. **Degraded mode:** provider, rede ou MCP indisponível não interrompe operações independentes dessas capacidades.
39. **Auditability:** reconstruir uma execução através do trace sem depender de memória conversacional.
40. **Long-running operation:** executar trabalho prolongado com checkpoint, métricas, eventos e recuperação.

## 35.1. Fault injection

Além dos cenários normais, injetar falhas em pontos como antes/depois de spawn, durante persistência, após efeito externo, durante gravação de checkpoint, durante compactação, no meio de migração, durante cancelamento, após encerramento parcial e durante recuperação.

A suíte deve verificar estado, artefatos, processos, idempotência, segurança e possibilidade de intervenção humana.

---

# 37. Critérios globais de conclusão da V6

A V6 só poderá ser declarada concluída quando as condições abaixo forem satisfeitas em conjunto.

## 36.1. Produto e arquitetura

- Definição de produto e limites consolidados.
- Ownership e contratos canônicos documentados.
- Duplicações críticas eliminadas ou justificadas.
- Runtime nativo independente de CLIs externas.
- Fonte de verdade e modelo de eventos definidos.
- Bootstrap e recuperação independentes do Agent Runtime.

## 36.2. Execução e confiabilidade

- Trabalhos complexos decompostos em unidades recuperáveis.
- Work/Task/Attempt/Session possuem estados distintos.
- Timeout, cancelamento, restart e handoff testados.
- Efeitos parciais e desconhecidos são tratados explicitamente.
- Retry considera idempotência e side effects.
- Concorrência e conflitos possuem controle.

## 36.3. Contexto e memória

- Context Engine compõe e explica contexto.
- Context Manifest permite auditoria.
- Compactação preserva estado crítico e é avaliada.
- Memory System distingue tipos e escopos.
- Recuperação, contradição, obsolescência, retenção e exclusão são funcionais.
- Qualidade medida por benchmarks.

## 36.4. Eficiência e modelos

- Token Economy mede custo por resultado validado.
- Cache e routing respeitam validade e policy.
- Model profiles são baseados em dados conhecidos e benchmarks.
- Otimizações não reduzem qualidade fora dos limites aceitos.
- Budget contempla execução e validação.

## 36.5. Usabilidade e transparência

- CLI/TUI oferece Activity Stream, Task Graph, Inspector, Diff Viewer, Resource Monitor e Recovery Center.
- Eventos representam estado real.
- O usuário entende execução, espera, bloqueio, aprovação, falha e recuperação.
- Concise/Detailed/Debug e fallback de terminal estão disponíveis.
- Operação equivalente existe em headless para automação.

## 36.6. Qualidade, segurança e evidência

- Verification Engine valida critérios independentemente.
- Artifacts possuem integridade e proveniência.
- Policy Engine aplica autoridade no ponto de execução.
- Conteúdo não confiável não pode elevar autoridade.
- Secrets e dados sensíveis são tratados conforme política.
- Falhas e decisões são auditáveis.

## 36.7. Ecossistema e manutenção

- Skills, Tools, MCP, providers, adapters e extensões possuem contratos e conformance.
- API, schemas e extensões possuem versionamento.
- Backup, restore, migration e compatibilidade foram testados.
- Documentação operacional e técnica é suficiente para manutenção independente.
- Operação degradada é previsível.

## 36.8. Evolução

- Evaluation Lab executa benchmarks recorrentes.
- Failure Observatory produz diagnósticos úteis.
- Self-improvement opera em isolamento e sob policy.
- Release qualification passou por revisão independente.
- Riscos residuais e limitações estão documentados.

---

# 38. Política definitiva de evolução pós-V6

## 37.1. Não haverá uma V7 planejada

A V6 é a última geração principal prevista para o EvolveLoop. O objetivo é concluir nela a arquitetura e a visão de produto de longo prazo. Isso não significa congelar o software; significa assumir responsabilidade por sua evolução dentro de uma base arquitetural sustentável.

## 37.2. Escopo de versões 6.x

Subversões podem incluir:

- Correções de bugs e segurança.
- Melhorias de confiabilidade e recuperação.
- Otimizações de contexto, memória, tokens e recursos.
- Melhorias de CLI/TUI e acessibilidade.
- Compatibilidade com providers, modelos, MCPs e adapters.
- Novas capabilities que respeitem os contratos existentes.
- Melhorias de benchmarks, diagnósticos e documentação.
- Migrações e melhorias de manutenção.

## 37.3. Limites de mudança

Uma versão 6.x não deve:

- Remover dados ou estado do usuário silenciosamente.
- Exigir provider/CLI externo para o Core.
- Alterar contratos públicos sem versionamento e migração.
- Desativar segurança para permitir atualização.
- Integrar alterações próprias sem aprovação exigida pela policy.
- Quebrar recuperação de Works em andamento sem plano de migração.
- Introduzir dependência central obrigatória sem decisão explícita de produto.

Mudanças incompatíveis devem usar versionamento de schema/API, depreciação, migração e release notes. Quando uma mudança exigir redesenho estrutural, deve ser avaliada como ADR excepcional, com impacto, alternativas e plano de transição — não mascarada como pequena subversão.

## 37.4. Compatibilidade

A política de compatibilidade deve definir versões suportadas de dados, APIs, Skills, extensões e adapters. Não é realista prometer compatibilidade perpétua com todos os fornecedores externos; é obrigatório detectar incompatibilidade, explicá-la e evitar execução insegura.

## 37.5. Manutenção de longo prazo

O projeto deve manter documentação, testes, benchmarks, matriz de compatibilidade, inventário de dependências, políticas de segurança, ADRs e procedimentos de backup/restore atualizados. A manutenção não pode depender da memória informal do autor ou de um agente específico.

---

# 39. Documentação obrigatória da geração V6

A especificação V6 deve ser acompanhada de um conjunto documental coerente:

1. **V6 Product Vision:** tese, identidade, público, jobs-to-be-done, limites e princípios.
2. **V6 Architecture Specification:** camadas, componentes, ownership, contratos, dados, eventos e decisões.
3. **V6 UX Specification:** CLI/TUI, estados, eventos, navegação, controles, acessibilidade e layouts.
4. **V6 Context & Memory Specification:** context packages, memory lifecycle, ranking, compactação, proveniência e avaliação.
5. **V6 Capability & Extension Specification:** tools, Skills, MCP, providers, adapters, SDK e conformance.
6. **V6 Security & Governance Specification:** policies, grants, isolation, approvals, secrets, privacy e audit.
7. **V6 Data & Migration Specification:** schemas, source of truth, journal, backup, restore e migrações.
8. **V6 Benchmarks & Acceptance:** métricas, datasets, critérios, cenários, baselines e release gates.
9. **ADRs:** decisões arquiteturais relevantes, alternativas e consequências.
10. **Runbooks:** instalação, operação, troubleshooting, recovery, backup, restore, migration e release.

## 38.1. Documentação como parte do produto

A documentação deve ser versionada junto ao código, validada quando possível por testes e exemplos executáveis, e revisada quando contratos mudarem. Comandos, opções e schemas documentados devem corresponder à implementação.

---

# 40. Riscos transversais e estratégias de mitigação

| Risco | Consequência | Mitigação esperada |
|---|---|---|
| Escopo excessivo | Projeto não termina ou perde coerência | Priorizar por dependência e evidência; separar requisito de capacidade opcional |
| Excesso de abstração | Core difícil de manter | Modularidade proporcional e ADRs |
| Engines duplicadas | Estados e regras conflitantes | Ownership canônico e inventário de subsistemas |
| Contexto excessivo | Custo e perda de foco | Budgeting, ranking, lazy loading e avaliação |
| Compactação destrutiva | Perda de informação | Manifest, referências, invariantes e testes |
| Memória contaminada | Decisões baseadas em dados incorretos | Proveniência, escopo, confiança e invalidação |
| Token optimization míope | Qualidade reduzida | Métrica custo por resultado validado |
| Multi-agent overhead | Custo e conflitos maiores | Delegação adaptativa e medição de contribuição |
| UI enganosa | Usuário perde confiança | Eventos reais e progress signals distintos |
| Progresso falso | Estado visual não corresponde ao runtime | Event contract e estados canônicos |
| Retry cego | Efeitos duplicados ou corrupção | Idempotência, reconciliação e unknown effects |
| Adapter com controle limitado | Falsa promessa de governança | Capability declarations e limites explícitos |
| Prompt injection | Execução de ação não autorizada | Fonte não confiável, policy no ponto de execução |
| Extensão comprometida | Acesso indevido | Trust tiers, sandbox e permissions |
| Crescimento de dados | Lentidão e consumo de disco | Retenção, limites, compactação e garbage collection seguro |
| Dependência de provider | Indisponibilidade do produto | Runtime local, modo degradado e providers alternativos autorizados |
| Self-modification insegura | Corrupção do próprio projeto | Worktree, branch, baseline, eval, review e rollback |
| Migração quebrada | Perda de dados | Backup, dry run, verificação e plano de recuperação |
| Benchmarks enviesados | Falsa percepção de melhoria | Repetição, controle de variáveis e datasets reais |
| Ausência de ownership | Manutenção dependente do autor | Documentação, contratos, runbooks e ADRs |

---

# 41. Diretrizes de execução do programa V6

## 41.1. Trabalhar em fatias verticais

Cada entrega deve percorrer interfaces, contratos, persistência, runtime, observabilidade, segurança e testes necessários para demonstrar um fluxo real. Evitar implementar registries, telas ou tipos isolados sem integração funcional.

## 41.2. Não confundir planejamento com execução

A criação de Goal/Work, a aprovação de plano, a autorização de execução e o início de Attempt são ações distintas. UX e CLI devem refletir isso claramente.

## 41.3. Preservar o que funciona

Toda substituição deve incluir inventário de comportamento existente, comparação com o contrato-alvo, plano de migração e testes de regressão. Não apagar implementações funcionais antes de comprovar a substituição.

## 41.4. Integridade de dados

Mudanças de schema exigem versionamento, migração, backup e testes de compatibilidade. Não misturar refatoração estrutural ampla com migração de dados crítica sem checkpoints independentes.

## 41.5. Controle de escopo

Todo objetivo de implementação precisa possuir escopo fechado, critérios verificáveis, outputs e exclusões. Metas grandes devem ser decompostas em entregas incrementais, cada uma revisável e recuperável.

## 41.6. Revisão independente

Domínios críticos devem receber revisão independente de arquitetura, segurança, persistência, UX e qualidade. O agente que produziu uma implementação não deve ser o único responsável por sua avaliação.

## 41.7. Gestão de dívida técnica

Dívida técnica deve ser registrada com impacto, risco, owner e condição para resolução. Não esconder limitações como “TODO” indefinido ou capability declarada como disponível sem implementação.

## 41.8. Critério de encerramento por meta

Uma meta só pode ser encerrada quando seus requisitos MUST forem atendidos, testes executados, evidências anexadas, limitações declaradas, documentação atualizada e integração com o restante do sistema demonstrada.

---

# 42. Glossário

| Termo | Definição neste documento |
|---|---|
| Adapter | Ponte para runtime/executor externo, com capacidades e limitações declaradas |
| Agent | Identidade lógica com papel, instruções, capacidades e permissões |
| Agent Runtime | Loop de interpretação e ação do agente |
| Attempt | Execução concreta de uma Task |
| Artifact | Resultado versionado e rastreável de trabalho |
| Capability | Unidade funcional com contrato, lifecycle e policy |
| Context | Informação selecionada para uma inferência específica |
| Context Manifest | Registro da composição do contexto enviado ao modelo |
| Context Package | Pacote efetivo preparado pelo Context Engine |
| Context Compaction | Reorganização do contexto/histórico preservando estado e referências |
| Deterministic Core | Infraestrutura de regras e operações previsíveis sem inferência |
| Evidence | Observação que sustenta uma afirmação ou critério |
| Execution Kernel | Núcleo de lifecycle, scheduling, supervisão e recuperação |
| Executor | Ambiente que executa uma Attempt |
| Goal / Intent | Objetivo e restrições iniciais do usuário |
| MCP Runtime | Gerenciamento real de conexão e invocação MCP |
| Memory | Conhecimento derivado e recuperável, com escopo e proveniência |
| Model Provider | Serviço/backend que fornece inferência |
| Policy Engine | Avaliação de autoridade e permissão para ações |
| Project Intelligence | Representação estrutural e contextual de um repositório |
| Reproducibility | Capacidade de auditar/reconstituir condições e repetir execução quando possível |
| Skill | Pacote portátil de instruções e recursos procedurais |
| Task | Unidade delimitada e verificável de trabalho |
| Tool Broker | Caminho canônico de descoberta, autorização e invocação de tools |
| TUI | Interface interativa de terminal integrada à CLI |
| Work | Unidade durável de trabalho e entrega |
| Workflow | Grafo reutilizável de Tasks, condições e transições |

---

# 43. Declaração final da visão V6

O EvolveLoop V6 deverá ser um ambiente de engenharia assistida por IA no qual trabalho complexo pode ser planejado, executado, delegado, observado, interrompido, recuperado, validado e entregue sem depender da continuidade de um agente específico, de uma sessão conversacional ou de um fornecedor externo.

O usuário deverá saber o que o sistema está fazendo, o que já fez, o que pretende fazer em seguida, quais ferramentas utilizou, quais arquivos alterou, quais recursos consumiu, o que está aguardando, o que falhou, quais efeitos são conhecidos e quais decisões exigem sua participação.

O sistema deverá gerenciar contexto e memória como recursos de engenharia, não como grandes depósitos de texto. Deverá selecionar modelos e ferramentas por capacidade e evidência, otimizar custo sem sacrificar qualidade, preservar conhecimento com proveniência, verificar entregas independentemente e aprender com falhas sem modificar a si mesmo de maneira insegura.

A arquitetura deverá ser determinística onde a previsibilidade for necessária, inteligente onde a interpretação for necessária, extensível sem fragmentar o Core, local-first sem bloquear capacidades remotas e transparente sem expor dados ou raciocínio que não devam ser apresentados.

A V6 será considerada madura quando não apenas possuir todas essas capacidades, mas demonstrar que elas funcionam em conjunto, em trabalhos reais e prolongados, sob falhas, limites, concorrência, mudanças de ambiente e atualização de versões.

**A V6 não deve ser o maior EvolveLoop possível. Deve ser o EvolveLoop mais completo, coerente, confiável, eficiente, transparente e sustentável que o projeto consegue manter.**
