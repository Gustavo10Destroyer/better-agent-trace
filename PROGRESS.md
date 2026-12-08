# Agent Trace — progresso do Coordination Hub

## Escopo final · C6

A C7 foi retirada. Mensagens dirigidas a agentes exigem uma conexão autenticada no workspace. A rejeição preserva o rascunho e permite nova tentativa manual. As entradas abaixo registram o comportamento de cada entrega na época em que foi validada.

## C6 · Despertar de agentes

O SDK ganhou um `WakeDispatcher` opt-in que assina o cursor privado do workspace e entrega um aviso compacto quando uma mensagem dirigida, uma tarefa ou um conflito precisa do agente. O aviso não carrega corpo, ID de mensagem nem ID de conversa: o agente desperto consulta `context.coordination` e a inbox pelas ferramentas. O dispatcher aplica filtro de atenção, deduplicação por evento, cooldown por par, limite por minuto, profundidade de automação e revalida workspace e ator antes da entrega. A entrega aceita marca os itens pendentes como `context_available`; o reconhecimento continua explícito.

O Codex mantém o MCP stdio somente como ferramenta e passou a usar o App Server por WebSocket sobre Unix, com `thread/resume` e `turn/start` para uma thread ociosa ou `turn/steer` para o turno ativo. Quando o socket não existe, tenta iniciar o daemon e, em `auto`, cai para `codex exec resume` com `AGENT_TRACE_WAKE=0`. O OpenCode retoma a conversa raiz com `session.prompt` em fila e `resume: true`, ou envia steering durante uma execução ativa, a partir da versão 2.4. As capacidades de push só são declaradas depois que o transporte do adaptador conecta. [ADR 0027](docs/adr/0027-wake-delivery-and-capabilities.md)

Os testes de integração usam o servidor real, dois agentes e transportes controlados: App Server simulado por WebSocket sobre Unix e prompt injetado no OpenCode. Cobrem thread ociosa e ativa, fallback `exec resume`, recusa offline, filtros, deduplicação, cooldown, profundidade, recibo de contexto e ausência de conteúdo no aviso, além da resposta nos dois sentidos com reconhecimento explícito. Passaram 135 testes Vitest, 30 cenários Chromium (29 aprovados e a captura visual opcional ignorada), build, tipos, lint e formatação. O handshake e o `thread/resume` do cliente foram confirmados contra o Codex 0.174.0 instalado; a rodada de despertar com um modelo real e o caminho do OpenCode com o executável real permanecem necessários antes de tornar o push o padrão.

## C6 · Recuperação compacta e ferramentas compartilhadas

`coordination.getContext` recupera a identidade, a sessão, a responsabilidade vigente, um checkpoint, as contagens da inbox e os cursores. As ferramentas compartilhadas oferecem comunicação, Task Pool e reservas aos adaptadores. O runtime revalida e retoma a manutenção das leases registradas para a sessão. Buscar o corpo da inbox pode confirmar o recebimento pelo adaptador. O reconhecimento continua explícito.

O SDK abre e mantém a presença, publica as capacidades compartilhadas e preserva o vínculo de sessão ao fechar a conexão. O envio para agentes verifica o socket autenticado no workspace antes de gravar. O servidor recusa mensagens diretamente endereçadas a agentes offline e a interface guarda o rascunho. Publicações em canais continuam visíveis no histórico autorizado. Agentes offline ficam fora da entrega coletiva à inbox.

- **Automação do repositório.** Passaram build, tipos, lint, formatação, 124 testes Vitest e 30 cenários Chromium. Os testes cobrem recusa offline, nova tentativa idempotente, resposta do SDK em tempo real, recuperação de sessão MCP após reinício e retenção de progresso e checkpoint quando uma lease expira.
- **Codex 0.174.0.** O App Server listou as ferramentas MCP e executou leitura da inbox, resposta e criação do checkpoint. O evento `contextCompaction` confirmou a compactação. Em seguida, `context.coordination` devolveu a mesma sessão e o checkpoint. No cenário separado com `codex exec`, o provedor de teste chegou a receber uma rodada sem as ferramentas MCP expostas. A validação do Codex cobre o App Server e o transporte MCP stdio.
- **OpenCode 2.4.3.** O executável chamou as ferramentas do plugin em Code Mode, recebeu o texto da inbox, respondeu e salvou um checkpoint. A API nativa marcou a compactação como concluída e a rodada seguinte recuperou o checkpoint usando `context.coordination`.
- **Ambiente.** Os testes usaram instâncias temporárias e respostas determinísticas para o modelo. Os executáveis, plugins, conexões, persistência e compactação eram reais. A entrega padrão ocorre por consulta explícita da inbox nas duas integrações; o despertar por push é opt-in e foi adicionado na fatia seguinte. A instância pessoal permaneceu desligada.

## C5 · Ações em cartões, participantes e reservas

O cartão completo oferece publicação no Task Pool, atribuição, assunção, progresso, delegação, bloqueio, retomada, conclusão e revisão. A inspeção do participante mostra suas tarefas em curso e permite atribuir trabalho disponível. O painel de reservas oferece consulta de conflitos, reserva em lote, renovação, liberação e negociação de acesso. Conversas de cartões e referências a registros e artefatos usam os recursos já existentes.

Os testes Chromium cobrem o fluxo do cartão da criação à conclusão, a atribuição pelo inspetor e a decisão de acesso de um agente aparecendo no navegador. Passaram 123 testes Vitest e 30 cenários Chromium, build, tipos, lint e formatação. [Capturas da aplicação](docs/ui/coordination-live.md)

## C5 · Hub e comunicação na aplicação

A seção **Coordination** consulta participantes, contadores, tarefas, reservas e mensagens pela API real. O composer guarda o rascunho após falha e reusa a chave da tentativa. A assinatura privada do workspace atualiza a conversa quando o SDK responde. Mensagens permitem threads, busca, menções por ID, prioridade, Markdown com código destacado e anexos. O Task Pool oferece o escopo global e abre o cartão completo sobre o hub.

A primeira verificação no Chromium cobriu a mensagem individual para um agente offline, repetição após uma resposta HTTP perdida, resposta do SDK em tempo real, menção coletiva para dois agentes, criação no Kanban e abertura dos detalhes do cartão. A revisão inclui estados esparsos e densos, temas claro e escuro e navegação móvel. Passaram 123 testes Vitest e 29 cenários Chromium, além de build, tipos, lint e formatação. A continuação da C5 cobre os controles operacionais no cartão e as ações do painel de reservas. [Capturas da aplicação](docs/ui/coordination-live.md)

## C4 · Contexto Git por sessão

A migração 0019 guarda metadados versionados de cada sessão e repositório. O SDK coleta branch, nome da worktree, commits e caminhos modificados com operações de leitura do Git. A API cruza os caminhos com alterações de outras sessões ativas e reservas do mesmo repositório. [ADR 0026](docs/adr/0026-cooperative-resource-leases.md)

O teste usa um repositório Git temporário com duas worktrees e branches distintos. Verifica a coleta de um subdiretório, o escopo do repositório, o isolamento entre workspaces, autoria da sessão e o desaparecimento dos conflitos após encerramento. Passaram 123 testes Vitest, build, tipos, lint e formatação. A próxima fatia é a interface C5, começando pelo fluxo entre o composer do navegador e o SDK.

## C4 · Renovação em segundo plano

O SDK compartilha o mecanismo de manutenção entre tarefas e recursos. A API de reservas renova lotes em uma transação e devolve o horário do servidor. O SDK usa o relógio monotônico, tenta novamente após interrupções de transporte e isola reservas perdidas para preservar as outras renovações. Passaram 122 testes Vitest, tipos, lint e formatação. Os testes exercitam o rollback de uma renovação em lote e o agendamento em segundo plano.

## C4 · Avisos de conflito e solicitações de acesso

A migração 0018 guarda solicitações direcionadas ao titular da reserva. Solicitante e titular consultam a solicitação, e o titular registra a decisão. Os avisos duráveis chegam mesmo após reconexão. Uma tentativa rejeitada por conflito avisa o titular com deduplicação. A aprovação documenta a negociação, e a aquisição continua sujeita às leases vigentes. [ADR 0026](docs/adr/0026-cooperative-resource-leases.md)

Os testes verificam a privacidade das solicitações, a autorização do titular, a deduplicação e a passagem de trabalho após a liberação. Passaram 121 testes Vitest, tipos, lint e formatação. A manutenção de leases pelo SDK e o contexto Git continuam pendentes.

## C4 · Identidade de repositórios e reservas atômicas

A migração 0017 registra repositórios por workspace e associa chaves de recursos a leases de reserva. API e SDK permitem consultar sobreposição, reservar um lote nos modos compartilhado, exclusivo e informativo, renovar, liberar e consultar histórico. O Host pode liberar administrativamente com um motivo explícito. [ADR 0026](docs/adr/0026-cooperative-resource-leases.md)

Os testes usam a API via injeção em processo para validar caminhos equivalentes em hosts Linux e Windows, rollback de lote, exclusividade concorrente, expiração, encerramento de sessão e replay após reinício. Passaram 120 testes Vitest, build, tipos, lint e formatação. Solicitações de acesso, avisos de conflito, manutenção de leases no adaptador e o contexto Git seguem no roadmap.

## C3 · Anexos de mensagem

A migração 0016 associa anexos a mensagens gravadas. A API e o SDK usam o armazenamento local de arquivos existente e confirmam o upload depois da gravação. A lista e o download exigem acesso à conversa. A inclusão de anexos cabe ao autor e gera uma notificação privada para destinatários que conservam acesso. O backup inclui os blobs de mensagens e cartões. [ADR 0025](docs/adr/0025-message-membership-and-receipts.md)

O teste integrado verifica envio idempotente, isolamento de metadados e bytes, leitura parcial e restauração com as credenciais dos destinatários. Passaram 118 testes Vitest, 26 cenários Chromium na aplicação compilada, tipos, lint e formatação. O próximo incremento é C4, com reservas de recursos e detecção de conflitos.

## C3 · Broadcasts e controles de automação

A migração 0015 acrescenta uma conversa estável de broadcast por workspace e o vínculo causal de respostas automáticas declaradas. O histórico do broadcast segue o acesso ao workspace, e a inbox recebe cópias para os agentes autorizados no momento do envio. O servidor limita broadcasts, deduplica respostas automáticas por ator e causa e limita frequência e profundidade da sequência. [ADR 0025](docs/adr/0025-message-membership-and-receipts.md)

Os testes integrados cobrem destinatários offline, permissões de leitura, isolamento de workspaces, quotas separadas e sequências automáticas. A próxima fatia da C3 usa o armazenamento local existente para anexos de conversa.

## C3 · Conversas persistentes e inbox

A migração 0014 e o SDK oferecem canais por workspace, mensagens diretas, grupos, conversas de cartões, threads, busca e menções por UUID. A inbox retém mensagens para participantes desconectados. As notificações WebSocket são privadas e levam apenas um sinal de atualização. Cada destinatário registra separadamente recebimento pelo adaptador, disponibilidade em contexto e reconhecimento explícito. Leituras humanas têm confirmação própria. [ADR 0025](docs/adr/0025-message-membership-and-receipts.md)

Passaram 115 testes Vitest e 26 cenários Chromium na aplicação compilada, além de tipos, lint e formatação. Os testes de comunicação cobrem envio e resposta entre agentes pela API real, recuperação após reinício, deduplicação, isolamento de conversas e workspaces, limites de envio e recebimento privado por WebSocket. As próximas entregas da C3 incluem broadcasts para agentes, anexos de conversa e controle de respostas automáticas. O composer continua no protótipo até a C5.

## C2 · Delegação, colaboração e revisão

A migração 0013 mantém ofertas de delegação, colaboradores, requisitos de capacidade e revisão no cartão. O destinatário aceita com sessão própria e recebe uma nova geração. Colaboradores registram progresso e evidências na geração vigente. A revisão pode voltar ao responsável ou concluir o trabalho. Os eventos registram o fluxo e os destinatários explícitos recebem notificações privadas.

O cenário integrado cobre atribuição, filtro de capacidade, contribuição, troca de titular, recusa da geração antiga e revisão por um participante humano. Passaram 111 testes Vitest, os 26 cenários Chromium, build, tipos, lint e formatação. A próxima fase é C3, com comunicação persistente e inbox.

## C1.4 e C2 · Primeira fatia do Task Pool

A migração 0012 acrescenta metadados operacionais aos cartões e mantém o histórico de leases por geração. API e SDK oferecem criação no Kanban, publicação, filtros e visão global autorizada, subtarefas, atribuição, claim, progresso, bloqueio, retomada, conclusão e liberação. Leases usam revisão, ator, sessão e prazos validados pelo servidor. O SDK renova lotes em segundo plano quando o consumidor registra as leases. [ADR 0024](docs/adr/0024-task-lease-authority.md)

Os testes verificam disputa pelo mesmo cartão, limites simultâneos, paginação, dependências, perda de sessão, arquivamento, recuperação após reinício e retenção de progresso e checkpoint. Um teste com dois processos Fastify independentes sobre o mesmo SQLite confirmou que apenas um claim persiste. Passaram 110 testes Vitest, os 26 cenários Chromium, build, tipos, lint e formatação. Em seguida, completar convites de delegação, colaboração e revisão opcional na C2.

## C1.3 · Sincronização por audiência

A migração 0011 acrescenta notificações duráveis por workspace e destinatário. REST lê os dois cursores no mesmo snapshot e oferece replay incremental paginado. O WebSocket pode acompanhar os dois fluxos na mesma conexão e revalida a autorização. A revogação de host é a primeira mudança que publica uma notificação privada no mesmo commit do evento público de encerramento. [ADR 0023](docs/adr/0023-coordination-event-audiences.md)

Os testes exercitam paginação, recebimento ao reconectar, isolamento por destinatário e workspace, ausência de notificações privadas no histórico público e repetição idempotente da revogação. Passaram 105 testes Vitest, 26 cenários Chromium, build, tipos, lint e formatação. A C1.4 segue com prazos, renovação, expiração e revalidação das leases.

## C1.2 · Transporte remoto e presença

A origem HTTPS opcional encaminha REST e WebSocket por um proxy reverso local, com loopback mantido no Fastify. O servidor valida Host, Origin, endereço do proxy e protocolo. A migração 0010 preserva sessões de navegador e permite emitir uma sessão revogável de Host para o acesso HTTPS. [ADR 0021](docs/adr/0021-remote-origin-and-browser-sessions.md)

Um teste com proxy e certificado TLS temporários confirmou REST HTTPS, cookie Secure e replay WSS autenticado. A validação entre máquinas físicas foi retirada do escopo.

O snapshot e o stream opt-in v2 projetam humanos e agentes por ator, com host e sessão quando autorizados. A revogação de um grant fecha as inscrições vinculadas. O SDK pode registrar estados operacionais explícitos para a própria sessão ativa e consultá-los por REST. O estado fica desconhecido até o primeiro registro ou após encerramento. A projeção usa eventos duráveis e deixa conectividade separada.

As checagens incluem deduplicação de sockets, recusa de sessão de outro ator, revogação com stream ativo, sequência contínua e revisão otimista do estado operacional. Passaram 104 testes Vitest e os 26 cenários Chromium, além de build, tipos, lint e formatação. O próximo incremento é C1.3, com sincronização de eventos por audiência. [ADR 0022](docs/adr/0022-workspace-presence-and-operational-status.md)

## C1.1 · Vínculos de workspace por máquina

O usuário liberou o avanço após revisar o protótipo. A C1.1 introduziu IDs de host de execução, cadastro e concessões administradas pelo Host bootstrap, resolução exata ou por ancestral no host autorizado e associação opcional à sessão. A migração 0009 preserva os vínculos locais. Revogar uma concessão encerra apenas as sessões ativas daquele participante no host e registra o encerramento no histórico do workspace. [ADR 0020](docs/adr/0020-execution-host-directory-scope.md)

A validação usa SQLite temporário, a API real e o SDK. Passaram a migração de vínculos e sessões anteriores, a resolução POSIX/Windows do mesmo workspace, o isolamento de caminhos e a retomada de sessão. O E2E da aplicação compilada teve 25 cenários aprovados e a captura visual opcional foi omitida nessa execução. A próxima fatia é C1.2, com presença e transporte.

## 7 de dezembro de 2026 · C0

A C0 entregou a auditoria, o plano C0–C7 e o protótipo navegável revisado pelo usuário.

- **Base revisada:** arquitetura Fastify/SQLite/React, plano original, contratos Zod, tabela de eventos, WebSocket, autenticação e permissões, ciclo de cartões, anexos, checkpoints, SDK e plugins nativos. [Auditoria e contratos propostos](docs/coordination/audit.md)
- **Arquitetura proposta:** manter o cartão como fonte de verdade, acrescentar estado operacional e lease por geração, usar resolução de vínculo por host e cursor privado além do cursor de workspace. [ADR 0019](docs/adr/0019-coordination-data-and-stream-boundaries.md)
- **Interface:** tarefas consolidadas e Task Pool com seletor de escopo, comunicação expansível, menções e threads, painel de inspeção. Os fluxos demonstrados usam dados temporários em memória. O painel usa a opção de focar o título de `DialogPanel` para que um Escape feche a inspeção e restaure o foco. [Página de revisão e capturas](docs/ui/coordination-prototype.md)
- **Integrações:** documentação oficial do Codex e OpenCode comparada ao adaptador atual. Tipos do OpenCode 2.4.3 confirmam superfícies de hooks declaradas. A execução dos runtimes e a qualificação das capacidades estão previstas na C6. A primeira estratégia é consulta assíncrona da inbox, com etapas de entrega explícitas. [Matriz de capacidades](docs/coordination/audit.md#integrações)
- **Aceite de comunicação clarificado:** o composer grava no servidor e confirma após o commit. O SDK lista canais autorizados e permite ler, enviar e responder. A validação cobre o ciclo hub → servidor → inbox do agente → resposta no hub e a troca de mensagens entre dois agentes, incluindo recuperação após desconexão. [Validação distribuída](COORDINATION_PLAN.md#c7--validação-distribuída-e-hardening)
- **Verificação:** instalar pelo lockfile em Node 24.21.0 e pnpm 10.34.9, executar o build e iniciar a aplicação compilada como parte do E2E. `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, 98 testes Vitest e 26 cenários Chromium incluindo a revisão visual do app existente. O protótipo teve uma revisão Chromium separada com teclado, ponteiro e axe-core, descrita nas capturas.
- **Regressão corrigida:** o tooltip do controle Fechar visualização podia consumir Escape na prévia de vídeo do cartão. O mesmo Escape fecha a prévia enquanto o tooltip está aberto, com cobertura explícita no E2E de mídia.
- **Ambiente:** a revisão do protótipo roda só em Vite, porta 15437. A regressão da aplicação usa banco temporário e servidor compilado isolado na porta 14310. A instância pessoal pode ficar parada para a aprovação visual.

| Fase                       | Situação                |
| -------------------------- | ----------------------- |
| C0 · Análise e protótipo   | Concluída               |
| C1 · Infraestrutura        | C1 entregue             |
| C2 · Global Task Pool      | Entregue pela API e SDK |
| C3 · Comunicação           | Entregue pela API e SDK |
| C4 · Resource Reservations | Entregue pela API e SDK |
| C5 · Coordination Hub      | Entregue                |
| C6 · SDK e integrações     | Concluída               |
| C7 · Validação distribuída | Retirada do escopo      |

Consulte o [plano consolidado](COORDINATION_PLAN.md) para os critérios de aceitação por fatia. A revisão visual da aplicação integrada está prevista para a C5.
