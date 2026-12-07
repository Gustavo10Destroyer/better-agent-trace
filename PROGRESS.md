# Agent Trace — progresso do Coordination Hub

## 7 de dezembro de 2026 · C0 em revisão

A auditoria, o plano C0–C7 e o protótipo estão prontos para revisão. A aprovação visual é a próxima decisão. A primeira fatia depois da aprovação é C1.1, com host de execução, migração de bindings legados e resolução autorizada por host/caminho.

- **Base revisada:** arquitetura Fastify/SQLite/React, plano original, contratos Zod, tabela de eventos, WebSocket, autenticação e permissões, ciclo de cartões, anexos, checkpoints, SDK e plugins nativos. [Auditoria e contratos propostos](docs/coordination/audit.md)
- **Arquitetura proposta:** manter o cartão como fonte de verdade, acrescentar estado operacional e lease por geração, usar resolução de vínculo por host e cursor privado além do cursor de workspace. [ADR 0019](docs/adr/0019-coordination-data-and-stream-boundaries.md)
- **Interface:** tarefas consolidadas e Task Pool com seletor de escopo, comunicação expansível, menções e threads, painel de inspeção. Os fluxos demonstrados usam dados temporários em memória. O painel usa a opção de focar o título de `DialogPanel` para que um Escape feche a inspeção e restaure o foco. [Página de revisão e capturas](docs/ui/coordination-prototype.md)
- **Integrações:** documentação oficial do Codex e OpenCode comparada ao adaptador atual. Tipos do OpenCode 2.4.3 confirmam superfícies de hooks declaradas. A execução dos runtimes e a qualificação das capacidades estão previstas em C6/C7. A primeira estratégia é consulta assíncrona da inbox, com etapas de entrega explícitas. [Matriz de capacidades](docs/coordination/audit.md#integrações)
- **Aceite de comunicação clarificado:** o composer grava no servidor e confirma após o commit. O SDK lista canais autorizados e permite ler, enviar e responder. A validação cobre o ciclo hub → servidor → inbox do agente → resposta no hub e a troca de mensagens entre dois agentes, incluindo recuperação após desconexão. [Validação distribuída](COORDINATION_PLAN.md#c7--validação-distribuída-e-hardening)
- **Verificação:** instalar pelo lockfile em Node 24.21.0 e pnpm 10.34.9, executar o build e iniciar a aplicação compilada como parte do E2E. `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, 98 testes Vitest e 26 cenários Chromium incluindo a revisão visual do app existente. O protótipo teve uma revisão Chromium separada com teclado, ponteiro e axe-core, descrita nas capturas.
- **Regressão corrigida:** o tooltip do controle Fechar visualização podia consumir Escape na prévia de vídeo do cartão. O mesmo Escape fecha a prévia enquanto o tooltip está aberto, com cobertura explícita no E2E de mídia.
- **Ambiente:** a revisão do protótipo roda só em Vite, porta 15437. A regressão da aplicação usa banco temporário e servidor compilado isolado na porta 14310. A instância pessoal pode ficar parada para a aprovação visual.

| Fase                       | Situação                    |
| -------------------------- | --------------------------- |
| C0 · Análise e protótipo   | Aguardando aprovação visual |
| C1 · Infraestrutura        | Planejada                   |
| C2 · Global Task Pool      | Planejada                   |
| C3 · Comunicação           | Planejada                   |
| C4 · Resource Reservations | Planejada                   |
| C5 · Coordination Hub      | Planejada                   |
| C6 · SDK e integrações     | Planejada                   |
| C7 · Validação distribuída | Planejada                   |

Consulte o [plano consolidado](COORDINATION_PLAN.md) para os critérios de aceitação por fatia. Após aprovação, registre a decisão visual e inicie C1.1 pelo contrato de resolução e os testes de migração.
